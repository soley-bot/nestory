"use client";

import { blockedControl, reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { buildLeaseRecordHref } from "@/features/leases/lease-detail-route";
import { withReportReturn } from "@/features/reports/report-return";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { PrepareStatementDraft } from "@/features/owner-close/components/prepare-statement-draft";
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

type Props = TimingScope & { available?: boolean; offerDraft?: boolean; earlierMonthPending?: boolean };
export function PaymentTimingReview(props: Props) {
  // Discard the prior account's response and form on a month/owner switch.
  return <TimingPanel key={`${props.propertyId}:${props.ownerPersonId}:${props.monthStart}`} {...props} />;
}

function TimingPanel({ propertyId, ownerPersonId, monthStart, available = true, offerDraft, earlierMonthPending }: Props) {
  const session = useFinancialWriteContext();
  const [expectedGeneration] = useState(session?.context.generation);
  const scope = { propertyId, ownerPersonId, monthStart, expectedGeneration };
  const router = useRouter();
  const regionId = useId();
  const reading = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [busy, start] = useTransition();
  const [result, setResult] = useState<ReturnType<typeof reviewTiming>>();
  const [failure, setFailure] = useState(false);
  const [saved, setSaved] = useState("");
  const [draftPaused, setDraftPaused] = useState(false);
  const [editing, setEditing] = useState("");
  const [open, setOpen] = useState(false);
  const blocked = !!session && (session.invalid || session.context.generation !== expectedGeneration || session.context.status === "frozen");
  const reconnecting = session?.temporarilyUnavailable && session.context.generation === expectedGeneration && expectedGeneration !== undefined;
  const back = `/balances?${new URLSearchParams({ view: "statements", month: monthStart.slice(0, 7), propertyId, ownerPersonId })}`;

  function load(reportFailure = true) {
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
        if (reportFailure && mounted.current) reportBlockedAttempt({ operation: "owner_timing", reason: "unavailable", stage: "open" });
        setFailure(true);
      } finally {
        reading.current = false;
      }
    });
  }

  function afterSave(message: string) {
    setDraftPaused(false);
    setSaved(message);
    load(false);
    router.refresh();
  }

  // A later month's bills are still real while its opening balance is provisional.
  // Don't suggest an amount or date based on a shortfall that may disappear.
  const first = earlierMonthPending ? undefined : result?.first;
  const other = result?.unassigned.filter(r => r.kind === "other") ?? [];
  const waiting = result?.unassigned.filter(r => r.kind === "rent") ?? [];
  const review = first ?? result?.dates[0];
  const draft = offerDraft && !earlierMonthPending && <div hidden={busy || !!editing}>
    <PrepareStatementDraft {...scope} onReviewDeductions={available && !blocked ? () => {
      setSaved("");
      setDraftPaused(true);
      load();
    } : undefined} />
  </div>;
  // After a draft assigns the last pending line, retire the editor even
  // when the review was open. Keep in-progress edits across focus checks.
  if (!available && !editing) return <>{draft}{saved && <p role="status" className="text-sm font-medium">{saved}</p>}</>;
  return <div className="min-w-0 space-y-2 text-sm" hidden={reconnecting} inert={reconnecting}>
    {draft}
    {!editing && <span {...(!busy && blocked ? blockedControl("owner_timing", "session_changed") : {})}><Button size="sm" type="button" variant="outline" aria-controls={regionId} aria-expanded={open}
      disabled={busy || blocked} onClick={() => open ? setOpen(false) : load()}>
      {busy ? "Checking saved payments…" : open ? "Hide payment timing" : "Review payment timing"}
    </Button></span>}
    {open && <section id={regionId} aria-label="Payment timing" aria-busy={busy}
      className="mt-3 max-w-3xl space-y-3 rounded-xl border bg-background p-4">
      {saved && <p role="status" className="font-medium">{saved}</p>}
      {draftPaused && !editing && <p role="status" className="font-medium">Check the deduction before preparing this draft.</p>}
      {blocked && !reconnecting ? <p role="alert">Reload the statement to check this account again.</p> : <>
        {failure && <p role="alert">Could not verify the saved payments. Recheck before making a change.</p>}
        {result && <>
          {earlierMonthPending && <p className="text-muted-foreground">
            {review ? "You can check these bills now. The opening balance may change when the earlier month is finished."
              : "No pending expense or fee deductions found for this owner this month."}
          </p>}
          {!editing && <>
          {other.map((row, index) => <div key={row.invoiceId + ":" + index} className="space-y-1 rounded-lg border p-3">
            <h4 className="font-semibold">Check this receipt first</h4>
            <Receipt row={row} back={back} />
            <p>Saved under Other. If it was rent, open this receipt and choose <strong>Review as monthly rent</strong> if available. Check the fee before confirming. Otherwise ask a finance admin.</p>
          </div>)}
          {waiting.map((row, index) => <p key={row.invoiceId + ":" + index}><Receipt row={row} back={back} /> is waiting for assignment.
            {" "}Keep this payment.{!earlierMonthPending && " Prepare the draft to include eligible rent."}</p>)}
          {earlierMonthPending && result.assignedRent.length > 0 && (
            <details open={result.assignedRent.length <= 3}>
              <summary className="cursor-pointer font-medium">Rent already assigned ({result.assignedRent.length})</summary>
              {result.assignedRent.map((row, index) => <p key={row.invoiceId + ":" + index}><Receipt row={row} back={back} /></p>)}
            </details>
          )}
          {earlierMonthPending ? null : first ? <div className="space-y-1">
            <h4 className="font-semibold">{formatDate(first.date)} · {money(first.gap)} short</h4>
            <p className="text-muted-foreground">{money(first.available)} available for {money(first.total + first.earlier)} in deductions.</p>
            {result.sameDayRent.length > 0 && <div className="space-y-1">
              <p>Rent arrived later</p>
              {result.sameDayRent.map((row, index) => <p key={row.invoiceId + ":" + index}><Receipt row={row} back={back} /></p>)}
            </div>}
          </div> : <p>{review ? "Posted funds cover the pending deductions shown here."
            : "No pending expense or fee deductions found for this owner this month."}</p>}
          {review && !earlierMonthPending && <p className="text-muted-foreground">Choose an expense. Tenant deposits stay separate.</p>}
          </>}
          {result.dates.filter(day => !editing || day.lines.some(line => line.id === editing)).map(day =>
            <details key={day.date} open={day === review || !!editing}
            className="rounded-lg border">
            <summary hidden={!!editing} className="cursor-pointer px-3 py-2 font-medium">{formatDate(day.date)} · {day.lines.length} pending · {money(day.total)}</summary>
            <ul className="divide-y border-t">{day.lines.filter(line => !editing || line.id === editing).map(line => {
              const href = expenseLink(line, back);
              const parts = line.kind === "expense" && result.expenseParts.get(line.lineId);
              return <li key={line.id} className="space-y-3 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1 basis-48 break-words">
                    {line.unit && <p className="text-xs text-muted-foreground">{line.unit}</p>}
                    {href && !editing ? <Link className={linkStyle} href={href}>{line.label}</Link> : <span>{line.label}</span>}
                    {parts && parts.count > 1 && <p className="text-xs font-medium">
                      {parts.count} parts of one bill · {money(parts.total)} pending this month
                    </p>}
                    {line.expenseDate && <p className="text-xs text-muted-foreground">Vendor paid {formatDate(line.expenseDate)}</p>}
                    {editing && <p className="text-xs text-muted-foreground">Current deduction {formatDate(line.date)}</p>}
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
                  suggestedDate={day === first && !result.unassigned.length
                    ? result.sameDayRent.find(row => row.unit === line.unit && row.amount >= line.amount)?.date : undefined}
                  onCancel={() => setEditing("")} onSaved={afterSave} />}
              </li>;
            })}</ul>
          </details>)}
        </>}
        {!editing && !busy && <Button type="button" variant="outline" size="sm" onClick={() => load()}>Recheck payments</Button>}
      </>}
    </section>}
  </div>;
}
