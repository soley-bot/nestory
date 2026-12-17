"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { buildLeaseRecordHref } from "@/features/leases/lease-detail-route";
import { withReportReturn } from "@/features/reports/report-return";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { reviewTiming, type TimingCharge, type TimingReceipt, type TimingScope } from "../payment-timing";
import { readPaymentTiming } from "../payment-timing-action";
import { ExpenseDeductionForm } from "./expense-deduction-form";

const usd = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });
const money = (cents: number) => usd.format(cents / 100);
const linkStyle = "font-medium underline underline-offset-4";

function Receipt({ row, back }: { row: TimingReceipt; back: string }) {
  return <Link className={linkStyle} href={withReportReturn(`/rent-income?invoiceId=${row.invoiceId}`, back)}>
    {row.unit ? row.unit + " · " : ""}{row.billingMonth ? formatLeaseMonth(row.billingMonth, "long") + " · " : ""}
    {money(row.amount)} received {formatDate(row.date)}
  </Link>;
}

function expenseLink(line: TimingCharge, back: string) {
  if (line.kind === "expense") return withReportReturn(
    `/bills-expenses?sourceType=owner_invoice_line&sourceId=${line.lineId}`, back);
  if (line.leaseId) return buildLeaseRecordHref({ leaseId: line.leaseId, section: "rent", returnTo: back });
}

type Props = TimingScope & { available?: boolean };
export function PaymentTimingReview(props: Props) {
  // Discard the prior account's response and form on a month/owner switch.
  return <TimingPanel key={`${props.propertyId}:${props.ownerPersonId}:${props.monthStart}`} {...props} />;
}

function TimingPanel({ propertyId, ownerPersonId, monthStart, available = true }: Props) {
  const session = useFinancialWriteContext();
  const [expectedGeneration] = useState(session?.context.generation);
  const scope = { propertyId, ownerPersonId, monthStart, expectedGeneration };
  const router = useRouter();
  const regionId = useId();
  const reading = useRef(false);
  const [busy, start] = useTransition();
  const [result, setResult] = useState<ReturnType<typeof reviewTiming>>();
  const [failure, setFailure] = useState(false);
  const [saved, setSaved] = useState("");
  const [editing, setEditing] = useState("");
  const [open, setOpen] = useState(false);
  const blocked = !!session && (session.invalid || session.context.generation !== expectedGeneration || session.context.status === "frozen");
  const back = `/balances?${new URLSearchParams({ view: "statements", month: monthStart.slice(0, 7), propertyId, ownerPersonId })}`;

  function load() {
    if (blocked || reading.current) return;
    reading.current = true;
    setResult(undefined);
    setFailure(false);
    setEditing("");
    setOpen(true);
    start(async () => {
      try {
        setResult(reviewTiming(await readPaymentTiming(scope)));
      } catch {
        setFailure(true);
      } finally {
        reading.current = false;
      }
    });
  }

  function afterSave(message: string) {
    setSaved(message);
    load();
    router.refresh();
  }

  const first = result?.first;
  const other = result?.unassigned.filter(r => r.kind === "other") ?? [];
  const waiting = result?.unassigned.filter(r => r.kind === "rent") ?? [];
  const review = first ?? result?.dates[0];
  // After a draft assigns the last pending line, retire the editor even
  // when the review was open. Keep in-progress edits across focus checks.
  if (!available && !editing) return saved ? <p role="status" className="text-sm font-medium">{saved}</p> : null;
  return <div className="min-w-0 text-sm">
    <Button size="sm" type="button" variant="outline" aria-controls={regionId} aria-expanded={open}
      disabled={busy || blocked || !!editing} onClick={() => open ? setOpen(false) : load()}>
      {busy ? "Checking saved payments…" : open ? "Hide payment timing" : "Review payment timing"}
    </Button>
    {open && <section id={regionId} aria-label="Payment timing" aria-busy={busy}
      className="mt-3 max-w-3xl space-y-3 rounded-xl border bg-background p-4">
      {saved && <p role="status" className="font-medium">{saved}</p>}
      {blocked ? <p role="alert">Reload the statement to check this account again.</p> : <>
        {failure && <p role="alert">Could not verify the saved payments. Recheck before making a change.</p>}
        {result && <>
          {other.map((row, index) => <div key={row.invoiceId + ":" + index} className="space-y-1 rounded-lg border p-3">
            <h4 className="font-semibold">Check this receipt first</h4>
            <Receipt row={row} back={back} />
            <p>Saved under Other. If it was rent, open this receipt and choose <strong>Review as monthly rent</strong> if available. Check the fee before confirming. Otherwise ask a finance admin.</p>
          </div>)}
          {waiting.map((row, index) => <p key={row.invoiceId + ":" + index}><Receipt row={row} back={back} /> is waiting for assignment.
            {" "}Keep this payment. Prepare the draft to include eligible rent.</p>)}
          {first ? <div className="space-y-1">
            <h4 className="font-semibold">{formatDate(first.date)} · {money(first.gap)} short for pending deductions</h4>
            <p className="text-muted-foreground">The owner had {money(first.available)} available.
              {" "}Pending deductions through that day total {money(first.total + first.earlier)}. No new receipt is needed to review them.</p>
            {result.sameDayRent.length > 0 && <div className="space-y-1">
              <p>Rent arrived later. Check the rental month before editing a receipt.</p>
              {result.sameDayRent.map((row, index) => <p key={row.invoiceId + ":" + index}><Receipt row={row} back={back} /></p>)}
            </div>}
          </div> : <p>{review ? "Posted funds cover the pending deductions shown here."
            : "No pending expense or fee deductions found for this owner this month."}</p>}
          {review && <p className="text-muted-foreground">Check who paid first. Choose an expense to correct the owner deduction. Deposits held for tenants stay separate.</p>}
          {result.dates.map(day => <details key={day.date} open={day === review || day.lines.some(line => line.id === editing)}
            className="rounded-lg border">
            <summary className="cursor-pointer px-3 py-2 font-medium">{formatDate(day.date)} · {day.lines.length} pending · {money(day.total)}</summary>
            <ul className="divide-y border-t">{day.lines.map(line => {
              const href = expenseLink(line, back);
              return <li key={line.id} className="space-y-3 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1 basis-48 break-words">
                    {line.unit && <p className="text-xs text-muted-foreground">{line.unit}</p>}
                    {href && !editing ? <Link className={linkStyle} href={href}>{line.label}</Link> : <span>{line.label}</span>}
                    {line.expenseDate && <p className="text-xs text-muted-foreground">Vendor paid {formatDate(line.expenseDate)}</p>}
                    {line.expenseDate && line.expenseDate < monthStart && (
                      <p className="text-xs text-muted-foreground">Carried over from an earlier month. Review the original bill before changing anything.</p>
                    )}
                  </div>
                  <span className="font-semibold tabular-nums">{money(line.amount)}</span>
                  {line.canCorrect && !editing && line.kind === "expense" &&
                    <Button type="button" size="sm" variant="outline" aria-label={`Fix deduction for ${line.label}, ${money(line.amount)}`}
                      onClick={() => { setSaved(""); setEditing(line.id); }}>Fix deduction</Button>}
                </div>
                {editing === line.id && <ExpenseDeductionForm key={line.id} charge={line} scope={scope}
                  onCancel={() => setEditing("")} onSaved={afterSave} />}
              </li>;
            })}</ul>
          </details>)}
        </>}
        {!editing && !busy && <Button type="button" variant="outline" size="sm" onClick={load}>Recheck payments</Button>}
      </>}
    </section>}
  </div>;
}
