"use client";

import { ReasonButton } from "@/components/ui/reason-button";
import { FinancialForm, useFinancialFormData } from "@/lib/finance/financial-write-provider";
import { reportActionFailure, reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useOverlayCloseRequest, useOverlayDraftGuard } from "@/components/ui/overlay-dismissal-context";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SelectControl } from "@/components/ui/select-control";
import {
  correctFeePaymentDateAction,
  listFeePaymentDateCandidatesAction,
  previewFeePaymentDateCorrectionAction,
  type FeePaymentDateCandidate,
  type FeePaymentDatePreview,
} from "@/features/leases/fee-payment-date-actions";

function blockerMessage(blocker: string) {
  if (/privileged_email_step_up_required|privileged email verification required/i.test(blocker)) return "Verify this signed-in session by email, then retry the correction.";
  if (/closed|financial_month_locked|locked.*period|period.*locked/i.test(blocker)) return "A financial month affected by this correction is closed. Reopen the period before continuing.";
  if (/payout|underfund_owner_cash|insufficient|negative/i.test(blocker)) return "The corrected date would leave insufficient owner cash on an affected date. Review the cash balance and later payouts.";
  if (/in_future|future_date/i.test(blocker)) return "The original and corrected payment dates must be on or before today's business date.";
  if (/owner_mismatch/i.test(blocker)) return "The settlement owner is not an owner on the corrected date. Check the ownership dates.";
  if (/stale|sources_changed/i.test(blocker)) return "The settlement changed. Preview the correction again.";
  if (/same.*date|date.*unchanged/i.test(blocker)) return "Choose a different payment date.";
  if (/source|conflict|reversed|eligible|already.*correct|not_correctable|not_found/i.test(blocker)) return "The original settlement is no longer eligible. Reload the lease before continuing.";
  return "This settlement could not be verified for correction. Reload the lease and preview again.";
}

export function FeePaymentDateModal(props: Parameters<typeof FeePaymentDateContent>[0]) {
  return <Modal open title="Correct fee payment date" onClose={props.onClose}><FeePaymentDateContent {...props} /></Modal>;
}

