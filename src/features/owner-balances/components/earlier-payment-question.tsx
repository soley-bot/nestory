"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatLeaseMonth } from "@/lib/dates/format";
import {
  answerEarlierOwnerPaymentAction,
  loadUnpaidOwnerMonthsAction,
  type EarlierPaymentAnswer,
  type UnpaidOwnerMonth,
} from "@/features/owner-balances/earlier-payment-actions";

const monthName = (month: string) => formatLeaseMonth(`${month}-01`, "long");
const monthList = (months: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(months.map(monthName));

/**
 * Before paying an owner, staff say whether earlier months were already paid.
 * `date` is the payment date in the form: a date inside an unpaid month means
 * staff are recording that old payment, so nothing needs asking.
 */
export function useEarlierOwnerPayments({ date, enabled = true, initialMonth, ownerPersonId, propertyId }: {
  date: string; enabled?: boolean; /** An old month staff already said was paid. */ initialMonth?: string; ownerPersonId: string | null; propertyId: string;
}) {
  const [months, setMonths] = useState<UnpaidOwnerMonth[] | null>(ownerPersonId ? null : []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [recordingMonth, setRecordingMonth] = useState<string | null>(initialMonth ?? null);

  const reload = useCallback(async () => {
    if (!ownerPersonId) return;
    try {
      const result = await loadUnpaidOwnerMonthsAction({ ownerPersonId, propertyId });
      if ("error" in result) throw new Error(result.error);
      setMonths(result.months);
      setError(null);
    } catch {
      // The question helps staff; a failed check must not stop a payment.
      setMonths([]);
      setError("Could not check earlier months. Look at the owner's past payments before you pay.");
    }
  }, [ownerPersonId, propertyId]);
  useEffect(() => { if (enabled) queueMicrotask(() => void reload()); }, [enabled, reload]);

  const paymentMonth = date ? date.slice(0, 7) : recordingMonth;
  const oldPaymentMonth = months?.find((item) => item.month === paymentMonth)?.month ?? null;
  const toAsk = months?.filter((item) => item.answer !== "not_paid_yet").map((item) => item.month) ?? [];
  const asking = !oldPaymentMonth && toAsk.length > 0;

  const save = async (answered: string[], answer: EarlierPaymentAnswer) => {
    if (!ownerPersonId || saving) return false;
    setSaving(true);
    setError(null);
    try {
      const result = await answerEarlierOwnerPaymentAction({ answer, months: answered, ownerPersonId, propertyId });
      if (result.error) { setError(result.error); return false; }
      setMonths((current) => current?.map((item) => answered.includes(item.month) ? { ...item, answer } : item) ?? current);
      return true;
    } catch {
      setError("Your answer was not saved. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
    asking,
    blocked: months === null || asking,
    checking: months === null,
    error,
    months: months ?? [],
    oldPaymentMonth,
    recordingMonth,
    reload,
    save,
    saving,
    setRecordingMonth,
    toAsk,
  };
}

export function EarlierPaymentQuestion({ earlier, onRecordMonth, onPayNow }: {
  earlier: ReturnType<typeof useEarlierOwnerPayments>;
  /** Point the form at an old month; staff then enter the amount and the day. */
  onRecordMonth: (month: string) => void;
  /** Go back to a payment made now. Leave out where only the old payment can be recorded. */
  onPayNow?: () => void;
}) {
  const { asking, checking, error, months, oldPaymentMonth, save, saving, setRecordingMonth, toAsk } = earlier;
  const notPaidYet = months.filter((item) => item.answer === "not_paid_yet").map((item) => item.month);
  const recordOld = async (month: string) => {
    if (!await save([month], "already_paid")) return;
    setRecordingMonth(month);
    onRecordMonth(month);
  };
  return <div className="space-y-2 text-sm">
    {checking ? <p role="status" className="text-muted-foreground">Checking earlier months…</p> : null}
    {asking ? <div role="group" aria-label="Was the owner already paid?" className="space-y-3 rounded-md border border-warning/25 bg-warning-soft/10 p-3">
      <p className="font-medium">No payment to this owner is recorded for {monthList(toAsk)}. Was the owner already paid?</p>
      <div className="flex flex-wrap gap-2">
        {toAsk.map((month) => <Button key={month} type="button" size="sm" variant="outline" disabled={saving} onClick={() => void recordOld(month)}>
          {toAsk.length === 1 ? "Yes, already paid" : `Yes, ${monthName(month)} was paid`}
        </Button>)}
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save(toAsk, "not_paid_yet")}>No, not paid yet</Button>
      </div>
    </div> : null}
    {oldPaymentMonth ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
      <p>You are recording the old payment for {monthName(oldPaymentMonth)}. Enter the amount and the day it was paid.</p>
      {onPayNow ? <Button type="button" size="sm" variant="ghost" onClick={() => { setRecordingMonth(null); onPayNow(); }}>Pay for today instead</Button> : null}
    </div> : null}
    {!asking && !oldPaymentMonth && notPaidYet.length ? <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
      Marked as not paid yet: {monthList(notPaidYet)}.
      {notPaidYet.map((month) => <Button key={month} type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void recordOld(month)}>
        {notPaidYet.length === 1 ? "It was paid" : `${monthName(month)} was paid`}
      </Button>)}
    </p> : null}
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
  </div>;
}
