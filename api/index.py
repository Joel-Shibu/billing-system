"""Vercel serverless entry point for the Flask API."""

from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.app import create_app  # noqa: E402
from backend.config import get_database_path, get_turso_config  # noqa: E402
from backend.db.seed import seed_database  # noqa: E402

_turso_cfg = get_turso_config()
if _turso_cfg is None:
    # Fallback pilot mode: without TURSO_DATABASE_URL, Vercel uses temporary /tmp SQLite.
    _db_path = get_database_path()
    seed_database(db_path=_db_path, reset=False)

app = create_app()


@app.before_request
def _ensure_ephemeral_db() -> None:
    # Never auto-reseed when running on a persistent Turso cloud database.
    if app.config.get("TURSO_DATABASE_URL"):
        return
    db_path = app.config["DATABASE_PATH"]
    if not db_path.exists() or db_path.stat().st_size == 0:
        seed_database(db_path=db_path, reset=False)
