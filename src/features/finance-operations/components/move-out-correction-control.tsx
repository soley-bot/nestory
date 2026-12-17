"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { formatDate } from "@/lib/dates/format";
import { useFinancialFormData } from "@/lib/finance/financial-write-provider";
import { correctPreopeningMoveOut } from "../move-out-correction-actions";

export function MoveOutCorrectionControl({ flagId, expectedDate, unitLabel, onApplied }: { flagId: string; expectedDate: string; unitLabel: string; onApplied: (message: string) => void }) {
  const router = useRouter(), createFormData = useFinancialFormData();
  const intent = useRef<FormData | null>(null), busy = useRef(false);
  const [open, setOpen] = useState(false), [pending, setPending] = useState(false), [applied, setApplied] = useState(false);
  const [newDate, setDate] = useState(""), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false), [message, setMessage] = useState("");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(newDate) && newDate < expectedDate && reason.trim().length >= 8 && confirmed;
  function begin() { if (busy.current || applied) return; intent.current = createFormData(); setMessage(""); setConfirmed(false); setOpen(true); }
  async function apply() {
    if (busy.current || applied || !valid || !intent.current) return;
    busy.current = true; setPending(true); setMessage("");
    try {
      const result = await correctPreopeningMoveOut({ flagId, expectedDate, newDate, reason }, intent.current);
      if (result.status === "success") { intent.current = null; setApplied(true); setOpen(false); onApplied(result.message); router.refresh(); }
      else setMessage(result.message);
    } catch { setMessage("We could not confirm the correction. Refresh and check the lease before trying again."); }
    finally { busy.current = false; setPending(false); }
  }
  return <div className="flex justify-end">
    <Button disabled={pending || applied} onClick={begin} size="sm" type="button">{applied ? "Move-out corrected" : "Correct move-out"}</Button>
    <Modal open={open} onClose={() => { if (!pending) setOpen(false); }} title="Correct move-out" size="compact" description="For a previous tenant who left before the books opened. This changes the lease end and move-out together.">
      <div className="space-y-4 p-4 text-sm">
        <dl className="grid grid-cols-2 gap-2"><dt>Unit</dt><dd className="font-medium">{unitLabel}</dd><dt>Recorded move-out</dt><dd>{formatDate(expectedDate)}</dd></dl>
        <label className="grid gap-1">Correct move-out date<input aria-label="Correct move-out date" type="date" required value={newDate} disabled={pending} onChange={e => { setDate(e.target.value); setConfirmed(false); }} className="rounded-md border border-input bg-background px-3 py-2" /></label>
        <label className="grid gap-1">Reason for correction<textarea aria-label="Reason for correction" maxLength={500} required value={reason} disabled={pending} onChange={e => { setReason(e.target.value); setConfirmed(false); }} rows={2} className="rounded-md border border-input bg-background px-3 py-2" /></label>
        <p>The original dates stay in history. Bills, payments and the next tenant’s lease stay unchanged. This also clears the question.</p>
        <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={pending} onChange={e => setConfirmed(e.target.checked)} />I checked this previous tenant and the corrected date.</label>
        {message ? <p role="alert" className="text-destructive">{message}</p> : null}
      </div>
      <ModalFooter><Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button><Button type="button" disabled={pending || !valid} onClick={apply}>{pending ? "Saving…" : "Save correction"}</Button></ModalFooter>
    </Modal>
  </div>;
}
