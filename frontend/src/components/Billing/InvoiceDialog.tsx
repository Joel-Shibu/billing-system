import { useEffect, useState } from "react";
import { ArrowCounterClockwise, Printer } from "@phosphor-icons/react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { VStack } from "@astryxdesign/core/VStack";

import { api, ApiError } from "@/api/client";
import type { Sale, StoreProfile } from "@/api/types";
import { formatINR } from "@/lib/format";

interface InvoiceDialogProps {
  sale: Sale | null;
  store?: StoreProfile | null;
  canReturn?: boolean;
  onReturned?: (updatedSale: Sale) => void;
  onClose: () => void;
}

function formatInvoiceDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

/** Printable retail tax invoice modal shown after successful checkout. */
export function InvoiceDialog({
  sale,
  store,
  canReturn = false,
  onReturned,
  onClose,
}: InvoiceDialogProps) {
  const showToast = useToast();
  const [returnError, setReturnError] = useState<string | null>(null);
  const [isReturning, setIsReturning] = useState(false);

  useEffect(() => {
    setReturnError(null);
    if (!sale) return;
    document.body.classList.add("print-invoice");
    return () => document.body.classList.remove("print-invoice");
  }, [sale]);

  const handleReturn = async () => {
    if (!sale) return;
    setIsReturning(true);
    setReturnError(null);
    try {
      const res = await api.returnSale(sale.id, "Customer return");
      showToast({ body: `Returned ${sale.invoice_no} and restored stock`, type: "info" });
      onReturned?.(res.item);
    } catch (err) {
      setReturnError(err instanceof ApiError ? err.message : "Could not return invoice.");
    } finally {
      setIsReturning(false);
    }
  };

  const isReturned = sale?.status === "RETURNED" || sale?.status === "VOIDED";

  return (
    <Dialog
      isOpen={Boolean(sale)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      width={560}
      padding={6}
      aria-label="Sales Invoice"
    >
      {sale && (
        <VStack gap={4} data-print-invoice="true">
          <DialogHeader
            title={`Invoice ${sale.invoice_no}`}
            subtitle={`${store?.name ?? "Kairali Fresh"} · ${store?.gstin ? `GSTIN ${store.gstin}` : "Kochi"} · State GST ${store?.state_code ?? "32"}`}
            onOpenChange={(open) => {
              if (!open) onClose();
            }}
            hasDivider
          />

          {isReturned && (
            <Banner status="warning" title={`Invoice ${sale.status} — stock restored`} />
          )}
          {returnError && <Banner status="error" title={returnError} />}

          <MetadataList columns="multi" orientation="horizontal">
            <MetadataListItem label="Date">
              <Text className="tabular-mono">{formatInvoiceDate(sale.created_at)}</Text>
            </MetadataListItem>
            <MetadataListItem label="Payment Mode">
              <HStack gap={2} align="center">
                <Text weight="semibold">{sale.payment_mode}</Text>
                {isReturned && <Badge variant="warning" label={sale.status ?? "RETURNED"} />}
              </HStack>
            </MetadataListItem>
            {sale.customer_name && (
              <MetadataListItem label="Customer">
                <Text weight="semibold">
                  {sale.customer_name} ({sale.customer_phone})
                </Text>
              </MetadataListItem>
            )}
          </MetadataList>

          <Divider />

          <VStack gap={2}>
            {sale.items.map((item, idx) => (
              <VStack key={item.id} gap={2}>
                <HStack justify="between" align="center" gap={3}>
                  <VStack gap={0.5}>
                    <Text weight="semibold">{item.product_name}</Text>
                    <Text type="supporting" className="tabular-mono">
                      {item.quantity} {item.unit} × {formatINR(item.unit_price)} (GST {item.gst_rate}%)
                    </Text>
                  </VStack>
                  <Text weight="semibold" className="tabular-mono whitespace-nowrap">
                    {formatINR(item.line_total)}
                  </Text>
                </HStack>
                {idx < sale.items.length - 1 && <Divider />}
              </VStack>
            ))}
          </VStack>
          <Divider />

          <VStack gap={1.5}>
            <HStack justify="between">
              <Text type="supporting">Subtotal</Text>
              <Text className="tabular-mono">{formatINR(sale.subtotal)}</Text>
            </HStack>
            <HStack justify="between">
              <Text type="supporting">GST Tax</Text>
              <Text className="tabular-mono">{formatINR(sale.tax_amount)}</Text>
            </HStack>
            <Divider />
            <HStack justify="between" align="center">
              <Heading level={3} weight="bold">
                Total
              </Heading>
              <Heading level={3} weight="bold" className="tabular-mono">
                {formatINR(sale.total_amount)}
              </Heading>
            </HStack>
            {sale.credit_amount > 0 && (
              <HStack justify="between">
                <Text type="supporting">Added to Customer Credit</Text>
                <Text weight="semibold" className="tabular-mono">
                  {formatINR(sale.credit_amount)}
                </Text>
              </HStack>
            )}
          </VStack>

          {store?.receipt_footer && (
            <Text type="supporting" className="text-center">
              {store.receipt_footer}
            </Text>
          )}

          <HStack justify="end" gap={2} wrap="wrap" data-no-print="true">
            {canReturn && !isReturned && (
              <Button
                variant="secondary"
                icon={<Icon icon={ArrowCounterClockwise} size="sm" />}
                label={isReturning ? "Returning..." : "Return / Void"}
                isLoading={isReturning}
                onClick={() => void handleReturn()}
              />
            )}
            <Button
              variant="secondary"
              icon={<Icon icon={Printer} size="sm" />}
              label="Print Invoice"
              onClick={() => window.print()}
            />
            <Button variant="primary" label="New Bill" onClick={onClose} />
          </HStack>
        </VStack>
      )}
    </Dialog>
  );
}
