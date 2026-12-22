import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  LinearScale,
  Tooltip as ChartTooltip,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import { ArrowRight, Plus, ShoppingBag, WarningCircle } from "@phosphor-icons/react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { useMediaQuery } from "@astryxdesign/core/hooks";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Section } from "@astryxdesign/core/Section";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { pixel, proportional, Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

import { api } from "@/api/client";
import type {
  Customer,
  DailySalesRow,
  LowStockReportRow,
  PaymentSummaryRow,
  Product,
  TransactionHistoryRow,
} from "@/api/types";
import type { AppRoute } from "@/components/Layout/AppFrame";
import { getMalayalamProductLabel } from "@/data/keralaLocale";
import { allocateRoundedPercentages, formatINR, roundMoney } from "@/lib/format";

ChartJS.register(CategoryScale, LinearScale, BarElement, ChartTooltip);

interface DashboardPageProps {
  onNavigate: (route: AppRoute) => void;
  onRestockProduct?: (productId: number) => void;
}

interface DashboardData {
  products: Product[];
  customers: Customer[];
  todaySales: number;
  todayTax: number;
  todayTransactions: number;
  weeklySales: DailySalesRow[];
  weeklyTotal: number;
  weeklyBills: number;
  payments: PaymentSummaryRow[];
  lowStock: LowStockReportRow[];
  estimatedReorderCost: number;
  recentSales: TransactionHistoryRow[];
}

function getIsoOffset(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

function formatShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  return Number.isNaN(parsed.getTime())
    ? isoDate
    : parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatTimestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      });
}

