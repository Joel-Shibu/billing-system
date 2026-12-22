import { demoStore } from "./demoStore";
import type {
  AuthMeResponse,
  AuthUser,
  Category,
  CreatePurchasePayload,
  CreateSalePayload,
  Customer,
  CustomerLedger,
  CustomerPayload,
  CustomerPayment,
  CustomerPaymentPayload,
  DailySalesRow,
  DemoAccount,
  InventoryItem,
  LowStockReportRow,
  PaymentSummaryRow,
  Product,
  ProductPayload,
  Purchase,
  PurchaseReportRow,
  Sale,
  StockMovement,
  StoreProfile,
  Supplier,
  SupplierPayload,
  SyncStatus,
  TransactionHistoryRow,
  UserRole,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let usingDemoFallback = false;
let onUnauthorized: (() => void) | null = null;

/** Register a callback invoked whenever a protected API returns 401 UNAUTHORIZED. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

/** Indicates whether the frontend fell back to built-in Demo Store (when Flask is stopped). */
export function isDemoFallbackActive(): boolean {
  return usingDemoFallback;
}

function isProxyOrNetworkUnavailable(status: number, _hasStructuredApiError: boolean): boolean {
  return status >= 502;
}

async function requestOrDemo<T>(url: string, fallback: () => T, options?: RequestInit): Promise<T> {
  const isTestEnv = import.meta.env.MODE === "test";
  try {
    const response = await fetch(url, {
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers ?? {}),
      },
      ...options,
    });

    const data = await response.json().catch(() => null);
    const hasStructuredError = Boolean(data && typeof data === "object" && "error" in data);

    if (!response.ok) {
      if (response.status === 401 && !url.startsWith("/api/auth/")) {
        onUnauthorized?.();
      }
      if (!isTestEnv && isProxyOrNetworkUnavailable(response.status, hasStructuredError)) {
        usingDemoFallback = true;
        return fallback();
      }
      const errObj = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        response.status,
        errObj?.code ?? "API_ERROR",
        errObj?.message ?? `Request failed (${response.status})`,
      );
    }

    usingDemoFallback = false;
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (!isTestEnv) {
      usingDemoFallback = true;
      return fallback();
    }
    throw err;
  }
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

