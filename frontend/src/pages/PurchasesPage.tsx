import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, Plus, Printer } from "@phosphor-icons/react";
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
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Section } from "@astryxdesign/core/Section";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { pixel, proportional, Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { VStack } from "@astryxdesign/core/VStack";

import { api } from "@/api/client";
import type { Purchase, Supplier } from "@/api/types";
import { getMalayalamProductLabel } from "@/data/keralaLocale";
import { formatINR } from "@/lib/format";

interface PurchasesPageProps {
  onNewPurchase: () => void;
}

/**
 * Mode B detail-page Wholesale Purchase History:
 * Left hairline PO ledger (or phone List <768px) beside an authentic two-column wholesale
 * receipt sheet with State 32 Supplier GSTIN metadata, bilingual items, and tax totals.
 */
export function PurchasesPage({ onNewPurchase }: PurchasesPageProps) {
  const showToast = useToast();
  const isPhone = useMediaQuery("(max-width: 767px)");
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierFilter, setSupplierFilter] = useState<string>("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(null);

  const openDetail = useCallback(
    async (id: number) => {
      try {
        const res = await api.getPurchase(id);
        setSelectedPurchase(res.item);
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : "Failed to load purchase details",
          type: "error",
        });
      }
    },
    [showToast],
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [supRes, purRes] = await Promise.all([
        api.listSuppliers(),
        api.listPurchases({ supplier_id: supplierFilter || undefined }),
      ]);
      setSuppliers(supRes.items);
      setPurchases(purRes.items);
      if (purRes.items[0]) {
        void openDetail(purRes.items[0].id);
      } else {
        setSelectedPurchase(null);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load purchase history");
    } finally {
      setIsLoading(false);
    }
  }, [supplierFilter, openDetail]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const supplierOptions = useMemo(
    () => [
      { value: "", label: "All Suppliers" },
      ...suppliers.map((s) => ({ value: String(s.id), label: s.name })),
    ],
    [suppliers],
  );

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedPurchase?.supplier_id) ?? null,
    [suppliers, selectedPurchase],
  );

  const totalOrderSpend = useMemo(
    () => purchases.reduce((sum, p) => sum + p.total_amount, 0),
    [purchases],
  );

  const columns: TableColumn<Purchase>[] = [
    {
      key: "purchase_no",
      header: "Purchase No",
      width: pixel(172),
      renderCell: (row) => (
        <VStack gap={0.5}>
          <Text weight="semibold" className="code-mono whitespace-nowrap">
            {row.purchase_no}
          </Text>
          {row.supplier_invoice_no && (
            <Text type="supporting" className="code-mono whitespace-nowrap">
              Inv: {row.supplier_invoice_no}
            </Text>
          )}
        </VStack>
      ),
    },
    {
      key: "supplier_name",
      header: "Supplier",
      width: proportional(1, { minWidth: 120 }),
      renderCell: (row) => <Text>{row.supplier_name}</Text>,
    },
    {
      key: "purchase_date",
      header: "Date",
      width: pixel(104),
      renderCell: (row) => <Text className="tabular-mono whitespace-nowrap">{row.purchase_date}</Text>,
    },
    {
      key: "payment_status",
      header: "Payment",
      width: pixel(96),
      renderCell: (row) => (
        <HStack gap={1.5} align="center">
          <StatusDot
            variant={row.payment_status === "PAID" ? "success" : "warning"}
            label={row.payment_status}
          />
          <Text type="supporting" weight="semibold" className="whitespace-nowrap">
            {row.payment_status}
          </Text>
        </HStack>
      ),
    },
    {
      key: "total_amount",
      header: "Total",
      width: pixel(102),
      align: "end",
      renderCell: (row) => (
        <Text weight="semibold" className="tabular-mono whitespace-nowrap">
          {formatINR(row.total_amount)}
        </Text>
      ),
    },
    {
      key: "actions",
      header: "Inspect",
      width: pixel(78),
      align: "end",
      renderCell: (row) => (
        <Button
          size="sm"
          variant={selectedPurchase?.id === row.id ? "secondary" : "ghost"}
          icon={<Icon icon={Eye} size="sm" />}
          label="View"
          isIconOnly
          onClick={() => openDetail(row.id)}
        />
      ),
    },
  ];

  const emptyPurchaseState = (
    <EmptyState
      title="No purchase orders recorded"
      description="Record supplier stock deliveries to automatically increment product stock."
      actions={<Button variant="primary" label="Record Purchase" onClick={onNewPurchase} />}
    />
  );

  return (
    <VStack gap={4}>
      <Section variant="transparent" padding={0} paddingBlockEnd={3} dividers={["bottom"]} data-no-print="true">
        <HStack justify="between" align="end" wrap="wrap" gap={3}>
          <VStack gap={1}>
            <Heading level={1} weight="bold">
              Purchase Orders &amp; Receipts
            </Heading>
            <MetadataList columns="multi" orientation="horizontal">
              <MetadataListItem label="Orders Listed">
                <Text weight="semibold" className="tabular-mono">
                  {purchases.length}
                </Text>
              </MetadataListItem>
              <MetadataListItem label="Cumulative Spend">
                <Text weight="semibold" className="tabular-mono">
                  {formatINR(totalOrderSpend)}
                </Text>
              </MetadataListItem>
            </MetadataList>
          </VStack>

          <HStack gap={3} align="end" wrap="wrap">
            <Selector
              label="Filter by Supplier"
              options={supplierOptions}
              value={supplierFilter}
              onChange={(val) => setSupplierFilter(val ?? "")}
            />
            <Button
              variant="primary"
              icon={<Icon icon={Plus} size="sm" />}
              label="Record Purchase"
              onClick={onNewPurchase}
            />
          </HStack>
        </HStack>
      </Section>

      {loadError && (
        <Banner
          status="error"
          title="Could not load purchase history"
          description={loadError}
          endContent={<Button size="sm" variant="secondary" label="Retry" onClick={loadData} />}
        />
      )}

      {isLoading ? (
        <VStack gap={2}>
          <Skeleton height={48} />
          <Skeleton height={48} />
        </VStack>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_400px]">
          {isPhone ? (
            <VStack className="ledger-sheet" data-no-print="true">
              {purchases.length === 0 ? (
                emptyPurchaseState
              ) : (
                <List hasDividers density="balanced">
                  {purchases.map((row) => (
                    <ListItem
                      key={row.id}
                      itemKey={row.id}
                      isSelected={selectedPurchase?.id === row.id}
                      onClick={() => openDetail(row.id)}
                      label={row.purchase_no}
                      description={`${row.supplier_name} · ${row.purchase_date} · ${row.payment_status}`}
                      endContent={
                        <Text weight="bold" className="tabular-mono">
                          {formatINR(row.total_amount)}
                        </Text>
                      }
                    />
                  ))}
                </List>
              )}
            </VStack>
          ) : (
            <VStack className="ledger-sheet pos-table-scroll" data-no-print="true">
              <Table
                data={purchases}
                columns={columns}
                idKey="id"
                hasHover
                density="balanced"
                emptyState={emptyPurchaseState}
              />
            </VStack>
          )}

          <Section padding={5} className="ledger-sheet xl:sticky xl:top-5" data-print-invoice="true">
            {selectedPurchase ? (
              <VStack gap={4}>
                <HStack justify="between" align="center">
                  <VStack gap={0.5}>
                    <Text type="supporting">WHOLESALE PURCHASE RECEIPT</Text>
                    <Heading level={2} className="code-mono">
                      {selectedPurchase.purchase_no}
                    </Heading>
                  </VStack>
                  <HStack gap={2} align="center">
                    <Badge
                      variant={selectedPurchase.payment_status === "PAID" ? "success" : "warning"}
                      label={selectedPurchase.payment_status}
                    />
                    <span data-no-print="true">
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Icon icon={Printer} size="sm" />}
                        label="Print Receipt"
                        isIconOnly
                        onClick={() => {
                          document.body.classList.add("print-invoice");
                          window.print();
                          setTimeout(() => document.body.classList.remove("print-invoice"), 500);
                        }}
                      />
                    </span>
                  </HStack>
                </HStack>

                <Divider />

                <MetadataList columns={2}>
                  <MetadataListItem label="Supplier">
                    <Text weight="semibold">{selectedPurchase.supplier_name}</Text>
                  </MetadataListItem>
                  <MetadataListItem label="Order Date">
                    <Text className="tabular-mono">{selectedPurchase.purchase_date}</Text>
                  </MetadataListItem>
                  <MetadataListItem label="Supplier GSTIN">
                    <Text className="code-mono">{selectedSupplier?.gstin ?? "32-UNREGISTERED"}</Text>
                  </MetadataListItem>
                  <MetadataListItem label="Vendor Invoice">
                    <Text className="code-mono">{selectedPurchase.supplier_invoice_no ?? "-"}</Text>
                  </MetadataListItem>
                </MetadataList>

                <Divider />

                <VStack gap={2}>
                  {(selectedPurchase.items ?? []).map((item, idx, arr) => {
                    const ml = getMalayalamProductLabel(item.sku, item.product_name);
                    return (
                      <VStack key={item.id} gap={2}>
                        <HStack justify="between" align="start" gap={3}>
                          <VStack gap={0.5}>
                            <Text weight="semibold">{item.product_name}</Text>
                            {ml && (
                              <Text type="supporting" className="malayalam-label">
                                {ml}
                              </Text>
                            )}
                            <Text type="supporting" className="tabular-mono">
                              {item.quantity} {item.unit} × {formatINR(item.unit_cost)} · {item.gst_rate}% GST
                            </Text>
                          </VStack>
                          <Text weight="semibold" className="tabular-mono whitespace-nowrap">
                            {formatINR(item.line_total)}
                          </Text>
                        </HStack>
                        {idx < arr.length - 1 && <Divider />}
                      </VStack>
                    );
                  })}
                </VStack>

                <Divider />

                <VStack gap={1.5}>
                  <HStack justify="between">
                    <Text type="supporting">Subtotal</Text>
                    <Text className="tabular-mono">{formatINR(selectedPurchase.subtotal)}</Text>
                  </HStack>
                  <HStack justify="between">
                    <Text type="supporting">GST Tax</Text>
                    <Text className="tabular-mono">{formatINR(selectedPurchase.tax_amount)}</Text>
                  </HStack>
                  <HStack justify="between">
                    <Text weight="bold">Grand Total</Text>
                    <Text weight="bold" color="accent" className="tabular-mono">
                      {formatINR(selectedPurchase.total_amount)}
                    </Text>
                  </HStack>
                </VStack>

                {selectedPurchase.notes && (
                  <>
                    <Divider />
                    <Text type="supporting">Note: {selectedPurchase.notes}</Text>
                  </>
                )}
              </VStack>
            ) : (
              <EmptyState
                title="Select a purchase order"
                description="Click View on any purchase row to inspect supplier GSTIN metadata, line items, and tax totals."
                isCompact
              />
            )}
          </Section>
        </div>
      )}
    </VStack>
  );
}
