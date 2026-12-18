"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { applyRetainedDepositCredit, previewRetainedDepositCredit, type RetainedDepositPreview } from "@/features/finance-operations/retained-deposit-actions";
import { formatDate } from "@/lib/dates/format";
import { useFinancialFormData } from "@/lib/finance/financial-write-provider";
import { reportActionFailure, reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";

export function RetainedDepositControl({ flagId, expectedAmount, onApplied }: { flagId: string; expectedAmount: number | null; onApplied: (message: string) => void }) {
  const router = useRouter();
  const createFinancialFormData = useFinancialFormData();
  const financialIntent = useRef<FormData | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<RetainedDepositPreview | null>(null);
  const [message, setMessage] = useState("");
  const [applied, setApplied] = useState(false);
  const [verifiedSplit, setVerifiedSplit] = useState(false);

  async function open() {
    if (busy.current || applied) return;
    busy.current = true; setPending(true); setMessage("");
    try {
      const result = await previewRetainedDepositCredit(flagId);
      if (result.status === "success" && expectedAmount !== null && Math.round(result.preview.amount * 100) === Math.round(expectedAmount * 100)) {
        setVerifiedSplit(false);
        financialIntent.current = createFinancialFormData();
        setPreview(result.preview);
      }
      else {
        const issue = result.status === "success" ? "The deposit amount changed. Refresh before applying it." : result.message;
        reportActionFailure("deposit_credit", issue, "preview");
        setMessage(issue);
      }
    } catch {
      reportBlockedAttempt({ operation: "deposit_credit", reason: "unavailable", stage: "preview" });
      setMessage("We could not verify this deposit. Refresh and try again.");
    }
    finally { busy.current = false; setPending(false); }
  }
  async function apply() {
    if (busy.current || !preview || !financialIntent.current || applied || (preview.rent_split && !verifiedSplit)) return;
    busy.current = true; setPending(true); setMessage("");
    try {
      const result = await applyRetainedDepositCredit(flagId, preview.rent_split?.fingerprint ?? preview.fingerprint, financialIntent.current);
      if (result.status === "success") {
        financialIntent.current = null;
        setApplied(true);
        setPreview(null);
        onApplied(preview.rent_split ? "Rent and fee applied. Check the owner statement draft." : result.message);
        router.refresh();
      } else {
        reportActionFailure("deposit_credit", result.message);
        setMessage(result.message);
      }
    } catch {
      reportBlockedAttempt({ operation: "deposit_credit", reason: "save_unconfirmed", stage: "save" });
      setMessage("We could not apply this deposit. Refresh and try again.");
    }
    finally { busy.current = false; setPending(false); }
  }
  return <div className="flex flex-col items-end gap-1">
    <Button disabled={pending || applied} size="sm" type="button" onClick={open}>{pending ? "Checking…" : applied ? "Applied" : "Apply to owner statement"}</Button>
    {message && !preview ? <p className="max-w-64 text-xs text-destructive" role="alert">{message}</p> : null}
    <Modal open={Boolean(preview)} onClose={() => { if (!pending) setPreview(null); }} size="compact"
      title={preview?.rent_split ? "Apply deposit to rent and fee?" : "Does the owner get this full amount?"}
      description={preview?.rent_split ? "Check these amounts before applying the correction." : "Confirm only if IPS received the deposit and it hasn’t already gone to the owner or paid rent."}>
      {preview ? <><div className="space-y-4 p-4">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Unit</dt><dd className="font-medium">{preview.unit_label}</dd>
          <dt>Owner</dt><dd className="font-medium">{preview.owner_name}</dd>
          <dt>Date</dt><dd>{formatDate(preview.event_date)}</dd>
          {!preview.rent_split ? <><dt>Amount</dt><dd className="font-medium tabular-nums">{preview.currency} {preview.amount.toFixed(2)}</dd></> : null}
          {preview.rent_split ? <><dt>Rent month</dt><dd>{formatDate(preview.rent_split.rental_month)}</dd></> : null}
        </dl>
        {preview.rent_split ? <>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt>Existing deposit for rent</dt><dd className="text-right">USD {preview.amount.toFixed(2)}</dd>
            <dt>Separate key deposit to owner</dt><dd className="text-right">USD {preview.rent_split.key_income.toFixed(2)}</dd>
            <dt>IPS management fee</dt><dd className="text-right">− USD {preview.rent_split.management_fee.toFixed(2)}</dd>
            <dt className="font-semibold">Owner balance before other costs</dt><dd className="text-right font-semibold">USD {preview.rent_split.owner_net.toFixed(2)}</dd>
          </dl>
          <label className="flex items-start gap-2 text-sm">
            <input checked={verifiedSplit} onChange={(event) => setVerifiedSplit(event.target.checked)} type="checkbox" />
            <span>I confirm IPS held the deposit and the separate key payment has not been entered elsewhere.</span>
          </label>
          <p className="text-sm text-muted-foreground">The deposit pays rent once. You can correct the fee while the month is open. The key credit can’t be undone here.</p>
        </> : <>
          <p className="text-sm text-muted-foreground">This clears this question and credits the owner once. No new payment is recorded.</p>
          <p className="text-sm font-medium">You can’t undo this or edit the original deposit afterward.</p>
        </>}
        {message ? <p className="text-sm text-destructive" role="alert">{message}</p> : null}
      </div>
      <ModalFooter>
        <Button disabled={pending} onClick={() => setPreview(null)} type="button" variant="outline">Cancel</Button>
        <Button disabled={pending || Boolean(preview.rent_split && !verifiedSplit)} onClick={apply} type="button">{pending ? "Applying…" : preview.rent_split ? "Apply rent and fee" : "Yes, apply"}</Button>
      </ModalFooter></> : null}
    </Modal>
  </div>;
}
