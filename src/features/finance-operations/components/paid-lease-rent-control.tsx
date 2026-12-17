"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { useFinancialFormData, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { confirmPaidLeaseRentAction, previewPaidLeaseRentAction } from "../actions";

type Review = NonNullable<Awaited<ReturnType<typeof previewPaidLeaseRentAction>>["data"]>;

export function PaidLeaseRentControl({ invoiceId, onSuccess }: { invoiceId: string; onSuccess: (message: string) => void }) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const makeIntent = useFinancialFormData();
  const session = useFinancialWriteContext();
  const available = !!session && !session.invalid && session.context.status === "open";

  function handleReview() {
    setError("");
    start(async () => {
      try {
        const result = await previewPaidLeaseRentAction(invoiceId);
        if (result.data) setReview(result.data);
        else setError(result.error);
      } catch {
        setError("Could not open the rent review. Try again.");
      }
    });
  }

  function handleConfirm() {
    if (!review) return;
    setError("");
    start(async () => {
      try {
        const result = await confirmPaidLeaseRentAction(invoiceId, review.token, makeIntent());
        if (result.data) onSuccess(`Rent confirmed for ${formatLeaseMonth(review.month, "long")}. Receipt ${review.receipt} is linked.`);
        else { setReview(undefined); setError(result.error); }
      } catch {
        setReview(undefined);
        setError("Refresh the invoice to check whether the correction was saved.");
      }
    });
  }

  return <section aria-label="Monthly rent correction" className="space-y-2">
    {review ? <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div aria-live="polite" className="space-y-1">
        <p className="flex flex-wrap justify-between gap-x-3 font-medium">
          <span>{formatLeaseMonth(review.month, "long")} rent</span>
          <span className="tabular-nums">{formatMoney(review.rent)}</span>
        </p>
        <p className="break-words text-muted-foreground">Received {formatDate(review.receivedDate)} · {review.receipt}</p>
        <p>Pilot counts this receipt once as rent. Do not enter another payment or deposit.</p>
      </div>
      {review.fee > 0 ? (
        <div className="space-y-1 border-l-2 border-warning pl-3">
          <p>Management fee · <strong>{formatMoney(review.fee)} due from the owner</strong> on {formatDate(review.month)}. No cash is deducted.</p>
          <p>Check this unit and month first. If someone already entered this fee manually, cancel to avoid charging twice.</p>
        </div>
      ) : <p>No management fee will be added.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!available || pending} onClick={handleConfirm}>{pending ? "Confirming…" : "Confirm monthly rent"}</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => setReview(undefined)}>Cancel</Button>
      </div>
    </div> : <Button type="button" variant="outline" disabled={pending || !available} onClick={handleReview}>{pending ? "Checking…" : "Review as monthly rent"}</Button>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </section>;
}
