"""Shared pytest fixtures providing isolated temporary SQLite databases and Flask clients."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from backend.db.connection import connect_db, init_db, new_sync_uuid, utc_now_iso


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    """Create a fresh initialized SQLite database for a single test."""
    path = tmp_path / "test_supermarket.db"
    init_db(path)
    return path


@pytest.fixture
def db_conn(db_path: Path) -> sqlite3.Connection:
    """Provide an open SQLite connection with a default category seeded."""
    conn = connect_db(db_path)
    now = utc_now_iso()
    conn.execute(
        "INSERT INTO categories (sync_uuid, name, description, updated_at) VALUES (?, ?, ?, ?)",
        (new_sync_uuid(), "Staples", "Grains, oils, flours", now),
    )
    conn.commit()
    try:
        yield conn
    finally:
        conn.close()


@pytest.fixture
def anon_client(db_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Return an unauthenticated Flask test client wired to the temporary SQLite database."""
    monkeypatch.setenv("SUPERMARKET_DB_PATH", str(db_path))
    monkeypatch.delenv("CLOUD_DATABASE_URL", raising=False)
    monkeypatch.delenv("TURSO_DATABASE_URL", raising=False)
    monkeypatch.delenv("TURSO_AUTH_TOKEN", raising=False)
    from backend.app import create_app

    app = create_app({"TESTING": True, "DATABASE_PATH": db_path})
    with app.test_client() as test_client:
        yield test_client


@pytest.fixture
def client(anon_client):
    """Return an OWNER-authenticated Flask test client for route tests."""
    resp = anon_client.post(
        "/api/auth/login",
        json={"email": "owner@kairalifresh.in", "password": "owner123"},
    )
    assert resp.status_code == 200
    yield anon_client
