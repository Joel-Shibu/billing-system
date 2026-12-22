"""Flask Blueprint helpers for request-scoped SQLite / Turso DB connections."""

from __future__ import annotations

from typing import Any

from flask import current_app, g, request

from backend.db.connection import DbConnection, connect_db
from backend.errors import ValidationError


def get_db_conn() -> DbConnection:
    """Return a request-scoped DB connection (Turso when configured, else SQLite)."""
    conn: DbConnection | None = getattr(g, "db_conn", None)
    if conn is None:
        conn = connect_db(
            current_app.config["DATABASE_PATH"],
            turso_url=current_app.config.get("TURSO_DATABASE_URL"),
            turso_auth_token=current_app.config.get("TURSO_AUTH_TOKEN"),
        )
        g.db_conn = conn
    return conn


def close_db_conn(_exc: BaseException | None = None) -> None:
    """Close the request-scoped DB connection at teardown."""
    conn: DbConnection | None = getattr(g, "db_conn", None)
    if conn is not None:
        conn.close()
        g.db_conn = None


def require_json_body() -> dict[str, Any]:
    """Parse and validate a JSON object body from the incoming Flask request."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ValidationError("Request body must be a valid JSON object.")
    return data
