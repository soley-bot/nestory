"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { applyRetainedDepositCredit, previewRetainedDepositCredit, type RetainedDepositPreview } from "@/features/finance-operations/retained-deposit-actions";
import { formatDate } from "@/lib/dates/format";
import { useFinancialFormData } from "@/lib/finance/financial-write-provider";

export function RetainedDepositControl({ flagId, expectedAmount, onApplied }: { flagId: string; expectedAmount: number | null; onApplied: (message: string) => void }) {
  const router = useRouter();
  const createFinancialFormData = useFinancialFormData();
  const financialIntent = useRef<FormData | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<RetainedDepositPreview | null>(null);
  const [message, setMessage] = useState("");
  const [applied, setApplied] = useState(false);

  async function open() {
    if (busy.current || applied) return;
    busy.current = true; setPending(true); setMessage("");
    try {
      const result = await previewRetainedDepositCredit(flagId);
      if (result.status === "success" && expectedAmount !== null && Math.round(result.preview.amount * 100) === Math.round(expectedAmount * 100)) {
        financialIntent.current = createFinancialFormData();
        setPreview(result.preview);
      }
      else if (result.status === "success") setMessage("The deposit amount changed. Refresh before applying it.");
      else setMessage(result.message);
    } catch { setMessage("We could not verify this deposit. Refresh and try again."); }
    finally { busy.current = false; setPending(false); }
  }
  async function apply() {
    if (busy.current || !preview || !financialIntent.current || applied) return;
    busy.current = true; setPending(true); setMessage("");
    try {
      const result = await applyRetainedDepositCredit(flagId, preview.fingerprint, financialIntent.current);
      if (result.status === "success") {
        financialIntent.current = null;
        setApplied(true);
        setPreview(null);
        onApplied(result.message);
        router.refresh();
      } else {
        setMessage(result.message);
      }
    } catch { setMessage("We could not apply this deposit. Refresh and try again."); }
    finally { busy.current = false; setPending(false); }
  }
  return <div className="flex flex-col items-end gap-1">
    <Button disabled={pending || applied} size="sm" type="button" onClick={open}>{pending ? "Checking…" : applied ? "Applied" : "Apply to owner statement"}</Button>
    {message && !preview ? <p className="max-w-64 text-xs text-destructive" role="alert">{message}</p> : null}
    <Modal open={Boolean(preview)} onClose={() => { if (!pending) setPreview(null); }} size="compact"
      title="Does the owner get this full amount?"
      description="Confirm only if IPS received the deposit and it hasn’t already gone to the owner or paid rent.">
      {preview ? <><div className="space-y-4 p-4">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Unit</dt><dd className="font-medium">{preview.unit_label}</dd>
          <dt>Owner</dt><dd className="font-medium">{preview.owner_name}</dd>
          <dt>Date</dt><dd>{formatDate(preview.event_date)}</dd>
          <dt>Amount</dt><dd className="font-medium tabular-nums">{preview.currency} {preview.amount.toFixed(2)}</dd>
        </dl>
        <p className="text-sm text-muted-foreground">This clears this question and credits the owner once. No new payment is recorded.</p>
        <p className="text-sm font-medium">You can’t undo this or edit the original deposit afterward.</p>
        {message ? <p className="text-sm text-destructive" role="alert">{message}</p> : null}
      </div>
      <ModalFooter>
        <Button disabled={pending} onClick={() => setPreview(null)} type="button" variant="outline">Cancel</Button>
        <Button disabled={pending} onClick={apply} type="button">{pending ? "Applying…" : "Yes, apply"}</Button>
      </ModalFooter></> : null}
    </Modal>
  </div>;
}
