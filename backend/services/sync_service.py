"""Local-first sync outbox status and optional future Cloud PostgreSQL synchronization."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from backend.db.connection import connect_db, utc_now_iso


class SyncService:
    """Reports local outbox queue health and supports optional cloud sync when configured."""

    def __init__(
        self,
        *,
        db_path: Path | str,
        cloud_url: str | None = None,
        turso_url: str | None = None,
        turso_auth_token: str | None = None,
    ) -> None:
        self.db_path = Path(db_path)
        self.turso_url = turso_url.strip() if turso_url else None
        self.turso_auth_token = turso_auth_token.strip() if turso_auth_token else None
        self.cloud_url = self.turso_url or (cloud_url.strip() if cloud_url else None)

    def _connect(self):
        return connect_db(
            self.db_path,
            turso_url=self.turso_url,
            turso_auth_token=self.turso_auth_token,
        )

    def get_status(self) -> dict[str, Any]:
        """Return current local-first or persistent Turso cloud status."""
        conn = self._connect()
        try:
            pending_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status = 'PENDING'"
            ).fetchone()
            pending_count = int(pending_row["cnt"] or 0)

            last_sync_row = conn.execute(
                "SELECT value FROM sync_state WHERE key = 'last_synced_at'"
            ).fetchone()
            last_err_row = conn.execute(
                "SELECT value FROM sync_state WHERE key = 'last_error'"
            ).fetchone()
        finally:
            conn.close()

        if self.turso_url:
            mode = "CLOUD_SYNCED"
        elif not self.cloud_url:
            mode = "LOCAL_READY"
        elif pending_count > 0:
            mode = "OFFLINE_QUEUED"
        else:
            mode = "CLOUD_SYNCED"

        return {
            "mode": mode,
            "cloud_configured": bool(self.cloud_url),
            "db_provider": "turso" if self.turso_url else "sqlite",
            "pending_count": 0 if self.turso_url else pending_count,
            "last_synced_at": (
                utc_now_iso()
                if self.turso_url
                else (last_sync_row["value"] if last_sync_row else None)
            ),
            "last_error": last_err_row["value"] if last_err_row else None,
        }

    def sync_now(self) -> dict[str, Any]:
        """Run a sync/health check against SQLite or persistent Turso."""
        conn = self._connect()
        try:
            conn.execute("DELETE FROM sync_state WHERE key = 'last_error'")
            key = "last_synced_at" if self.turso_url else "last_checked_at"
            conn.execute(
                """
                INSERT INTO sync_state (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (key, utc_now_iso()),
            )
            conn.commit()
        finally:
            conn.close()
        return self.get_status()