function formatTodayHeader(): string {
  return new Date().toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function DashboardPage({ onNavigate, onRestockProduct }: DashboardPageProps) {
  const isPhone = useMediaQuery("(max-width: 767px)");
  const [data, setData] = useState<DashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const today = getIsoOffset(0);
      const sevenDaysAgo = getIsoOffset(6);
      const [products, customers, todaySalesRes, weeklySalesRes, paymentsRes, lowStock, transactions] =
        await Promise.all([
          api.listProducts(),
          api.listCustomers(),
          api.getDailySales({ date_from: today, date_to: today }),
          api.getDailySales({ date_from: sevenDaysAgo, date_to: today }),
          api.getPaymentSummary({ date_from: sevenDaysAgo, date_to: today }),
          api.getLowStockReport(),
          api.getTransactions({ tx_type: "SALE" }),
        ]);
      setData({
        products: products.items,
        customers: customers.items,
        todaySales: todaySalesRes.totals.total_sales,
        todayTax: todaySalesRes.totals.tax_amount,
        todayTransactions: todaySalesRes.totals.bill_count,
        weeklySales: weeklySalesRes.items,
        weeklyTotal: weeklySalesRes.totals.total_sales,
        weeklyBills: weeklySalesRes.totals.bill_count,
        payments: paymentsRes.items,
        lowStock: lowStock.items,
        estimatedReorderCost: lowStock.total_estimated_cost,
        recentSales: transactions.items.slice(0, 8),
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load store overview.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const weeklyChartData = useMemo(() => {
    const ordered = [...(data?.weeklySales ?? [])].reverse();
    return {
      labels: ordered.map((row) => formatShortDate(row.sale_date)),
      datasets: [
        {
          label: "Daily Sales (INR)",
          data: ordered.map((row) => row.total_sales),
          backgroundColor: "#171513",
          hoverBackgroundColor: "#183BF0",
          borderRadius: 5,
          maxBarThickness: 44,
        },
      ],
    };
  }, [data?.weeklySales]);

  const paymentShares = useMemo(
    () => allocateRoundedPercentages((data?.payments ?? []).map((row) => row.total_amount)),
    [data?.payments],
  );

  const metricsSummary = useMemo(() => {
    const customers = data?.customers ?? [];
    const lowStock = data?.lowStock ?? [];
    const products = data?.products ?? [];
    const outOfStockCount = lowStock.filter((item) => item.stock_qty <= 0).length;
    const creditCustomers = customers
      .filter((customer) => customer.credit_balance > 0)
      .sort((a, b) => b.credit_balance - a.credit_balance);
    const outstandingCredit = roundMoney(
      customers.reduce((total, customer) => total + customer.credit_balance, 0),
    );
    const inStockCount = Math.max(0, products.length - lowStock.length);
    const avgBill =
      data && data.todayTransactions > 1
        ? roundMoney(data.todaySales / data.todayTransactions)
        : null;
    return {
      outOfStockCount,
      creditCustomers,
      topCreditCustomer: creditCustomers[0] ?? null,
      outstandingCredit,
      inStockCount,
      avgBill,
    };
  }, [data]);

  const columns: TableColumn<TransactionHistoryRow>[] = [
    {
      key: "created_at",
      header: "Date",
      width: pixel(120),
      renderCell: (sale) => (
        <Text type="supporting" className="tabular-mono whitespace-nowrap">
          {formatTimestamp(sale.created_at)}
        </Text>
      ),
    },
    {
      key: "reference_no",
      header: "Invoice",
      width: pixel(172),
      renderCell: (sale) => (
        <Text weight="semibold" className="code-mono whitespace-nowrap">
          {sale.reference_no}
        </Text>
      ),
    },
    {
      key: "party_name",
      header: "Customer",
      width: proportional(1, { minWidth: 110 }),
      renderCell: (sale) => <Text>{sale.party_name}</Text>,
    },
    {
      key: "payment_mode",
      header: "Payment",
      width: pixel(98),
      renderCell: (sale) => (
        <Badge
          variant={
            sale.payment_mode === "CASH"
              ? "success"
              : sale.payment_mode === "DEBIT" || sale.payment_mode === "UPI"
                ? "info"
                : "neutral"
          }
          label={sale.payment_mode}
        />
      ),
    },
    {
      key: "amount",
      header: "Total",
      width: pixel(104),
      align: "end",
      renderCell: (sale) => (
        <Text weight="bold" className="tabular-mono whitespace-nowrap">
          {formatINR(sale.amount)}
        </Text>
      ),
    },
  ];

  return (
    <VStack gap={4}>
      <Section variant="transparent" padding={0} paddingBlockEnd={3} dividers={["bottom"]}>
        <HStack justify="between" align="end" wrap="wrap" gap={3}>
          <VStack gap={1}>
            <Heading level={1} weight="bold">
              Store Dashboard
            </Heading>
            <Text type="supporting">
              {formatTodayHeader()} · State GST 32 · Live counter &amp; stock overview
            </Text>
          </VStack>
          <HStack gap={2} wrap="wrap">
            <Button
              variant="ghost"
              icon={<Icon icon={Plus} size="sm" />}
              label="Record Purchase"
              onClick={() => onNavigate("new-purchase")}
            />
            <Button
              variant="secondary"
              label="New Sale"
              icon={<Icon icon={ArrowRight} size="sm" />}
              onClick={() => onNavigate("billing")}
            />
            <Button
              variant="primary"
              label="View Reports"
              onClick={() => onNavigate("reports")}
            />
          </HStack>
        </HStack>
      </Section>

      {loadError && (
        <Banner
          status="error"
          title="Could not load store overview"
          description={loadError}
          endContent={<Button size="sm" variant="secondary" label="Retry" onClick={loadDashboard} />}
        />
      )}

      {/* Grounded 6-Metric Hairline Strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-container)] border border-[var(--color-border)] bg-[var(--color-border)] md:grid-cols-3 xl:grid-cols-6">
        <Metric
          label="Active Products"
          value={isLoading ? null : String(data?.products.length ?? 0)}
          hint={
            isLoading
              ? null
              : `${metricsSummary.inStockCount} healthy · ${data?.lowStock.length ?? 0} low`
          }
          onClick={() => onNavigate("products")}
        />
        <Metric
          label="Customers"
          value={isLoading ? null : String(data?.customers.length ?? 0)}
          hint={
            isLoading
              ? null
              : `${metricsSummary.creditCustomers.length} with credit due`
          }
          onClick={() => onNavigate("customers")}
        />
        <Metric
          label="Today's Sales"
          value={isLoading ? null : formatINR(data?.todaySales ?? 0)}
          hint={isLoading ? null : `GST ${formatINR(data?.todayTax ?? 0)}`}
          onClick={() => onNavigate("reports")}
        />
        <Metric
          label="Today's Transactions"
          value={isLoading ? null : String(data?.todayTransactions ?? 0)}
          hint={
            isLoading
              ? null
              : metricsSummary.avgBill !== null
                ? `Avg ${formatINR(metricsSummary.avgBill)}`
                : "Today's completed bills"
          }
          onClick={() => onNavigate("billing")}
        />
        <Metric
          label="Outstanding Credit"
          value={isLoading ? null : formatINR(metricsSummary.outstandingCredit)}
          hint={
            isLoading
              ? null
              : metricsSummary.topCreditCustomer
                ? `Lead: ${metricsSummary.topCreditCustomer.name.split(" ")[0]}`
                : "All accounts settled"
          }
          onClick={() => onNavigate("customers")}
        />
        <Metric
          label="Low-Stock Products"
          value={isLoading ? null : String(data?.lowStock.length ?? 0)}
          hint={
            isLoading
              ? null
              : metricsSummary.outOfStockCount > 0
                ? `${metricsSummary.outOfStockCount} out of stock`
                : "All SKUs above zero"
          }
          onClick={() => onNavigate("inventory")}
        />
      </div>

      {/* Middle Analytics Row: 7-Day Sales Trend + Payment Mix & Credit Watch */}
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Section padding={4} className="ledger-sheet">
          <VStack gap={3}>
            <HStack justify="between" align="end" wrap="wrap" gap={2}>
              <VStack gap={0.5}>
                <Heading level={2} weight="bold">
                  7-Day Sales Trend
                </Heading>
                <Text type="supporting">
                  Daily retail checkout revenue across Cash, Debit, and Credit
                </Text>
              </VStack>
              {!isLoading && (
                <VStack gap={0} align="end">
                  <Text weight="bold" className="tabular-mono">
                    {formatINR(data?.weeklyTotal ?? 0)}
                  </Text>
                  <Text type="supporting" className="tabular-mono">
                    {data?.weeklyBills ?? 0} bills (7 days)
                  </Text>
                </VStack>
              )}
            </HStack>

            {isLoading ? (
              <Skeleton height={200} />
            ) : (data?.weeklySales.length ?? 0) === 0 ? (
              <EmptyState
                isCompact
                title="No sales in the last 7 days"
                description="Completed counter bills will appear in this daily trend chart."
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Open Billing"
                    onClick={() => onNavigate("billing")}
                  />
                }
              />
            ) : (
              <div className="h-[200px]">
                <Bar
                  data={weeklyChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      x: {
                        ticks: {
                          color: "#565047",
                          font: { family: '"Plus Jakarta Sans", sans-serif', size: 11 },
                        },
                        grid: { display: false },
                      },
                      y: {
                        ticks: {
                          color: "#565047",
                          font: { family: '"Plus Jakarta Sans", sans-serif', size: 11 },
                        },
                        grid: { color: "#EAE4D2" },
                      },
                    },
                  }}
                />
              </div>
            )}
          </VStack>
        </Section>

        <Section padding={4} className="ledger-sheet">
          <VStack gap={3} justify="between" height="100%">
            <VStack gap={3}>
              <HStack justify="between" align="center">
                <VStack gap={0.5}>
                  <Heading level={2} weight="bold">
                    Payment Mix (7 Days)
                  </Heading>
                  <Text type="supporting">Share of sales by settlement mode</Text>
                </VStack>
                <Button
                  size="sm"
                  variant="ghost"
                  label="Breakdown"
                  onClick={() => onNavigate("reports")}
                />
              </HStack>

              {isLoading ? (
                <VStack gap={2}>
                  <Skeleton height={36} />
                  <Skeleton height={36} />
                  <Skeleton height={36} />
                </VStack>
              ) : (data?.payments.length ?? 0) === 0 ? (
                <EmptyState
                  isCompact
                  title="No payment data yet"
                  description="Cash, Debit, and Credit shares appear after checkout."
                />
              ) : (
                <VStack gap={3}>
                  {(data?.payments ?? []).map((payment, idx) => {
                    const pct = paymentShares[idx] ?? 0;
                    const variant =
                      payment.payment_mode === "CASH"
                        ? "accent"
                        : payment.payment_mode === "DEBIT" || payment.payment_mode === "UPI"
                          ? "warning"
                          : "neutral";
                    return (
                      <VStack key={payment.payment_mode} gap={1}>
                        <HStack justify="between" align="center" gap={2}>
                          <HStack gap={2} align="center">
                            <Text weight="semibold">{payment.payment_mode}</Text>
                            <Text type="supporting" className="tabular-mono">
                              {payment.bill_count} {payment.bill_count === 1 ? "bill" : "bills"}
                            </Text>
                          </HStack>
                          <HStack gap={1.5} align="center">
                            <Text weight="semibold" className="tabular-mono">
                              {formatINR(payment.total_amount)}
                            </Text>
                            <Text type="supporting" className="tabular-mono">
                              ({pct}%)
                            </Text>
                          </HStack>
                        </HStack>
                        <ProgressBar
                          label={`${payment.payment_mode} payment share`}
                          isLabelHidden
                          value={pct}
                          max={100}
                          variant={variant}
                        />
                      </VStack>
                    );
                  })}
                </VStack>
              )}
            </VStack>

            <VStack gap={2}>
              <Divider />
              <HStack justify="between" align="center" gap={2}>
                <VStack gap={0.5}>
                  <Text type="supporting" weight="semibold">
                    Credit Watch
                  </Text>
                  <Text weight="semibold">
                    {metricsSummary.topCreditCustomer
                      ? `${metricsSummary.topCreditCustomer.name} · ${formatINR(metricsSummary.topCreditCustomer.credit_balance)}`
                      : "No overdue balances"}
                  </Text>
                </VStack>
                <Button
                  size="sm"
                  variant="secondary"
                  label="Customers"
                  onClick={() => onNavigate("customers")}
                />
              </HStack>
            </VStack>
          </VStack>
        </Section>
      </div>

      {/* Bottom Operational Row: Recent Sales + Actionable Stock Attention */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Section padding={4} className="ledger-sheet">
          <VStack gap={3}>
            <HStack justify="between" align="center">
              <Heading level={2} weight="bold">
                Recent Sales
              </Heading>
              <Button
                size="sm"
                variant="ghost"
                label="All Reports"
                onClick={() => onNavigate("reports")}
              />
            </HStack>
            {isLoading ? (
              <VStack gap={2}>
                <Skeleton height={44} />
                <Skeleton height={44} />
                <Skeleton height={44} />
              </VStack>
            ) : isPhone ? (
              (data?.recentSales.length ?? 0) === 0 ? (
                <EmptyState
                  title="No sales yet"
                  description="Completed checkout invoices will appear here."
                  actions={
                    <Button
                      variant="secondary"
                      label="Start a Sale"
                      onClick={() => onNavigate("billing")}
                    />
                  }
                />
              ) : (
                <List hasDividers density="balanced">
                  {(data?.recentSales ?? []).map((sale) => (
                    <ListItem
                      key={sale.reference_no}
                      itemKey={sale.reference_no}
                      label={sale.reference_no}
                      description={`${formatTimestamp(sale.created_at)} · ${sale.party_name} · ${sale.payment_mode}`}
                      endContent={
                        <Text weight="bold" className="tabular-mono whitespace-nowrap">
                          {formatINR(sale.amount)}
                        </Text>
                      }
                    />
                  ))}
                </List>
              )
            ) : (
              <div className="pos-table-scroll dashboard-sales-table">
                <Table
                  data={data?.recentSales ?? []}
                  columns={columns}
                  idKey="reference_no"
                  density="balanced"
                  emptyState={
                    <EmptyState
                      title="No sales yet"
                      description="Completed checkout invoices will appear here."
                      actions={
                        <Button
                          variant="secondary"
                          label="Start a Sale"
                          onClick={() => onNavigate("billing")}
                        />
                      }
                    />
                  }
                />
              </div>
            )}
          </VStack>
        </Section>

        <Section padding={4} className="ledger-sheet">
          <VStack gap={3}>
            <HStack justify="between" align="center">
              <HStack gap={2} align="center">
                <Icon icon={WarningCircle} color="accent" size="sm" />
                <Heading level={2} weight="bold">
                  Stock Attention
                </Heading>
              </HStack>
              <Button
                size="sm"
                variant="ghost"
                label="Inventory"
                onClick={() => onNavigate("inventory")}
              />
            </HStack>
            {isLoading ? (
              <VStack gap={2}>
                <Skeleton height={44} />
                <Skeleton height={44} />
              </VStack>
            ) : data?.lowStock.length ? (
              <VStack gap={2}>
                {data.lowStock.slice(0, 6).map((product, idx, arr) => {
                  const ml = getMalayalamProductLabel(product.sku, product.name);
                  const isOut = product.stock_qty <= 0;
                  return (
                    <VStack key={product.id} gap={2}>
                      <HStack justify="between" align="center" gap={2}>
                        <VStack gap={0.5}>
                          <HStack gap={1.5} align="center">
                            <StatusDot
                              variant={isOut ? "error" : "warning"}
                              label={isOut ? "Out of stock" : "Low stock"}
                            />
                            <Text weight="semibold">{product.name}</Text>
                          </HStack>
                          <HStack gap={2} align="center" wrap="wrap">
                            {ml && (
                              <Text type="supporting" className="malayalam-label">
                                {ml}
                              </Text>
                            )}
                            <Text type="supporting" className="code-mono">
                              {product.sku}
                            </Text>
                          </HStack>
                        </VStack>
                        <HStack gap={2} align="center">
                          <Text weight="semibold" className="tabular-mono whitespace-nowrap">
                            {product.stock_qty} / {product.reorder_level} {product.unit}
                          </Text>
                          {onRestockProduct && (
                            <Button
                              size="sm"
                              variant={isOut ? "primary" : "secondary"}
                              icon={<Icon icon={ShoppingBag} size="sm" />}
                              label={`Reorder ${product.name}`}
                              isIconOnly
                              onClick={() => onRestockProduct(product.id)}
                            />
                          )}
                        </HStack>
                      </HStack>
                      {idx < arr.length - 1 && <Divider />}
                    </VStack>
                  );
                })}
                <Divider />
                <HStack justify="between" align="center" gap={2}>
                  <Text type="supporting">
                    Est. restock outlay ({data.lowStock.length} SKUs)
                  </Text>
                  <Text weight="bold" color="accent" className="tabular-mono">
                    {formatINR(data.estimatedReorderCost)}
                  </Text>
                </HStack>
              </VStack>
            ) : (
              <EmptyState
                title="Stock levels look good"
                description="Products at or below their reorder level will be listed here."
              />
            )}
          </VStack>
        </Section>
      </div>
    </VStack>
  );
}

interface MetricProps {
  label: string;
  value: string | null;
  hint: string | null;
  onClick: () => void;
}

function Metric({ label, value, hint, onClick }: MetricProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cursor-pointer bg-[var(--color-background-surface)] px-4 py-3 text-left transition-colors hover:bg-[var(--color-background-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-outline-color)]"
    >
      <VStack gap={0.5}>
        <Text type="supporting" weight="semibold">
          {label}
        </Text>
        {value === null ? (
          <Skeleton height={28} />
        ) : (
          <Heading level={2} weight="bold" className="kpi-value">
            {value}
          </Heading>
        )}
        {hint === null ? (
          <Skeleton height={16} width="75%" />
        ) : (
          <Text type="supporting">{hint}</Text>
        )}
      </VStack>
    </button>
  );
}
