"""Flask Blueprint for authentication, staff RBAC management, and store settings."""

from __future__ import annotations

import time
from typing import Any

from flask import Blueprint, current_app, g, jsonify, request, session

from backend.config import is_demo_login_enabled
from backend.errors import AppError
from backend.routes import get_db_conn, require_json_body
from backend.services.auth_service import DEMO_ACCOUNTS, AuthService

auth_bp = Blueprint("auth", __name__)

_LOGIN_ATTEMPTS: dict[str, list[float]] = {}
_MAX_ATTEMPTS = 12
_WINDOW_SECONDS = 60.0


def _check_rate_limit(key: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_ATTEMPTS.get(key, []) if now - ts < _WINDOW_SECONDS]
    _LOGIN_ATTEMPTS[key] = recent
    if len(recent) >= _MAX_ATTEMPTS:
        raise AppError(
            "Too many failed login attempts. Please wait a minute and try again.",
            status_code=429,
            code="RATE_LIMITED",
        )


def _record_failed_attempt(key: str) -> None:
    now = time.monotonic()
    recent = [ts for ts in _LOGIN_ATTEMPTS.get(key, []) if now - ts < _WINDOW_SECONDS]
    recent.append(now)
    _LOGIN_ATTEMPTS[key] = recent


def get_current_user() -> dict[str, Any] | None:
    """Resolve authenticated staff user from signed Flask session cookie."""
    cached = getattr(g, "current_user", None)
    if cached is not None:
        return cached

    user_id = session.get("user_id")
    if not user_id:
        return None
    try:
        user = AuthService(get_db_conn()).get_user(int(user_id))
    except Exception:
        session.pop("user_id", None)
        return None
    if int(user.get("is_active", 0)) != 1:
        session.pop("user_id", None)
        return None
    g.current_user = user
    return user


def enforce_route_rbac() -> None:
    """Central RBAC gate for every /api/* route."""
    path = request.path
    if not path.startswith("/api/"):
        return

    public_paths = {
        "/api/health",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/me",
        "/api/auth/demo-accounts",
    }
    if path in public_paths:
        return

    if current_app.config.get("AUTH_REQUIRED", True) is False:
        return

    user = get_current_user()
    if user is None:
        raise AppError(
            "Authentication required. Please sign in.",
            status_code=401,
            code="UNAUTHORIZED",
        )

    role = user["role"]
    method = request.method.upper()

    if role == "OWNER":
        return

    # Owner-only actions
    if (
        path.startswith("/api/auth/users")
        or (path == "/api/store" and method in ("PUT", "PATCH", "POST"))
        or path.endswith("/return")
    ):
        raise AppError(
            "Only the store OWNER can perform this action.",
            status_code=403,
            code="FORBIDDEN",
        )

    if role == "MANAGER":
        return

    # CASHIER permissions: billing checkout, customers directory/credit/payment, catalog/store reads
    cashier_read_prefixes = (
        "/api/products",
        "/api/categories",
        "/api/inventory",
        "/api/billing/sales",
        "/api/customers",
        "/api/reports/daily-sales",
        "/api/reports/payment-summary",
        "/api/reports/low-stock",
        "/api/sync/status",
        "/api/store",
    )
    if method == "GET" and path.startswith(cashier_read_prefixes):
        return
    if (
        method == "GET"
        and path == "/api/reports/transactions"
        and request.args.get("tx_type", "").upper() == "SALE"
    ):
        return

    if method == "POST" and path == "/api/billing/sales":
        return
    if method in ("POST", "PUT") and path.startswith("/api/customers"):
        return

    raise AppError(
        f"Your role ({role}) does not have permission for this action.",
        status_code=403,
        code="FORBIDDEN",
    )


@auth_bp.get("/api/auth/demo-accounts")
def list_demo_accounts():
    enabled = current_app.config.get("DEMO_LOGIN_ENABLED", is_demo_login_enabled())
    if not enabled:
        return jsonify({"enabled": False, "accounts": []})
    return jsonify(
        {
            "enabled": True,
            "accounts": [
                {
                    "email": acct["email"],
                    "name": acct["name"],
                    "role": acct["role"],
                    "password": acct["password"],
                }
                for acct in DEMO_ACCOUNTS
            ],
        }
    )


@auth_bp.get("/api/auth/me")
def auth_me():
    user = get_current_user()
    store = AuthService(get_db_conn()).get_store()
    return jsonify(
        {
            "authenticated": user is not None,
            "user": user,
            "store": store,
            "demo_login_enabled": bool(
                current_app.config.get("DEMO_LOGIN_ENABLED", is_demo_login_enabled())
            ),
            "db_provider": "turso" if current_app.config.get("TURSO_DATABASE_URL") else "sqlite",
        }
    )


@auth_bp.post("/api/auth/login")
def auth_login():
    data = require_json_body()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))
    rate_key = f"{request.remote_addr or 'local'}:{email}"
    _check_rate_limit(rate_key)

    svc = AuthService(get_db_conn())
    try:
        user = svc.authenticate(email, password)
    except AppError as exc:
        if exc.status_code == 401:
            _record_failed_attempt(rate_key)
        raise

    _LOGIN_ATTEMPTS.pop(rate_key, None)
    session.clear()
    session["user_id"] = user["id"]
    session.permanent = True
    return jsonify({"user": user, "store": svc.get_store()})


@auth_bp.post("/api/auth/logout")
def auth_logout():
    session.clear()
    return jsonify({"ok": True})


@auth_bp.get("/api/store")
def get_store():
    return jsonify({"store": AuthService(get_db_conn()).get_store()})


@auth_bp.put("/api/store")
def update_store():
    data = require_json_body()
    return jsonify({"store": AuthService(get_db_conn()).update_store(data)})


@auth_bp.get("/api/auth/users")
def list_users():
    return jsonify({"items": AuthService(get_db_conn()).list_users()})


@auth_bp.post("/api/auth/users")
def create_user():
    data = require_json_body()
    return jsonify({"item": AuthService(get_db_conn()).create_user(data)}), 201


@auth_bp.put("/api/auth/users/<int:user_id>")
def update_user(user_id: int):
    data = require_json_body()
    actor = get_current_user()
    actor_id = int(actor["id"]) if actor else 0
    return jsonify(
        {"item": AuthService(get_db_conn()).update_user(user_id, data, actor_user_id=actor_id)}
    )
