import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Theme } from "@astryxdesign/core/theme";
import { vellumCobaltTheme } from "@/theme/vellum-cobalt";
import { DashboardPage } from "./DashboardPage";

const mockFetch = vi.fn();
globalThis.fetch = mockFetch as unknown as typeof fetch;

describe("DashboardPage", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockImplementation(async (url: string) => {
      if (url === "/api/products") {
        return { ok: true, json: async () => ({ items: [{ id: 1 }, { id: 2 }] }) };
      }
      if (url === "/api/customers") {
        return {
          ok: true,
          json: async () => ({
            items: [
              { id: 1, name: "Ananya Menon", phone: "9847001122", credit_balance: 450 },
              { id: 2, name: "Ramesh Nair", phone: "9847002233", credit_balance: 0 },
            ],
          }),
        };
      }
      if (url.startsWith("/api/reports/daily-sales")) {
        return {
          ok: true,
          json: async () => ({
            items: [],
            totals: { bill_count: 3, subtotal: 1000, tax_amount: 50, total_sales: 1050 },
          }),
        };
      }
      if (url.startsWith("/api/reports/payment-summary")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              { payment_mode: "CASH", bill_count: 2, total_amount: 600 },
              { payment_mode: "CREDIT", bill_count: 1, total_amount: 450 },
            ],
            grand_total: 1050,
          }),
        };
      }
      if (url === "/api/reports/low-stock") {
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                id: 2,
                sku: "SKU-OIL-01",
                name: "Sunflower Oil 1L",
                category_name: "Staples",
                unit: "ltr",
                stock_qty: 3,
                reorder_level: 10,
                suggested_order_qty: 17,
                estimated_cost: 2210,
              },
            ],
            total_estimated_cost: 2210,
          }),
        };
      }
      if (url.startsWith("/api/reports/transactions")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                tx_type: "SALE",
                reference_no: "INV-20261216-0001",
                party_name: "Walk-in Customer",
                payment_mode: "CASH",
                amount: 1050,
                created_at: "2026-12-16T10:00:00",
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected dashboard request: ${url}`);
    });
  });

  it("shows current store metrics, payment mix, and actionable stock alerts", async () => {
    const onNavigate = vi.fn();
    const onRestockProduct = vi.fn();
    render(
      <Theme theme={vellumCobaltTheme} mode="light">
        <DashboardPage onNavigate={onNavigate} onRestockProduct={onRestockProduct} />
      </Theme>,
    );

    expect(await screen.findByRole("heading", { name: "Store Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("INV-20261216-0001")).toBeInTheDocument();
    expect(screen.getByText("Sunflower Oil 1L")).toBeInTheDocument();
    expect(screen.getByText("Active Products")).toBeInTheDocument();
    expect(screen.getAllByText("Customers").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("7-Day Sales Trend")).toBeInTheDocument();
    expect(screen.getByText("Payment Mix (7 Days)")).toBeInTheDocument();
    expect(screen.getByText("₹2,210.00")).toBeInTheDocument();
    expect(screen.getAllByText("₹1,050.00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("₹450.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("3 / 10 ltr")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reorder Sunflower Oil 1L" }));
    expect(onRestockProduct).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole("button", { name: "New Sale" }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith("billing");
    });
  });
});
