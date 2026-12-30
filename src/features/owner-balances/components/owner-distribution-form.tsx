"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { recordOwnerDistributionFormAction } from "@/features/owner-balances/lifecycle-form-actions";
import { ReportActionForm } from "@/features/reports/components/report-remediation-controls";
import { EarlierPaymentQuestion, useEarlierOwnerPayments } from "./earlier-payment-question";

export function OwnerDistributionForm({ children, defaultDate, idempotencyKey, ownerPersonId, propertyId }: {
  children: ReactNode; defaultDate: string; idempotencyKey: string; ownerPersonId: string; propertyId: string;
}) {
  const { getBusinessDateValue } = useBusinessDate();
  const [date, setDate] = useState(defaultDate);
  // The page fills in the 1st when an old month is open. Only a date staff chose
  // themselves shows that they are recording an old payment.
  const [dateChosen, setDateChosen] = useState(false);
  // This form sits in a closed section on every owner page. Check only once it is opened.
  const sectionRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const section = sectionRef.current?.closest("details");
    const onToggle = () => { if (!section || section.open) setOpened(true); };
    queueMicrotask(onToggle);
    section?.addEventListener("toggle", onToggle);
    return () => section?.removeEventListener("toggle", onToggle);
  }, []);
  const earlier = useEarlierOwnerPayments({ enabled: opened, date: dateChosen ? date : "", ownerPersonId, propertyId });
  const month = earlier.recordingMonth;
  return <ReportActionForm
    action={async (data) => {
      const result = await recordOwnerDistributionFormAction(data);
      // A recorded old payment settles its month, so the next payment asks about the rest.
      if (result.status !== "error") {
        earlier.setRecordingMonth(null);
        setDate(defaultDate);
        setDateChosen(false);
        await earlier.reload();
      }
      return result;
    }}
    newCommandLabel="Record another distribution"
    className="grid gap-3 rounded-2xl border border-border/80 bg-card p-4"
  >
    {children}
    <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
    <input name="oldPaymentMonth" type="hidden" value={earlier.oldPaymentMonth ?? ""} />
    <h3 className="font-semibold">Owner distribution</h3>
    <div ref={sectionRef}><EarlierPaymentQuestion earlier={earlier} onRecordMonth={() => setDate("")} onPayNow={() => { setDate(getBusinessDateValue()); setDateChosen(true); }} /></div>
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-sm">
        Amount
        <Input className="h-9" inputMode="decimal" name="amount" required />
      </label>
      <label className="grid gap-1 text-sm">
        Date
        <Input
          className="h-9"
          max={month ? lastDay(month) : undefined}
          min={month ? `${month}-01` : undefined}
          name="distributionDate"
          onChange={(event) => { setDate(event.target.value); setDateChosen(true); }}
          required
          type="date"
          value={date}
        />
      </label>
    </div>
    <label className="grid gap-1 text-sm">
      Reference
      <Input className="h-9" name="reference" required />
    </label>
    <Button className="h-9 px-3" disabled={earlier.blocked} type="submit">Record owner distribution</Button>
  </ReportActionForm>;
}

function lastDay(month: string) {
  const [year, number] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, "0")}`;
}
