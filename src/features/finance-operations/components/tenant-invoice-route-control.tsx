"use client";

import { ReasonButton } from "@/components/ui/reason-button";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { FinancialForm } from "@/lib/finance/financial-write-provider";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { FinanceOperationsActionState, TenantInvoiceSummary } from "@/features/finance-operations/finance-operations.types";
import { formatMoney } from "@/lib/money/format";
import { otherRentBillRoute, rentBillRouteLabel } from "../rent-bill-route";
import { correctRentBillRouteAction } from "../rent-bill-route-actions";

export function TenantInvoiceRouteControl({
  canCorrectFinance,
  collectorLabel,
  invoice,
  onSuccess,
}: {
  canCorrectFinance: boolean;
  collectorLabel: string;
  invoice: TenantInvoiceSummary;
  onSuccess: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  // Only a bill with nothing collected can change. The database checks again.
  const canChange =
    canCorrectFinance &&
    invoice.paymentStatus === "unpaid" &&
    Boolean(invoice.leaseId) &&
    invoice.paidThroughIps === 0 &&
    invoice.collectedByOwner === 0 &&
    !invoice.settlements.some((settlement) => !settlement.isReversed);

  if (!canChange) return null;

  return (
    <>
      <Button onClick={() => setOpen(true)} variant="outline">
        Change who collects
      </Button>
      <Dialog open={open} onOpenChange={(value) => { if (!pending) setOpen(value); }}>
        <DialogContent
          onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }}
          onInteractOutside={(event) => { if (pending) event.preventDefault(); }}
        >
          <DialogTitle>Change who collects this rent</DialogTitle>
          <DialogDescription>
            This changes only this bill. The lease keeps its own setting for future months.
          </DialogDescription>
          {open ? (
            <RouteForm
              collectorLabel={collectorLabel}
              invoice={invoice}
              key={invoice.id}
              onClose={() => setOpen(false)}
              onPendingChange={setPending}
              onSuccess={onSuccess}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RouteForm({
  collectorLabel,
  invoice,
  onClose,
  onPendingChange,
  onSuccess,
}: {
  collectorLabel: string;
  invoice: TenantInvoiceSummary;
  onClose: () => void;
  onPendingChange: (pending: boolean) => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [key] = useState(() => `rent-bill-route-${crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(correctRentBillRouteAction, {} as FinanceOperationsActionState);
  useBlockedAction("payment_route", state);
  const handledStateRef = useRef<FinanceOperationsActionState | null>(null);
  const newRoute = otherRentBillRoute(invoice.collectionRoute);
  useEffect(() => { onPendingChange(pending); return () => onPendingChange(false); }, [pending, onPendingChange]);
  useEffect(() => {
    if (state.status !== "success" || handledStateRef.current === state) return;
    handledStateRef.current = state;
    onSuccess(state.message ?? "Saved.");
    onClose();
    router.refresh();
  }, [onClose, onSuccess, router, state]);
  const fields = {
    invoiceId: invoice.id,
    propertyId: invoice.propertyId,
    expectedRoute: invoice.collectionRoute,
    newRoute,
    idempotencyKey: key,
  };
  return (
    <FinancialForm action={action} className="space-y-4">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt>Bill</dt><dd>{invoice.invoiceNumber}</dd>
        <dt>Unit</dt><dd>{invoice.unitLabel}</dd>
        <dt>Amount</dt><dd className="tabular-nums">{formatMoney(invoice.totalAmount)}</dd>
        <dt>Now</dt><dd>{rentBillRouteLabel(invoice.collectionRoute, collectorLabel)}</dd>
        <dt>Change to</dt><dd className="font-medium">{rentBillRouteLabel(newRoute, collectorLabel)}</dd>
      </dl>
      <label className="grid gap-1 text-sm">
        Why are you changing it?
        <Input name="reason" value={reason} onChange={(event) => setReason(event.target.value)} required minLength={8} maxLength={500} disabled={pending} />
      </label>
      {state.status === "error" ? <p role="alert" className="text-sm text-destructive">{state.message}</p> : null}
      <div className="flex justify-end gap-2 border-t pt-3">
        <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
        <ReasonButton type="submit" disabled={pending} reason={!pending && reason.trim().length < 8 && "Write why, at least 8 letters."}>{pending ? "Saving..." : "Save change"}</ReasonButton>
      </div>
    </FinancialForm>
  );
}
