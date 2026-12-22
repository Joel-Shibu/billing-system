"""Minimal zero-dependency Turso (libSQL) Hrana v2 HTTP Pipeline client.

Exposes a sqlite3-compatible Connection / Cursor / Row surface so existing services,
atomic `with transaction(conn):` blocks, and `except sqlite3.IntegrityError:` handlers
run unchanged against Turso on Vercel serverless without native C/Rust wheels.
"""

from __future__ import annotations

import base64
import json
import sqlite3
import urllib.error
import urllib.request
from collections.abc import Iterator, Sequence
from typing import Any


def normalize_turso_http_url(url: str) -> str:
    """Convert libsql:// or https:// Turso URLs to the base HTTP endpoint."""
    cleaned = url.strip().rstrip("/")
    if cleaned.startswith("libsql://"):
        cleaned = "https://" + cleaned[len("libsql://") :]
    return cleaned


def _encode_arg(value: Any) -> dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, bytes | bytearray | memoryview):
        return {"type": "blob", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    return {"type": "text", "value": str(value)}


def _decode_value(cell: dict[str, Any]) -> Any:
    cell_type = cell.get("type")
    if cell_type == "null":
        return None
    if cell_type == "integer":
        return int(cell["value"])
    if cell_type == "float":
        return float(cell["value"])
    if cell_type == "blob":
        return base64.b64decode(cell.get("base64", ""))
    return cell.get("value", "")


def _split_sql_statements(script: str) -> list[str]:
    """Split a DDL script into individual statements, ignoring comments and string literals."""
    statements: list[str] = []
    current: list[str] = []
    in_single = False
    in_double = False
    i = 0
    length = len(script)

    while i < length:
        ch = script[i]
        nxt = script[i + 1] if i + 1 < length else ""

        if not in_single and not in_double and ch == "-" and nxt == "-":
            while i < length and script[i] != "\n":
                i += 1
            continue

        if ch == "'" and not in_double:
            in_single = not in_single
            current.append(ch)
        elif ch == '"' and not in_single:
            in_double = not in_double
            current.append(ch)
        elif ch == ";" and not in_single and not in_double:
            stmt = "".join(current).strip()
            if stmt:
                statements.append(stmt)
            current = []
        else:
            current.append(ch)
        i += 1

    trailing = "".join(current).strip()
    if trailing:
        statements.append(trailing)
    return statements


class TursoRow:
    """sqlite3.Row-compatible mapping and sequence row returned by TursoCursor."""

    __slots__ = ("_columns", "_index", "_values")

    def __init__(self, columns: list[str], values: list[Any]) -> None:
        self._columns = columns
        self._values = values
        self._index = {col: idx for idx, col in enumerate(columns)}

    def keys(self) -> list[str]:
        return list(self._columns)

    def __getitem__(self, key: int | str) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return self._values[self._index[key]]

    def __len__(self) -> int:
        return len(self._values)

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)

    def __repr__(self) -> str:
        return f"TursoRow({dict(zip(self._columns, self._values, strict=False))!r})"


class TursoCursor:
    """Cursor wrapper holding materialized rows from a Hrana execute result."""

    def __init__(
        self,
        rows: list[TursoRow],
        *,
        lastrowid: int | None = None,
        rowcount: int = -1,
    ) -> None:
        self._rows = rows
        self._pos = 0
        self.lastrowid = lastrowid
        self.rowcount = rowcount

    def fetchone(self) -> TursoRow | None:
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self) -> list[TursoRow]:
        remaining = self._rows[self._pos :]
        self._pos = len(self._rows)
        return remaining

    def __iter__(self) -> Iterator[TursoRow]:
        return iter(self.fetchall())


def _raise_turso_error(message: str) -> None:
    lower = message.lower()
    if any(
        token in lower
        for token in (
            "constraint failed",
            "unique constraint",
            "check constraint",
            "foreign key constraint",
            "not null constraint",
        )
    ):
        raise sqlite3.IntegrityError(message)
    raise sqlite3.OperationalError(message)