export const api = {
  // Auth, Store Profile & Staff RBAC
  getAuthMe: async (): Promise<AuthMeResponse> => {
    const res = await fetch("/api/auth/me", { credentials: "include" });
    if (!res.ok) throw new ApiError(res.status, "AUTH_CHECK_FAILED", "Could not verify session.");
    return (await res.json()) as AuthMeResponse;
  },
  getDemoAccounts: async (): Promise<{ enabled: boolean; accounts: DemoAccount[] }> => {
    const res = await fetch("/api/auth/demo-accounts", { credentials: "include" });
    if (!res.ok) return { enabled: false, accounts: [] };
    return (await res.json()) as { enabled: boolean; accounts: DemoAccount[] };
  },
  login: async (email: string, password: string): Promise<{ user: AuthUser; store: StoreProfile }> => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const errObj = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(res.status, errObj?.code ?? "LOGIN_FAILED", errObj?.message ?? "Sign in failed.");
    }
    return data as { user: AuthUser; store: StoreProfile };
  },
  logout: async (): Promise<void> => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
  },
  updateStore: async (payload: Partial<StoreProfile>): Promise<{ store: StoreProfile }> =>
    requestOrDemo<{ store: StoreProfile }>(
      "/api/store",
      () => {
        throw new Error("Store settings require an active backend.");
      },
      { method: "PUT", body: JSON.stringify(payload) },
    ),
  listUsers: () =>
    requestOrDemo<{ items: AuthUser[] }>("/api/auth/users", () => ({ items: [] })),
  createUser: (payload: { email: string; name: string; password: string; role: UserRole }) =>
    requestOrDemo<{ item: AuthUser }>(
      "/api/auth/users",
      () => {
        throw new Error("User management requires an active backend.");
      },
      { method: "POST", body: JSON.stringify(payload) },
    ),
  updateUser: (
    id: number,
    payload: Partial<{ name: string; role: UserRole; is_active: boolean; password: string }>,
  ) =>
    requestOrDemo<{ item: AuthUser }>(
      `/api/auth/users/${id}`,
      () => {
        throw new Error("User management requires an active backend.");
      },
      { method: "PUT", body: JSON.stringify(payload) },
    ),

  // Categories
  listCategories: () =>
    requestOrDemo<{ items: Category[] }>("/api/categories", () => demoStore.listCategories()),

  // Products
  listProducts: (params: { search?: string; category_id?: string; include_inactive?: boolean } = {}) =>
    requestOrDemo<{ items: Product[] }>(`/api/products${buildQuery(params)}`, () =>
      demoStore.listProducts(params),
    ),
  lookupProductByCode: (code: string) =>
    requestOrDemo<{ item: Product }>(`/api/products/lookup${buildQuery({ code })}`, () =>
      demoStore.lookupProductByCode(code),
    ),
  createProduct: (payload: ProductPayload) =>
    requestOrDemo<{ item: Product }>("/api/products", () => demoStore.createProduct(payload), {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateProduct: (id: number, payload: Partial<ProductPayload>) =>
    requestOrDemo<{ item: Product }>(
      `/api/products/${id}`,
      () => demoStore.updateProduct(id, payload),
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),
  deleteProduct: (id: number) =>
    requestOrDemo<{ action: "deleted" | "archived"; id: number }>(
      `/api/products/${id}`,
      () => demoStore.deleteProduct(id),
      { method: "DELETE" },
    ),

  // Inventory
  listInventory: (params: { search?: string; filter?: string } = {}) =>
    requestOrDemo<{
      items: InventoryItem[];
      summary: { total_skus: number; low_stock_count: number; out_of_stock_count: number; total_valuation: number };
    }>(`/api/inventory${buildQuery(params)}`, () => demoStore.listInventory(params)),
  listLowStock: () =>
    requestOrDemo<{ items: InventoryItem[]; count: number }>("/api/inventory/low-stock", () =>
      demoStore.listLowStock(),
    ),
  adjustStock: (payload: { product_id: number; quantity_delta: number; reason: string }) =>
    requestOrDemo<{ item: InventoryItem; movement: StockMovement }>(
      "/api/inventory/adjust",
      () => demoStore.adjustStock(payload),
      { method: "POST", body: JSON.stringify(payload) },
    ),
  listMovements: (params: { product_id?: string; movement_type?: string } = {}) =>
    requestOrDemo<{ items: StockMovement[] }>(
      `/api/inventory/movements${buildQuery(params)}`,
      () => demoStore.listMovements(params),
    ),

  // Suppliers & Purchases
  listSuppliers: (params: { search?: string } = {}) =>
    requestOrDemo<{ items: Supplier[] }>(`/api/suppliers${buildQuery(params)}`, () =>
      demoStore.listSuppliers(params),
    ),
  createSupplier: (payload: SupplierPayload) =>
    requestOrDemo<{ item: Supplier }>("/api/suppliers", () => demoStore.createSupplier(payload), {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSupplier: (id: number, payload: Partial<SupplierPayload> & { is_active?: number }) =>
    requestOrDemo<{ item: Supplier }>(
      `/api/suppliers/${id}`,
      () => demoStore.updateSupplier(id, payload),
      { method: "PUT", body: JSON.stringify(payload) },
    ),
  listPurchases: (params: { supplier_id?: string; date_from?: string; date_to?: string } = {}) =>
    requestOrDemo<{ items: Purchase[] }>(`/api/purchases${buildQuery(params)}`, () =>
      demoStore.listPurchases(params),
    ),
  getPurchase: (id: number) =>
    requestOrDemo<{ item: Purchase }>(`/api/purchases/${id}`, () => demoStore.getPurchase(id)),
  createPurchase: (payload: CreatePurchasePayload) =>
    requestOrDemo<{ item: Purchase }>("/api/purchases", () => demoStore.createPurchase(payload), {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Reports
  getDailySales: (params: { date_from?: string; date_to?: string } = {}) =>
    requestOrDemo<{
      items: DailySalesRow[];
      totals: { bill_count: number; subtotal: number; tax_amount: number; total_sales: number };
    }>(`/api/reports/daily-sales${buildQuery(params)}`, () => demoStore.getDailySales(params)),
  getPaymentSummary: (params: { date_from?: string; date_to?: string } = {}) =>
    requestOrDemo<{ items: PaymentSummaryRow[]; grand_total: number }>(
      `/api/reports/payment-summary${buildQuery(params)}`,
      () => demoStore.getPaymentSummary(params),
    ),
  getPurchaseReport: (params: { date_from?: string; date_to?: string; supplier_id?: string } = {}) =>
    requestOrDemo<{
      items: PurchaseReportRow[];
      totals: { order_count: number; total_spend: number; tax_amount: number };
    }>(`/api/reports/purchases${buildQuery(params)}`, () => demoStore.getPurchaseReport(params)),
  getTransactions: (params: { tx_type?: string; date_from?: string; date_to?: string; search?: string } = {}) =>
    requestOrDemo<{ items: TransactionHistoryRow[] }>(
      `/api/reports/transactions${buildQuery(params)}`,
      () => demoStore.getTransactions(params),
    ),
  getLowStockReport: () =>
    requestOrDemo<{ items: LowStockReportRow[]; total_estimated_cost: number }>(
      "/api/reports/low-stock",
      () => demoStore.getLowStockReport(),
    ),
  getExportCsvUrl: (reportType: string, params: { date_from?: string; date_to?: string } = {}) =>
    `/api/reports/export${buildQuery({ type: reportType, ...params })}`,

  // Local Backup / Sync Status
  getSyncStatus: () =>
    requestOrDemo<SyncStatus>("/api/sync/status", () => demoStore.getSyncStatus()),
  triggerSyncNow: () =>
    requestOrDemo<SyncStatus>("/api/sync/now", () => demoStore.getSyncStatus(), { method: "POST" }),

  // Customers & Credit
  listCustomers: (params: { search?: string; has_credit?: boolean } = {}) =>
    requestOrDemo<{ items: Customer[] }>(`/api/customers${buildQuery(params)}`, () =>
      demoStore.listCustomers(params),
    ),
  getCustomer: (id: number) =>
    requestOrDemo<{ item: Customer }>(`/api/customers/${id}`, () => demoStore.getCustomer(id)),
  createCustomer: (payload: CustomerPayload) =>
    requestOrDemo<{ item: Customer }>("/api/customers", () => demoStore.createCustomer(payload), {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCustomer: (id: number, payload: Partial<CustomerPayload>) =>
    requestOrDemo<{ item: Customer }>(
      `/api/customers/${id}`,
      () => demoStore.updateCustomer(id, payload),
      { method: "PUT", body: JSON.stringify(payload) },
    ),
  getCustomerLedger: (id: number) =>
    requestOrDemo<CustomerLedger>(`/api/customers/${id}/ledger`, () =>
      demoStore.getCustomerLedger(id),
    ),
  recordCustomerPayment: (id: number, payload: CustomerPaymentPayload) =>
    requestOrDemo<{ customer: Customer; payment: CustomerPayment }>(
      `/api/customers/${id}/payments`,
      () => demoStore.recordCustomerPayment(id, payload),
      { method: "POST", body: JSON.stringify(payload) },
    ),
  deleteCustomer: (id: number) =>
    requestOrDemo<{ action: "deleted" | "archived"; id: number }>(
      `/api/customers/${id}`,
      () => {
        throw new Error("Customer removal requires an active backend.");
      },
      { method: "DELETE" },
    ),

  // Billing & Checkout
  listSales: (limit = 50) =>
    requestOrDemo<{ items: Sale[] }>(`/api/billing/sales${buildQuery({ limit })}`, () =>
      demoStore.listSales(limit),
    ),
  getSale: (id: number) =>
    requestOrDemo<{ item: Sale }>(`/api/billing/sales/${id}`, () => demoStore.getSale(id)),
  createSale: (payload: CreateSalePayload) =>
    requestOrDemo<{ item: Sale }>("/api/billing/sales", () => demoStore.createSale(payload), {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  returnSale: (id: number, reason = "Customer return") =>
    requestOrDemo<{ item: Sale }>(
      `/api/billing/sales/${id}/return`,
      () => {
        throw new Error("Invoice return requires an active backend.");
      },
      { method: "POST", body: JSON.stringify({ reason }) },
    ),
};
