"""Tests for Turso Hrana v2 HTTP client, Auth/RBAC, Store Settings, UPI, Returns, and Archive."""

from __future__ import annotations

import io
import json
import sqlite3
import urllib.request

import pytest
from backend.db.connection import transaction
from backend.db.turso_client import (
    TursoConnection,
    _split_sql_statements,
    normalize_turso_http_url,
)


def test_turso_url_normalization_and_sql_splitter() -> None:
    assert (
        normalize_turso_http_url("libsql://kairali-fresh.turso.io/")
        == "https://kairali-fresh.turso.io"
    )
    stmts = _split_sql_statements(
        """
        -- leading comment with ; semicolon
        CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT DEFAULT 'a;b');
        INSERT INTO t (note) VALUES ('ok');
        """
    )
    assert len(stmts) == 2
    assert stmts[0].startswith("CREATE TABLE t")
    assert stmts[1] == "INSERT INTO t (note) VALUES ('ok')"


def test_turso_http_pipeline_queries_transactions_and_integrity_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict] = []

    class _FakeResp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    def fake_urlopen(req: urllib.request.Request, timeout: float = 15.0):
        body = json.loads(req.data.decode("utf-8"))
        calls.append({"auth": req.get_header("Authorization"), "body": body, "url": req.full_url})
        baton = body.get("baton")
        results = []
        for item in body["requests"]:
            if item["type"] == "close":
                results.append({"type": "ok", "response": {"type": "close"}})
                baton = None
                continue
            sql = item["stmt"]["sql"]
            if "BEGIN" in sql.upper():
                baton = "baton-tx-1"
                results.append({"type": "ok", "response": {"type": "execute", "result": {}}})
            elif "DUP_FAIL" in sql:
                results.append(
                    {
                        "type": "error",
                        "error": {"message": "UNIQUE constraint failed: products.sku"},
                    }
                )
            elif sql.upper().startswith("INSERT"):
                results.append(
                    {
                        "type": "ok",
                        "response": {
                            "type": "execute",
                            "result": {
                                "cols": [],
                                "rows": [],
                                "affected_row_count": 1,
                                "last_insert_rowid": "42",
                            },
                        },
                    }
                )
            elif sql.upper().startswith("SELECT"):
                results.append(
                    {
                        "type": "ok",
                        "response": {
                            "type": "execute",
                            "result": {
                                "cols": [{"name": "id"}, {"name": "name"}, {"name": "price"}],
                                "rows": [
                                    [
                                        {"type": "integer", "value": "42"},
                                        {"type": "text", "value": "Puttu Podi"},
                                        {"type": "float", "value": 78.5},
                                    ]
                                ],
                                "affected_row_count": 0,
                            },
                        },
                    }
                )
            else:
                results.append({"type": "ok", "response": {"type": "execute", "result": {}}})
        return _FakeResp(json.dumps({"baton": baton, "results": results}).encode("utf-8"))

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)

    conn = TursoConnection("libsql://kairali-fresh.turso.io", "secret-tok")
    row = conn.execute("SELECT id, name, price FROM products WHERE id = ?", (42,)).fetchone()
    assert row is not None
    assert row["id"] == 42
    assert row["name"] == "Puttu Podi"
    assert dict(row) == {"id": 42, "name": "Puttu Podi", "price": 78.5}

    with transaction(conn) as tx:
        cur = tx.execute("INSERT INTO products (name) VALUES (?)", ("Matta Rice",))
        assert cur.lastrowid == 42

    assert any(c["body"].get("baton") == "baton-tx-1" for c in calls)
    assert all(c["auth"] == "Bearer secret-tok" for c in calls)
    assert all(c["url"] == "https://kairali-fresh.turso.io/v2/pipeline" for c in calls)

    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO products (sku) VALUES ('DUP_FAIL')")
    conn.close()


