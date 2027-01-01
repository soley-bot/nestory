"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { WithdrawalForm } from "@/features/finance-operations/components/withdrawal-form";
import type { UnpaidOwnerMonthRow } from "@/features/owner-balances/data/unpaid-owner-months";
import { answerEarlierOwnerPaymentAction, type EarlierPaymentAnswer } from "@/features/owner-balances/earlier-payment-actions";
import { formatLeaseMonth } from "@/lib/dates/format";

const rowKey = (row: UnpaidOwnerMonthRow) => `${row.propertyId}:${row.ownerPersonId}:${row.month}`;
const monthName = (row: UnpaidOwnerMonthRow) => formatLeaseMonth(`${row.month}-01`, "long");
const unitName = ({ unitLabels }: UnpaidOwnerMonthRow) => unitLabels.length === 0 ? "Whole property"
  : `${unitLabels.length === 1 ? "Unit" : "Units"} ${new Intl.ListFormat("en", { type: "conjunction" }).format(unitLabels)}`;

/** Old months to settle one by one. A row leaves once its payment is recorded or staff say it was not paid. */
export function OldOwnerPaymentsList({ rows }: { rows: UnpaidOwnerMonthRow[] | null }) {
  const router = useRouter();
  // Answered here but not yet gone from the server's list. A fresh list replaces it.
  const [done, setDone] = useState<string[]>([]);
  const [listed, setListed] = useState(rows);
  if (listed !== rows) { setListed(rows); setDone([]); }
  const [saving, setSaving] = useState<string | null>(null);
  const [recording, setRecording] = useState<UnpaidOwnerMonthRow | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const open = rows?.filter((row) => !done.includes(rowKey(row))) ?? [];

  const finish = (row: UnpaidOwnerMonthRow, text: string) => {
    setDone((current) => [...current, rowKey(row)]);
    setMessage(text);
    router.refresh();
  };
  const answer = async (row: UnpaidOwnerMonthRow, value: EarlierPaymentAnswer) => {
    setSaving(rowKey(row));
    setError(null);
    setMessage(null);
    try {
      const result = await answerEarlierOwnerPaymentAction({
        answer: value, months: [row.month], ownerPersonId: row.ownerPersonId, propertyId: row.propertyId,
      });
      if (result.error) { setError({ key: rowKey(row), text: result.error }); return; }
      if (value === "already_paid") setRecording(row);
      else finish(row, `${unitName(row)}, ${monthName(row)}: marked as not paid yet.`);
    } catch {
      setError({ key: rowKey(row), text: "Your answer was not saved. Try again." });
    } finally {
      setSaving(null);
    }
  };

  if (rows === null) return <p className="text-sm text-destructive" role="alert">Could not check old payments to owners. Reload the page to try again.</p>;
  if (open.length === 0 && !message && !recording) return null;
  return <section aria-labelledby="old-owner-payments-heading" className="rounded-lg border border-border bg-card px-4 py-3">
    <h2 className="text-base font-semibold" id="old-owner-payments-heading">
      Check old payments to owners <span className="font-normal text-muted-foreground">({open.length})</span>
    </h2>
    {open.length ? <p className="text-sm text-muted-foreground">No payment to the owner is recorded for these months. Was the owner already paid?</p> : null}
    {message ? <p className="mt-1 text-sm text-success" role="status">{message}</p> : null}
    {open.length ? <ul className="mt-2 max-h-96 divide-y divide-border overflow-auto">
      {open.map((row) => {
        const key = rowKey(row);
        const about = `${unitName(row)}, ${row.ownerLabel}, ${monthName(row)}`;
        return <li key={key} aria-label={about} className="grid gap-2 py-2 text-sm sm:grid-cols-[1fr_1fr_9rem_18rem] sm:items-center">
          <div><span className="block font-semibold">{unitName(row)}</span><span className="block text-xs text-muted-foreground">{row.propertyLabel}</span></div>
          <span>{row.ownerLabel}</span>
          <span>{monthName(row)}</span>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            <Button type="button" size="sm" variant="outline" disabled={saving !== null} onClick={() => void answer(row, "already_paid")}>{row.alreadyPaid ? "Record the payment" : "Yes, already paid"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={saving !== null} onClick={() => void answer(row, "not_paid_yet")}>No, not paid yet</Button>
          </div>
          {error?.key === key ? <p className="text-destructive sm:col-span-4" role="alert">{error.text}</p> : null}
        </li>;
      })}
    </ul> : null}
    {recording ? <Modal open title="Record old payment" onClose={() => { setRecording(null); router.refresh(); }}>
      <WithdrawalForm
        key={rowKey(recording)}
        onClose={() => { setRecording(null); router.refresh(); }}
        onSuccess={(text) => { setRecording(null); finish(recording, `${unitName(recording)}, ${monthName(recording)}: ${text}`); }}
        position={recording}
        recordMonth={recording.month}
      />
    </Modal> : null}
  </section>;
}