class TursoConnection:
    """DB-API-like connection speaking Turso Hrana v2 HTTP pipeline (/v2/pipeline)."""

    def __init__(self, url: str, auth_token: str = "", *, timeout: float = 15.0) -> None:
        self.base_url = normalize_turso_http_url(url)
        self.pipeline_url = f"{self.base_url}/v2/pipeline"
        self.auth_token = auth_token.strip()
        self.timeout = timeout
        self.row_factory: Any = TursoRow
        self._baton: str | None = None
        self._in_tx = False

    def _post_pipeline(
        self, requests: list[dict[str, Any]], *, include_baton: bool = True
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"requests": requests}
        if include_baton and self._baton:
            payload["baton"] = self._baton

        headers = {"Content-Type": "application/json"}
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"

        req = urllib.request.Request(
            self.pipeline_url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise sqlite3.OperationalError(f"Turso HTTP {exc.code}: {body[:300]}") from exc
        except urllib.error.URLError as exc:
            raise sqlite3.OperationalError(f"Turso connection failed: {exc.reason}") from exc

        if include_baton:
            self._baton = data.get("baton")
        return data

    def _parse_execute_result(self, entry: dict[str, Any]) -> TursoCursor:
        if entry.get("type") == "error":
            err_msg = entry.get("error", {}).get("message", "Unknown Turso error")
            _raise_turso_error(err_msg)

        result = entry.get("response", {}).get("result", {})
        cols = [col.get("name", "") for col in result.get("cols", [])]
        raw_rows = result.get("rows", [])
        rows = [
            TursoRow(cols, [_decode_value(cell) for cell in raw_row])
            for raw_row in raw_rows
        ]
        last_id_raw = result.get("last_insert_rowid")
        lastrowid = int(last_id_raw) if last_id_raw is not None else None
        affected = int(result.get("affected_row_count", -1))
        return TursoCursor(rows, lastrowid=lastrowid, rowcount=affected)

    def execute(self, sql: str, params: Sequence[Any] = ()) -> TursoCursor:
        stripped = sql.strip()
        upper = stripped.upper()

        # Skip local-file WAL/timeout pragmas that remote Turso manages itself.
        if upper.startswith("PRAGMA JOURNAL_MODE") or upper.startswith("PRAGMA BUSY_TIMEOUT"):
            return TursoCursor([])

        if upper.startswith("BEGIN"):
            self._in_tx = True

        stmt: dict[str, Any] = {"sql": stripped}
        if params:
            stmt["args"] = [_encode_arg(p) for p in params]

        requests: list[dict[str, Any]] = [{"type": "execute", "stmt": stmt}]
        keep_open = self._in_tx
        if not keep_open:
            requests.append({"type": "close"})

        data = self._post_pipeline(requests, include_baton=keep_open or self._baton is not None)
        if not keep_open:
            self._baton = None

        results = data.get("results", [])
        if not results:
            return TursoCursor([])
        return self._parse_execute_result(results[0])

    def executescript(self, script: str) -> None:
        statements = _split_sql_statements(script)
        if not statements:
            return
        requests: list[dict[str, Any]] = [
            {"type": "execute", "stmt": {"sql": stmt}} for stmt in statements
        ]
        requests.append({"type": "close"})
        data = self._post_pipeline(requests, include_baton=False)
        for entry in data.get("results", []):
            if entry.get("type") == "error":
                _raise_turso_error(entry.get("error", {}).get("message", "Schema error"))

    def commit(self) -> None:
        if not self._in_tx and not self._baton:
            return
        try:
            data = self._post_pipeline(
                [{"type": "execute", "stmt": {"sql": "COMMIT"}}, {"type": "close"}]
            )
            results = data.get("results", [])
            if results and results[0].get("type") == "error":
                _raise_turso_error(results[0].get("error", {}).get("message", "COMMIT failed"))
        finally:
            self._in_tx = False
            self._baton = None

    def rollback(self) -> None:
        if not self._in_tx and not self._baton:
            return
        try:
            self._post_pipeline(
                [{"type": "execute", "stmt": {"sql": "ROLLBACK"}}, {"type": "close"}]
            )
        except Exception:
            pass
        finally:
            self._in_tx = False
            self._baton = None

    def close(self) -> None:
        if self._baton:
            try:
                self._post_pipeline([{"type": "close"}])
            except Exception:
                pass
        self._in_tx = False
        self._baton = None