function FeePaymentDateContent({ leaseId, onClose, onSuccess }: {
  leaseId: string; onClose: () => void; onSuccess: (message: string) => void;
}) {
  const createFinancialFormData = useFinancialFormData();
  const router = useRouter();
  const [candidates, setCandidates] = useState<FeePaymentDateCandidate[] | null>(null);
  const [allocationId, setAllocationId] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<FeePaymentDatePreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const requestClose = useOverlayCloseRequest(onClose);
  useOverlayDraftGuard(useMemo(() => ({ status: pending ? "saving" as const : dirty && message ? "error" as const : dirty ? "dirty" as const : "clean" as const, onDiscard: onClose }), [pending, dirty, message, onClose]));
  const [reload, setReload] = useState(0);
  const revision = useRef(0);
  const idempotencyKey = useRef<string | null>(null);
  const selected = candidates?.find((candidate) => candidate.allocationId === allocationId);

  useEffect(() => {
    let active = true;
    listFeePaymentDateCandidatesAction(leaseId, createFinancialFormData()).then((result) => {
      if (!active) return;
      if (!result.candidates) reportActionFailure("fee_date", result.message, "open");
      setCandidates(result.candidates ?? null);
      setMessage(result.message ?? null);
      const first = result.candidates?.[0];
      setAllocationId(first?.allocationId ?? "");
      setPaymentDate(first?.paymentDate ?? "");
    }).catch(() => {
      if (active) {
        reportBlockedAttempt({ operation: "fee_date", reason: "unavailable", stage: "open" });
        setMessage("Fee payments could not be loaded. Try again.");
      }
    });
    return () => { active = false; };
  }, [leaseId, reload, createFinancialFormData]);

  function invalidatePreview() {
    setDirty(true);
    revision.current += 1;
    setPreview(null);
    setMessage(null);
    idempotencyKey.current = null;
  }

  async function loadPreview() {
    const requestedRevision = revision.current;
    setPending(true);
    setPreview(null);
    setMessage(null);
    try {
      const result = await previewFeePaymentDateCorrectionAction({ allocationId, paymentDate }, createFinancialFormData());
      if (requestedRevision !== revision.current) return;
      if (!result.preview?.canApply) {
        const first = result.preview?.blockers[0];
        reportActionFailure("fee_date", first ? blockerMessage(first) : result.message, "preview");
      }
      setPreview(result.preview ?? null);
      setMessage(result.message ?? null);
    } catch {
      if (requestedRevision === revision.current) reportBlockedAttempt({ operation: "fee_date", reason: "unavailable", stage: "preview" });
      setMessage("The preview could not be loaded. Your changes are still here; try again.");
    } finally {
      setPending(false);
    }
  }

  async function applyCorrection() {
    if (!preview?.canApply || preview.allocationId !== allocationId || preview.newDate !== paymentDate || pending) return;
    setPending(true);
    setMessage(null);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const result = await correctFeePaymentDateAction({ allocationId, paymentDate, reason, previewHash: preview.previewHash, idempotencyKey: idempotencyKey.current }, createFinancialFormData());
      if (result.status === "success") {
        setDirty(false);
        onSuccess(result.message ?? "Fee payment date corrected.");
        router.refresh();
      } else {
        reportActionFailure("fee_date", result.message);
        setMessage(result.message ?? "The correction could not be applied. Preview again.");
      }
    } catch {
      reportBlockedAttempt({ operation: "fee_date", reason: "save_unconfirmed", stage: "save" });
      setMessage("The correction could not be confirmed. Retry with the same details to check its result.");
    } finally {
      setPending(false);
    }
  }

  return (
      <div className="space-y-4 p-4" onChangeCapture={() => setDirty(true)}>
        <p className="text-sm text-muted-foreground">Correct a management fee payment date. The original record stays in history.</p>
        {candidates === null ? (
          <div role="status" className="text-sm">{message ?? "Loading fee payments…"}{message ? <Button className="ml-2" variant="outline" onClick={() => { setMessage(null); setReload((value) => value + 1); }}>Try again</Button> : null}</div>
        ) : candidates.length === 0 ? <p role="status" className="text-sm">No fee payments can be corrected for this lease.</p> : (
          <FinancialForm className="space-y-4" onSubmit={(event) => { event.preventDefault(); void loadPreview(); }}>
            <fieldset className="space-y-4" disabled={pending}>
              <label className="grid gap-1.5 text-sm font-medium">Fee payment
                <SelectControl ariaLabel="Fee payment" name="allocationId" value={allocationId} required options={candidates.map((candidate) => ({ value: candidate.allocationId, label: `${candidate.invoiceNumber} · ${candidate.amount.toFixed(2)} · ${candidate.paymentDate}` }))} onValueChange={(value) => {
                  invalidatePreview(); setAllocationId(value); setPaymentDate(candidates.find((candidate) => candidate.allocationId === value)?.paymentDate ?? "");
                }} />
              </label>
              {selected ? <p className="text-sm text-muted-foreground">Fee date: {selected.feeDate} · Recorded payment date: {selected.paymentDate}</p> : null}
              <label className="grid gap-1.5 text-sm font-medium">Actual payment date
                <DatePickerField key={allocationId} ariaLabel="Actual payment date" name="paymentDate" defaultValue={selected?.paymentDate ?? ""} required onValueChange={(value) => { invalidatePreview(); setPaymentDate(value); }} />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">Reason
                <Input name="reason" required minLength={8} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); idempotencyKey.current = null; }} />
              </label>
              <ReasonButton type="submit" variant="outline" disabled={pending} reason={!pending && (!paymentDate || paymentDate === selected?.paymentDate) && "Choose a different payment date."}>{pending ? "Working…" : "Preview correction"}</ReasonButton>
            </fieldset>
            {message ? <p role="alert" className="text-sm text-destructive">{message}</p> : null}
            {preview ? <div className="space-y-3 border-t border-border pt-3 text-sm">
              <dl className="grid grid-cols-2 gap-2">
                <dt className="text-muted-foreground">Payment date</dt><dd className="text-right">{preview.oldDate} → {preview.newDate}</dd>
                <dt className="text-muted-foreground">Payment amount</dt><dd className="text-right tabular-nums">{preview.amount.toFixed(2)}</dd>
                <dt className="text-muted-foreground">Payment date effect on {preview.oldDate < preview.newDate ? preview.oldDate : preview.newDate}</dt><dd className="text-right tabular-nums">{preview.cashChangeOnEarlierDate > 0 ? "+" : ""}{preview.cashChangeOnEarlierDate.toFixed(2)}</dd>
                <dt className="text-muted-foreground">Change in owner cash balance</dt><dd className="text-right tabular-nums">{preview.currentBalanceChange > 0 ? "+" : ""}{preview.currentBalanceChange.toFixed(2)}</dd>
              </dl>
              {preview.currentBalanceChange !== 0 ? <p className="text-muted-foreground">Existing cash records will be corrected. No new payment is recorded.</p> : null}
              {preview.blockers.length ? <ul className="space-y-1 text-destructive" role="alert">{preview.blockers.map((blocker) => <li key={blocker}>{blockerMessage(blocker)}</li>)}</ul> : null}
              <ReasonButton type="button" disabled={pending || !preview.canApply} reason={!pending && preview.canApply && reason.trim().length < 8 && "Write why, at least 8 letters."} onClick={() => void applyCorrection()}>Confirm payment date correction</ReasonButton>
            </div> : null}
          </FinancialForm>
        )}
        <div className="flex justify-end"><Button type="button" variant="ghost" disabled={pending} onClick={requestClose}>Cancel</Button></div>
      </div>
  );
}
