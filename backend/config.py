"""Application configuration and domain constants."""

from __future__ import annotations

import logging
import os
import secrets
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = BASE_DIR / "instance" / "supermarket.db"

ALLOWED_GST_RATES: tuple[float, ...] = (0.0, 5.0, 12.0, 18.0, 28.0)
ALLOWED_UNITS: tuple[str, ...] = ("pcs", "kg", "g", "ltr", "pack")
PAYMENT_MODES: tuple[str, ...] = ("CASH", "DEBIT", "UPI", "CREDIT")
REPAYMENT_MODES: tuple[str, ...] = ("CASH", "DEBIT", "UPI")
PURCHASE_PAYMENT_STATUSES: tuple[str, ...] = ("PAID", "PENDING", "PARTIAL")
MOVEMENT_TYPES: tuple[str, ...] = ("PURCHASE", "SALE", "ADJUSTMENT", "RETURN")
SALE_STATUSES: tuple[str, ...] = ("COMPLETED", "RETURNED", "VOIDED")
USER_ROLES: tuple[str, ...] = ("OWNER", "MANAGER", "CASHIER")

DEFAULT_CURRENCY_CODE = "INR"
DEFAULT_CURRENCY_SYMBOL = "₹"
DEFAULT_REORDER_LEVEL = 10
_DEV_FALLBACK_SECRET = "kairali-fresh-local-dev-secret-change-in-production"
_RUNTIME_PROD_SECRET = secrets.token_hex(32)


def get_database_path() -> Path:
    """Resolve the active local SQLite database path from environment or default."""
    env_path = os.environ.get("SUPERMARKET_DB_PATH")
    if env_path:
        return Path(env_path)
    if os.environ.get("VERCEL"):
        # Vercel functions have a read-only filesystem except for /tmp.
        return Path(tempfile.gettempdir()) / "supermarket.db"
    return DEFAULT_DB_PATH


def get_turso_config() -> tuple[str, str] | None:
    """Return (TURSO_DATABASE_URL, TURSO_AUTH_TOKEN) when persistent Turso is configured."""
    url = os.environ.get("TURSO_DATABASE_URL", "").strip()
    if not url:
        return None
    token = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
    return (url, token)


def get_cloud_database_url() -> str | None:
    """Return active remote database URL (Turso or optional Cloud PostgreSQL)."""
    turso_cfg = get_turso_config()
    if turso_cfg:
        return turso_cfg[0]
    url = os.environ.get("CLOUD_DATABASE_URL", "").strip()
    return url or None


def get_secret_key() -> str:
    """Return Flask signing secret key from environment (never use dev fallback in prod)."""
    env_secret = os.environ.get("SECRET_KEY", "").strip()
    if env_secret:
        return env_secret
    if is_production():
        logging.getLogger(__name__).warning(
            "SECRET_KEY is not set in production; using ephemeral per-instance key."
        )
        return _RUNTIME_PROD_SECRET
    return _DEV_FALLBACK_SECRET


def get_allowed_origins() -> list[str] | str:
    """Return configured CORS origins; default to same-origin only in production."""
    raw = os.environ.get("ALLOWED_ORIGINS", "").strip()
    if raw:
        origins = [item.strip() for item in raw.split(",") if item.strip()]
        if origins:
            return origins
    return [] if is_production() else "*"


def is_production() -> bool:
    """Return True when running in a strict production environment."""
    return (
        os.environ.get("APP_ENV", "").strip().lower() == "production"
        or os.environ.get("VERCEL_ENV", "").strip().lower() == "production"
    )


def is_demo_login_enabled() -> bool:
    """Allow one-click pilot demo credentials unless explicitly disabled."""
    raw = os.environ.get("DEMO_LOGIN_ENABLED", "").strip().lower()
    if raw in ("0", "false", "no", "off"):
        return False
    if raw in ("1", "true", "yes", "on"):
        return True
    return True
