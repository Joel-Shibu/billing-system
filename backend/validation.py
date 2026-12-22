"""Shared strict validation helpers for untrusted JSON payloads."""

from __future__ import annotations

import math
from datetime import date
from typing import Any

from backend.errors import ValidationError


def parse_strict_int(value: Any, field_name: str) -> int:
    """Parse an integer while rejecting booleans, fractional floats, and non-numeric values."""
    if isinstance(value, bool):
        raise ValidationError(f"{field_name} must be a valid integer (not boolean).")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        raise ValidationError(f"{field_name} must be a whole integer.")
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValidationError(f"{field_name} must be a valid integer.")
        try:
            return int(text)
        except ValueError as exc:
            raise ValidationError(f"{field_name} must be a valid integer.") from exc
    raise ValidationError(f"{field_name} must be a valid integer.")


def parse_strict_float(value: Any, field_name: str) -> float:
    """Parse a finite floating-point number while rejecting booleans and non-numeric values."""
    if isinstance(value, bool):
        raise ValidationError(f"{field_name} must be a valid number (not boolean).")
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(f"{field_name} must be a valid number.") from exc
    if not math.isfinite(parsed):
        raise ValidationError(f"{field_name} must be a finite number.")
    return parsed


def parse_iso_date(value: Any, field_name: str) -> str:
    """Validate a strict YYYY-MM-DD calendar date string."""
    text = str(value or "").strip()
    if len(text) != 10:
        raise ValidationError(f"Valid {field_name} (YYYY-MM-DD) is required.")
    try:
        parsed = date.fromisoformat(text)
    except ValueError as exc:
        raise ValidationError(f"Valid {field_name} (YYYY-MM-DD) is required.") from exc
    return parsed.isoformat()