def test_auth_required_and_role_based_access(anon_client) -> None:
    # Unauthenticated requests are rejected with 401
    assert anon_client.get("/api/products").status_code == 401
    assert anon_client.get("/api/health").status_code == 200
    assert anon_client.get("/api/auth/me").get_json()["authenticated"] is False

    # Bad password returns 401
    bad = anon_client.post(
        "/api/auth/login",
        json={"email": "owner@kairalifresh.in", "password": "wrong"},
    )
    assert bad.status_code == 401

    # Login as CASHIER
    cashier_login = anon_client.post(
        "/api/auth/login",
        json={"email": "cashier@kairalifresh.in", "password": "cashier123"},
    )
    assert cashier_login.status_code == 200
    assert cashier_login.get_json()["user"]["role"] == "CASHIER"
    assert anon_client.get("/api/products").status_code == 200
    assert anon_client.get("/api/auth/users").status_code == 403
    assert anon_client.post("/api/categories", json={"name": "Blocked"}).status_code == 403
    assert anon_client.put("/api/store", json={"name": "Hijack"}).status_code == 403

    # Login as MANAGER
    mgr_login = anon_client.post(
        "/api/auth/login",
        json={"email": "manager@kairalifresh.in", "password": "manager123"},
    )
    assert mgr_login.status_code == 200
    assert anon_client.post("/api/categories", json={"name": "Spices"}).status_code == 201
    assert anon_client.get("/api/auth/users").status_code == 403
    assert anon_client.put("/api/store", json={"name": "Hijack"}).status_code == 403

    # Login as OWNER
    owner_login = anon_client.post(
        "/api/auth/login",
        json={"email": "owner@kairalifresh.in", "password": "owner123"},
    )
    assert owner_login.status_code == 200
    owner_id = owner_login.get_json()["user"]["id"]
    assert anon_client.get("/api/auth/users").status_code == 200
    assert (
        anon_client.put(f"/api/auth/users/{owner_id}", json={"is_active": False}).status_code == 422
    )
    store_resp = anon_client.put("/api/store", json={"name": "Kairali Fresh Mart"})
    assert store_resp.status_code == 200
    assert store_resp.get_json()["store"]["name"] == "Kairali Fresh Mart"

    # Logout clears session
    assert anon_client.post("/api/auth/logout").status_code == 200
    assert anon_client.get("/api/products").status_code == 401


def test_upi_sale_bill_return_and_customer_archive_delete(client) -> None:
    cat_id = client.post("/api/categories", json={"name": "Daily Needs"}).get_json()["item"]["id"]
    product = client.post(
        "/api/products",
        json={
            "sku": "UPI-001",
            "name": "Kera Coconut Oil",
            "category_id": cat_id,
            "cost_price": 180,
            "selling_price": 200,
            "gst_rate": 5,
            "stock_qty": 10,
            "reorder_level": 2,
        },
    ).get_json()["item"]

    # UPI cashless sale
    upi_sale = client.post(
        "/api/billing/sales",
        json={"payment_mode": "UPI", "items": [{"product_id": product["id"], "quantity": 2}]},
    )
    assert upi_sale.status_code == 201
    assert upi_sale.get_json()["item"]["payment_mode"] == "UPI"

    # Credit sale -> return restores stock & zeroes credit balance & drops from daily sales totals
    cust = client.post(
        "/api/customers",
        json={"name": "Return Customer", "phone": "9847998877"},
    ).get_json()["item"]
    credit_sale = client.post(
        "/api/billing/sales",
        json={
            "payment_mode": "CREDIT",
            "customer_id": cust["id"],
            "items": [{"product_id": product["id"], "quantity": 3}],
        },
    ).get_json()["item"]
    assert client.get(f"/api/customers/{cust['id']}").get_json()["item"]["credit_balance"] == 630.0

    # Cannot delete customer with active credit balance
    assert client.delete(f"/api/customers/{cust['id']}").status_code == 422

    ret = client.post(
        f"/api/billing/sales/{credit_sale['id']}/return",
        json={"reason": "Damaged seal"},
    )
    assert ret.status_code == 200
    assert ret.get_json()["item"]["status"] == "RETURNED"
    # Double-return rejected
    assert client.post(f"/api/billing/sales/{credit_sale['id']}/return").status_code == 422

    # Stock restored from 5 -> 8, credit restored to 0
    prods = client.get("/api/products").get_json()["items"]
    assert next(p for p in prods if p["id"] == product["id"])["stock_qty"] == 8
    assert client.get(f"/api/customers/{cust['id']}").get_json()["item"]["credit_balance"] == 0.0

    # Returned sale excluded from daily sales totals (only the 2-unit UPI sale = 420 remains)
    daily = client.get("/api/reports/daily-sales").get_json()
    assert daily["totals"]["bill_count"] == 1
    assert daily["totals"]["total_sales"] == 420.0

    # Settled customer with sale history gets archived, unreferenced customer gets deleted
    assert client.delete(f"/api/customers/{cust['id']}").get_json()["action"] == "archived"
    fresh = client.post(
        "/api/customers",
        json={"name": "Unused Customer", "phone": "9847000099"},
    ).get_json()["item"]
    assert client.delete(f"/api/customers/{fresh['id']}").get_json()["action"] == "deleted"


def test_production_security_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend import config

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)

    assert config.get_allowed_origins() == []
    prod_secret = config.get_secret_key()
    assert prod_secret != config._DEV_FALLBACK_SECRET
    assert len(prod_secret) >= 32
