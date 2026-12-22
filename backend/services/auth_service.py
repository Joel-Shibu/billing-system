"""Authentication, RBAC user management, and single-store profile service."""

from __future__ import annotations

import sqlite3
from typing import Any

from werkzeug.security import check_password_hash, generate_password_hash

from backend.config import USER_ROLES
from backend.db.connection import DbConnection, transaction, utc_now_iso
from backend.errors import AppError, ConflictError, NotFoundError, ValidationError

DEMO_ACCOUNTS: tuple[dict[str, str], ...] = (
    {
        "email": "owner@kairalifresh.in",
        "name": "Arun Kumar",
        "password": "owner123",
        "role": "OWNER",
    },
    {
        "email": "manager@kairalifresh.in",
        "name": "Divya Menon",
        "password": "manager123",
        "role": "MANAGER",
    },
    {
        "email": "cashier@kairalifresh.in",
        "name": "Vishnu Nair",
        "password": "cashier123",
        "role": "CASHIER",
    },
)

_PUBLIC_USER_COLS = "id, email, name, role, is_active, created_at, updated_at"


def ensure_default_store_and_users(conn: DbConnection) -> None:
    """Idempotently seed the single supermarket profile and pilot staff accounts."""
    now = utc_now_iso()
    existing_store = conn.execute("SELECT id FROM stores WHERE id = 1").fetchone()
    if existing_store is None:
        conn.execute(
            """
            INSERT INTO stores (
                id, name, subtitle, gstin, state_code, phone, address, receipt_footer, updated_at
            )
            VALUES (
                1, 'Kairali Fresh', 'കൈരളി ഫ്രഷ്', '32AABCK1234F1Z5', '32',
                '+91 484 240 1122', 'MG Road, Ernakulam, Kerala',
                'Thank you for shopping at Kairali Fresh!', ?
            )
            """,
            (now,),
        )

    existing_users = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
    if int(existing_users["cnt"] or 0) == 0:
        for acct in DEMO_ACCOUNTS:
            conn.execute(
                """
                INSERT INTO users (
                    email, name, password_hash, role, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    acct["email"],
                    acct["name"],
                    generate_password_hash(acct["password"]),
                    acct["role"],
                    now,
                    now,
                ),
            )
    conn.commit()


class AuthService:
    """Handles login verification, staff accounts, roles, and store metadata."""

    def __init__(self, conn: DbConnection) -> None:
        self.conn = conn

    def get_store(self) -> dict[str, Any]:
        row = self.conn.execute("SELECT * FROM stores WHERE id = 1").fetchone()
        if row is None:
            ensure_default_store_and_users(self.conn)
            row = self.conn.execute("SELECT * FROM stores WHERE id = 1").fetchone()
        return dict(row)

    def update_store(self, data: dict[str, Any]) -> dict[str, Any]:
        existing = self.get_store()
        name = str(data.get("name", existing["name"])).strip()
        if not name:
            raise ValidationError("Store name is required.")
        subtitle = str(data.get("subtitle", existing["subtitle"])).strip()
        gstin = str(data.get("gstin", existing["gstin"] or "")).strip().upper() or None
        state_code = str(data.get("state_code", existing["state_code"])).strip() or "32"
        phone = str(data.get("phone", existing["phone"] or "")).strip() or None
        address = str(data.get("address", existing["address"] or "")).strip() or None
        footer = (
            str(data.get("receipt_footer", existing["receipt_footer"])).strip()
            or "Thank you for shopping with us!"
        )
        now = utc_now_iso()

        with transaction(self.conn) as conn:
            conn.execute(
                """
                UPDATE stores
                SET name = ?, subtitle = ?, gstin = ?, state_code = ?,
                    phone = ?, address = ?, receipt_footer = ?, updated_at = ?
                WHERE id = 1
                """,
                (name, subtitle, gstin, state_code, phone, address, footer, now),
            )
        return self.get_store()

    def authenticate(self, email: str, password: str) -> dict[str, Any]:
        clean_email = (email or "").strip().lower()
        if not clean_email or not password:
            raise ValidationError("Email and password are required.")

        row = self.conn.execute(
            "SELECT * FROM users WHERE lower(email) = ?",
            (clean_email,),
        ).fetchone()
        if row is None or not check_password_hash(str(row["password_hash"]), password):
            raise AppError(
                "Invalid email or password.",
                status_code=401,
                code="INVALID_CREDENTIALS",
            )
        if int(row["is_active"]) != 1:
            raise AppError(
                "This staff account is deactivated. Contact the store owner.",
                status_code=403,
                code="ACCOUNT_DISABLED",
            )
        return self._strip_secret(row)

    @staticmethod
    def _strip_secret(row: Any) -> dict[str, Any]:
        data = dict(row)
        data.pop("password_hash", None)
        return data

    def get_user(self, user_id: int) -> dict[str, Any]:
        row = self.conn.execute(
            f"SELECT {_PUBLIC_USER_COLS} FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if row is None:
            raise NotFoundError(f"User {user_id} not found.")
        return dict(row)

    def list_users(self) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            f"SELECT {_PUBLIC_USER_COLS} FROM users ORDER BY id ASC"
        ).fetchall()
        return [dict(row) for row in rows]

    def create_user(self, data: dict[str, Any]) -> dict[str, Any]:
        email = str(data.get("email", "")).strip().lower()
        name = str(data.get("name", "")).strip()
        password = str(data.get("password", ""))
        role = str(data.get("role", "CASHIER")).strip().upper()

        if not email or "@" not in email:
            raise ValidationError("A valid email address is required.")
        if not name:
            raise ValidationError("Staff name is required.")
        if len(password) < 6:
            raise ValidationError("Password must be at least 6 characters.")
        if role not in USER_ROLES:
            raise ValidationError(f"Role must be one of {USER_ROLES}.")

        now = utc_now_iso()
        try:
            with transaction(self.conn) as conn:
                cur = conn.execute(
                    """
                    INSERT INTO users (
                        email, name, password_hash, role, is_active, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, 1, ?, ?)
                    """,
                    (email, name, generate_password_hash(password), role, now, now),
                )
                return self.get_user(int(cur.lastrowid))
        except sqlite3.IntegrityError as exc:
            raise ConflictError(f"A staff account with email '{email}' already exists.") from exc

    def update_user(
        self, user_id: int, data: dict[str, Any], *, actor_user_id: int
    ) -> dict[str, Any]:
        existing = self.get_user(user_id)
        name = str(data.get("name", existing["name"])).strip()
        if not name:
            raise ValidationError("Staff name is required.")
        role = str(data.get("role", existing["role"])).strip().upper()
        if role not in USER_ROLES:
            raise ValidationError(f"Role must be one of {USER_ROLES}.")

        raw_active = data.get("is_active", existing["is_active"])
        if isinstance(raw_active, bool):
            is_active = 1 if raw_active else 0
        elif isinstance(raw_active, int) and raw_active in (0, 1):
            is_active = raw_active
        else:
            raise ValidationError("is_active must be 0, 1, or a boolean.")

        if user_id == actor_user_id and is_active == 0:
            raise ValidationError("You cannot deactivate your own active account.")

        if existing["role"] == "OWNER" and (role != "OWNER" or is_active == 0):
            owner_cnt = self.conn.execute(
                "SELECT COUNT(*) AS cnt FROM users WHERE role = 'OWNER' AND is_active = 1"
            ).fetchone()
            if int(owner_cnt["cnt"] or 0) <= 1:
                raise ValidationError("At least one active OWNER account must remain.")

        now = utc_now_iso()
        new_password = data.get("password")
        with transaction(self.conn) as conn:
            if new_password is not None and str(new_password) != "":
                pw_str = str(new_password)
                if len(pw_str) < 6:
                    raise ValidationError("Password must be at least 6 characters.")
                conn.execute(
                    """
                    UPDATE users
                    SET name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (name, role, is_active, generate_password_hash(pw_str), now, user_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE users
                    SET name = ?, role = ?, is_active = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (name, role, is_active, now, user_id),
                )
        return self.get_user(user_id)
