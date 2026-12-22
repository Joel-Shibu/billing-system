"""POS Billing & Checkout service with atomic stock deduction and customer credit."""

from __future__ import annotations

import sqlite3
from typing import Any

from backend.config import PAYMENT_MODES
from backend.db.connection import enqueue_outbox, new_sync_uuid, transaction, utc_now_iso
from backend.errors import NotFoundError, ValidationError
from backend.services.inventory_service import InventoryService
from backend.validation import parse_strict_int


class BillingService:
    """Handles retail POS sales, invoice generation, stock deduction, and credit updates."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self.conn = conn

    def _next_invoice_no(self, conn: sqlite3.Connection, created_at: str) -> str:
        compact_date = created_at[:10].replace("-", "")
        prefix = f"INV-{compact_date}-"
        row = conn.execute(
            """
            SELECT MAX(CAST(substr(invoice_no, ?) AS INTEGER)) AS max_seq
            FROM sales
            WHERE invoice_no LIKE ?
              AND substr(invoice_no, ?) GLOB '[0-9][0-9][0-9][0-9]'
            """,
            (len(prefix) + 1, f"{prefix}%", len(prefix) + 1),
        ).fetchone()
        seq = int(row["max_seq"] or 0) + 1
        return f"{prefix}{seq:04d}"

    def list_sales(self, *, limit: int = 50) -> list[dict[str, Any]]:
        """List recent sales invoices ordered newest first."""
        safe_limit = max(1, min(int(limit), 200))
        rows = self.conn.execute(
            """
            SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
            FROM sales s
            LEFT JOIN customers c ON c.id = s.customer_id
            ORDER BY s.id DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
        return [dict(row) for row in rows]

    def get_sale(self, sale_id: int) -> dict[str, Any]:
        """Fetch a single sale invoice with line items and optional customer details."""
        row = self.conn.execute(
            """
            SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
            FROM sales s
            LEFT JOIN customers c ON c.id = s.customer_id
            WHERE s.id = ?
            """,
            (sale_id,),
        ).fetchone()
        if row is None:
            raise NotFoundError(f"Sale {sale_id} not found.")

        items = self.conn.execute(
            """
            SELECT si.*, p.name AS product_name, p.sku, p.unit
            FROM sale_items si
            JOIN products p ON p.id = si.product_id
            WHERE si.sale_id = ?
            ORDER BY si.id ASC
            """,
            (sale_id,),
        ).fetchall()
        sale = dict(row)
        sale["items"] = [dict(item) for item in items]
        return sale

    def create_sale(self, data: dict[str, Any]) -> dict[str, Any]:
        """Atomically create a sale invoice, deduct stock, and update customer credit."""
        payment_mode = str(data.get("payment_mode", "")).strip().upper()
        if payment_mode not in PAYMENT_MODES:
            raise ValidationError(f"Payment mode must be one of {PAYMENT_MODES}.")

        raw_customer_id = data.get("customer_id")
        customer_id: int | None = None
        if raw_customer_id is not None and str(raw_customer_id).strip() != "":
            customer_id = parse_strict_int(raw_customer_id, "customer_id")

        if payment_mode == "CREDIT" and customer_id is None:
            raise ValidationError("Customer selection is required for CREDIT sales.")

        raw_items = data.get("items") or []
        if not isinstance(raw_items, list) or len(raw_items) == 0:
            raise ValidationError("Cart must contain at least one product.")

        merged_quantities: dict[int, int] = {}
        for item in raw_items:
            if not isinstance(item, dict):
                raise ValidationError("Each cart item must be a valid object.")
            product_id = parse_strict_int(item.get("product_id", 0), "product_id")
            qty = parse_strict_int(item.get("quantity", 0), "quantity")
            if product_id <= 0 or qty <= 0:
                raise ValidationError("Each cart item quantity must be greater than zero.")
            merged_quantities[product_id] = merged_quantities.get(product_id, 0) + qty

        now = utc_now_iso()
        sale_uuid = new_sync_uuid()

        with transaction(self.conn) as conn:
            customer_row: sqlite3.Row | None = None
            if customer_id is not None:
                customer_row = conn.execute(
                    "SELECT * FROM customers WHERE id = ?",
                    (customer_id,),
                ).fetchone()
                if customer_row is None:
                    raise NotFoundError(f"Customer {customer_id} not found.")

            prepared_lines: list[dict[str, Any]] = []
            subtotal = 0.0
            tax_amount = 0.0

            for product_id, qty in merged_quantities.items():
                product = conn.execute(
                    """
                    SELECT id, name, selling_price, gst_rate, is_active
                    FROM products
                    WHERE id = ?
                    """,
                    (product_id,),
                ).fetchone()
                if product is None or int(product["is_active"]) != 1:
                    raise NotFoundError(f"Active product {product_id} not found.")

                unit_price = round(float(product["selling_price"]), 2)
                gst_rate = float(product["gst_rate"])
                line_base = round(qty * unit_price, 2)
                line_tax = round(line_base * (gst_rate / 100.0), 2)
                line_total = round(line_base + line_tax, 2)
                subtotal = round(subtotal + line_base, 2)
                tax_amount = round(tax_amount + line_tax, 2)

                prepared_lines.append(
                    {
                        "product_id": product_id,
                        "quantity": qty,
                        "unit_price": unit_price,
                        "gst_rate": gst_rate,
                        "line_total": line_total,
                    }
                )

            total_amount = round(subtotal + tax_amount, 2)
            if payment_mode == "CREDIT":
                paid_amount = 0.0
                credit_amount = total_amount
            else:
                paid_amount = total_amount
                credit_amount = 0.0

            invoice_no = self._next_invoice_no(conn, now)
            cur = conn.execute(
                """
                INSERT INTO sales (
                    sync_uuid, invoice_no, customer_id, payment_mode,
                    subtotal, tax_amount, total_amount, paid_amount, credit_amount, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sale_uuid,
                    invoice_no,
                    customer_id,
                    payment_mode,
                    subtotal,
                    tax_amount,
                    total_amount,
                    paid_amount,
                    credit_amount,
                    now,
                ),
            )
            sale_id = int(cur.lastrowid)

            for line in prepared_lines:
                conn.execute(
                    """
                    INSERT INTO sale_items (
                        sale_id, product_id, quantity, unit_price, gst_rate, line_total
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        sale_id,
                        line["product_id"],
                        line["quantity"],
                        line["unit_price"],
                        line["gst_rate"],
                        line["line_total"],
                    ),
                )

            InventoryService(conn).deduct_stock_for_sale(
                sale_id=sale_id,
                items=[
                    {"product_id": line["product_id"], "quantity": line["quantity"]}
                    for line in prepared_lines
                ],
                conn=conn,
            )

            if credit_amount > 0 and customer_row is not None:
                new_balance = round(float(customer_row["credit_balance"]) + credit_amount, 2)
                conn.execute(
                    "UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ?",
                    (new_balance, now, customer_id),
                )
                updated_customer = dict(
                    conn.execute(
                        "SELECT * FROM customers WHERE id = ?",
                        (customer_id,),
                    ).fetchone()
                )
                enqueue_outbox(
                    conn,
                    entity_type="customers",
                    entity_uuid=str(customer_row["sync_uuid"]),
                    operation="UPSERT",
                    payload=updated_customer,
                )

            created_sale = self.get_sale(sale_id)
            enqueue_outbox(
                conn,
                entity_type="sales",
                entity_uuid=sale_uuid,
                operation="APPEND",
                payload=created_sale,
            )
            return created_sale

    def return_sale(self, sale_id: int, *, reason: str = "Customer return") -> dict[str, Any]:
        """Atomically mark a completed sale as RETURNED, restore stock, and reverse credit."""
        clean_reason = (reason or "").strip() or "Customer return"
        now = utc_now_iso()

        with transaction(self.conn) as conn:
            sale = self.get_sale(sale_id)
            if str(sale.get("status", "COMPLETED")) != "COMPLETED":
                raise ValidationError(
                    f"Invoice {sale['invoice_no']} is already {sale['status']}."
                )

            conn.execute(
                """
                UPDATE sales
                SET status = 'RETURNED', returned_at = ?, return_reason = ?
                WHERE id = ?
                """,
                (now, clean_reason, sale_id),
            )

            inv_svc = InventoryService(conn)
            for item in sale["items"]:
                product_row = conn.execute(
                    "SELECT is_active FROM products WHERE id = ?",
                    (item["product_id"],),
                ).fetchone()
                if product_row is not None and int(product_row["is_active"]) == 1:
                    inv_svc.adjust_stock(
                        int(item["product_id"]),
                        int(item["quantity"]),
                        f"Return {sale['invoice_no']}: {clean_reason}",
                        movement_type="RETURN",
                        reference_type="SALE_RETURN",
                        reference_id=sale_id,
                        conn=conn,
                    )

            credit_amt = round(float(sale.get("credit_amount") or 0.0), 2)
            customer_id = sale.get("customer_id")
            if credit_amt > 0 and customer_id is not None:
                cust = conn.execute(
                    "SELECT credit_balance, sync_uuid FROM customers WHERE id = ?",
                    (customer_id,),
                ).fetchone()
                if cust is not None:
                    new_bal = max(0.0, round(float(cust["credit_balance"]) - credit_amt, 2))
                    conn.execute(
                        "UPDATE customers SET credit_balance = ?, updated_at = ? WHERE id = ?",
                        (new_bal, now, customer_id),
                    )
                    enqueue_outbox(
                        conn,
                        entity_type="customers",
                        entity_uuid=str(cust["sync_uuid"]),
                        operation="UPSERT",
                        payload={"id": customer_id, "credit_balance": new_bal, "updated_at": now},
                    )

            updated_sale = self.get_sale(sale_id)
            enqueue_outbox(
                conn,
                entity_type="sales",
                entity_uuid=str(updated_sale["sync_uuid"]),
                operation="UPSERT",
                payload=updated_sale,
            )
            return updated_sale
