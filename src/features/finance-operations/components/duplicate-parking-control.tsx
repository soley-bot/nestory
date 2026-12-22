"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FinancialForm } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { removeDuplicateParkingAction } from "../duplicate-parking-actions";
import type { FinanceOperationsActionState, TenantInvoiceSummary } from "../finance-operations.types";

export function DuplicateParkingControl({ invoice, onSuccess }: {
  invoice: TenantInvoiceSummary;
  onSuccess: (message: string) => void;
}) {
  const parking = invoice.lines.filter(line => line.label === "Parking" && line.lineType === "other" && line.amount === 25);
  const target = parking.find(line => line.balanceDue === 25);
  const reversed = invoice.settlements.find(payment => payment.isReversed && payment.amount === 25 &&
    payment.route === "through_ips" && payment.reversalReason === "Entered twice");
  if (!target || !reversed || invoice.lines.length !== 3 || parking.length !== 2 ||
      !parking.some(line => line.balanceDue === 0) ||
      !invoice.lines.some(line => line.lineType === "rent" && line.balanceDue === 0) ||
      invoice.paymentStatus !== "partly_paid" || invoice.collectionRoute !== "through_ips" ||
      invoice.balanceDue !== 25 || invoice.collectedByOwner !== 0 ||
      invoice.pdf.publicationStatus !== "not_published" ||
      Math.round((invoice.totalAmount - invoice.paidThroughIps) * 100) !== 2500) return null;

  return <ReviewCharge key={target.id} invoice={invoice} lineId={target.id} onSuccess={onSuccess} />;
}

function ReviewCharge({ invoice, lineId, onSuccess }: {
  invoice: TenantInvoiceSummary;
  lineId: string;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [key, setKey] = useState<string | null>(null);
  const [state, action, pending] = useActionState(removeDuplicateParkingAction, {} as FinanceOperationsActionState);
  const handled = useRef(false);
  useBlockedAction("transaction_remove", state);

  useEffect(() => {
    if (state.status !== "success" || handled.current) return;
    handled.current = true;
    onSuccess(state.message ?? "Parking corrected.");
    router.refresh();
  }, [state, onSuccess, router]);

  if (state.status === "success") return null;
  if (!key) {
    return <Button type="button" variant="outline" onClick={() => setKey(crypto.randomUUID())}>
      Review duplicate parking
    </Button>;
  }
  return (
    <FinancialForm action={action} className="w-full space-y-3 rounded-lg border p-3 text-sm">
      <input type="hidden" name="invoiceId" value={invoice.id} />
      <input type="hidden" name="lineId" value={lineId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <p className="font-medium">Remove the second $25 parking charge for {invoice.unitLabel}?</p>
      <p>The duplicate payment was already reversed. This brings the bill from {formatMoney(invoice.totalAmount)} to{" "}
        {formatMoney(invoice.paidThroughIps)}, with $0 due. The rent and one paid parking charge stay on the bill.</p>
      {state.status === "error" ? <p role="alert" className="text-destructive">{state.message}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => setKey(null)}>Cancel</Button>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Remove duplicate charge"}</Button>
      </div>
    </FinancialForm>
  );
}
