"""SQLite / Turso (libSQL) connection management, transaction guard, and outbox helpers."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from backend.config import get_turso_config
from backend.db.turso_client import TursoConnection

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"

DbConnection = sqlite3.Connection | TursoConnection


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(UTC).replace(microsecond=0).isoformat()


def new_sync_uuid() -> str:
    """Generate a globally unique identifier for outbox/sync tracking."""
    return str(uuid4())


def connect_db(
    db_path: Path | str,
    *,
    turso_url: str | None = None,
    turso_auth_token: str | None = None,
) -> DbConnection:
    """Open a persistent Turso HTTP connection if configured, otherwise local SQLite."""
    if turso_url:
        conn = TursoConnection(turso_url, turso_auth_token or "")
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    # Allow explicit caller override via Path/str (e.g. pytest tmp_path); fall back to env Turso
    # only when no custom test path is passed.
    env_turso = get_turso_config() if db_path == "" else None
    if env_turso:
        conn = TursoConnection(env_turso[0], env_turso[1])
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    path_obj = Path(db_path)
    path_obj.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path_obj), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def _apply_additive_migrations(conn: DbConnection) -> None:
    """Idempotently add new SaaS columns on pre-existing databases."""
    sales_cols = {
        row["name"] for row in conn.execute("PRAGMA table_info(sales)").fetchall()
    }
    if "status" not in sales_cols:
        conn.execute(
            "ALTER TABLE sales ADD COLUMN status TEXT NOT NULL DEFAULT 'COMPLETED' "
            "CHECK (status IN ('COMPLETED', 'RETURNED', 'VOIDED'))"
        )
    if "returned_at" not in sales_cols:
        conn.execute("ALTER TABLE sales ADD COLUMN returned_at TEXT")
    if "return_reason" not in sales_cols:
        conn.execute("ALTER TABLE sales ADD COLUMN return_reason TEXT")

    customer_cols = {
        row["name"] for row in conn.execute("PRAGMA table_info(customers)").fetchall()
    }
    if "is_active" not in customer_cols:
        conn.execute(
            "ALTER TABLE customers ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 "
            "CHECK (is_active IN (0, 1))"
        )


def init_db(
    db_path: Path | str,
    *,
    turso_url: str | None = None,
    turso_auth_token: str | None = None,
) -> None:
    """Apply the DDL schema and safe additive migrations idempotently."""
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = connect_db(db_path, turso_url=turso_url, turso_auth_token=turso_auth_token)
    try:
        conn.executescript(schema_sql)
        _apply_additive_migrations(conn)
        conn.commit()
    finally:
        conn.close()


@contextmanager
def transaction(conn: DbConnection) -> Iterator[DbConnection]:
    """Execute a block inside an atomic SQLite or Turso Hrana transaction."""
    try:
        conn.execute("BEGIN IMMEDIATE;")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def enqueue_outbox(
    conn: sqlite3.Connection,
    *,
    entity_type: str,
    entity_uuid: str,
    operation: str,
    payload: dict[str, Any],
) -> None:
    """Append a change record to sync_outbox within the caller's transaction."""
    conn.execute(
        """
        INSERT INTO sync_outbox (
            entity_type, entity_uuid, operation, payload_json, status, created_at
        )
        VALUES (?, ?, ?, ?, 'PENDING', ?)
        """,
        (entity_type, entity_uuid, operation, json.dumps(payload, default=str), utc_now_iso()),
    )
