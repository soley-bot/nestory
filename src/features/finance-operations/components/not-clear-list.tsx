"use client";

import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import Link from "next/link";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { RetainedDepositControl } from "./retained-deposit-control";
import { MoveOutCorrectionControl } from "./move-out-correction-control";
import type { NotClearEntry } from "@/features/finance-operations/data/not-clear-entries";
import { clearNotClearEntryAction } from "@/features/finance-operations/not-clear-actions";
import type { FinanceOperationsActionState } from "@/features/finance-operations/finance-operations.types";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { formatMoneyDisplay } from "@/lib/money/format";

/**
 * "Not clear" entries, unit first. Each row is fixed in place: add the day,
 * mark it clear, or open the entry to fix anything else.
 */
export function NotClearList({
  description = "Mark as checked only closes the question. If you’re unsure, leave it open.",
  entries,
  canApplyRetainedDeposit = false,
  canCorrectMoveOut = false,
  title = "Not clear",
}: {
  description?: string;
  entries: NotClearEntry[];
  canApplyRetainedDeposit?: boolean;
  canCorrectMoveOut?: boolean;
  title?: string;
}) {
  const [appliedMessage, setAppliedMessage] = useState("");
  if (entries.length === 0 && !appliedMessage) return null;
  return (
    <section aria-labelledby="not-clear-heading" className="border-b border-border bg-card px-4 py-3 sm:px-6">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold" id="not-clear-heading">
          {title} <span className="font-normal text-muted-foreground">({entries.length})</span>
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {appliedMessage ? <p className="mb-2 text-sm text-success" role="status">{appliedMessage}</p> : null}
      {entries.length > 0 ? <div className="max-h-80 overflow-auto">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="bg-[var(--table-header-bg)] text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Unit</th>
              <th className="py-1 pr-3 font-medium">Entry</th>
              <th className="py-1 pr-3 text-right font-medium">Amount</th>
              <th className="py-1 pr-3 font-medium">Date</th>
              <th className="py-1 pr-3 font-medium">What to check</th>
              <th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => <NotClearRow entry={entry} canCorrectMoveOut={canCorrectMoveOut} canApplyRetainedDeposit={canApplyRetainedDeposit} onApplied={setAppliedMessage} key={`${entry.id}:${entry.propertyLabel}`} />)}
          </tbody>
        </table>
      </div> : null}
    </section>
  );
}

function NotClearRow({ entry, canCorrectMoveOut, canApplyRetainedDeposit, onApplied }: { entry: NotClearEntry; canCorrectMoveOut: boolean; canApplyRetainedDeposit: boolean; onApplied: (message: string) => void }) {
  const [state, action, pending] = useActionState<FinanceOperationsActionState, FormData>(clearNotClearEntryAction, {});
  useBlockedAction("clear_flag", state);
  const [day, setDay] = useState("");
  const monthStart = entry.bookedDate;
  const monthEnd = lastDayOfMonth(monthStart);
  const unitLabel = entry.unitLabel ? `Unit ${entry.unitLabel}` : "Whole property";
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-3">
        <span className="block font-semibold">{unitLabel}</span>
        <span className="block text-xs text-muted-foreground">{entry.propertyLabel}</span>
      </td>
      <td className="py-2 pr-3">{entry.entryLabel}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{entry.amount === null ? "—" : formatMoneyDisplay(entry.amount).primary}</td>
      <td className="py-2 pr-3 whitespace-nowrap">
        {entry.dayUnknown ? (
          <>
            <span className="block">{formatLeaseMonth(entry.bookedDate, "long")}</span>
            <span className="block text-xs text-warning">Day not known</span>
          </>
        ) : formatDate(entry.bookedDate)}
      </td>
      <td className="py-2 pr-3">
        {entry.note ?? (entry.dayUnknown ? "Add the day" : "")}
        <span className="block text-xs text-muted-foreground">{reviewHint(entry)}</span>
      </td>
      <td className="py-2">
        {entry.canCorrectMoveOut && canCorrectMoveOut && entry.sourceType === "lease_lifecycle_event" && entry.unitLabel ? <MoveOutCorrectionControl flagId={entry.id} expectedDate={entry.bookedDate} unitLabel={entry.unitLabel} onApplied={onApplied} /> : null}
        {entry.canApplyRetainedDeposit && canApplyRetainedDeposit ? (
          <RetainedDepositControl flagId={entry.id} expectedAmount={entry.amount} onApplied={onApplied} />
        ) : null}
        <form action={action} className="flex flex-wrap items-center justify-end gap-2">
          <input name="flagId" type="hidden" value={entry.id} />
          {entry.dayUnknown ? (
            <input
              aria-label={`Day for ${unitLabel}, ${entry.entryLabel}`}
              className="h-8 rounded-md border border-input bg-background px-2 text-sm"
              max={monthEnd}
              min={monthStart}
              name="actualDate"
              onChange={(event) => setDay(event.target.value)}
              type="date"
              value={day}
            />
          ) : <input name="actualDate" type="hidden" value="" />}
          {entry.dayUnknown && day ? (
            <Button disabled={pending} size="sm" type="submit">Save day</Button>
          ) : (
            <Button disabled={pending} size="sm" type="submit" variant="outline">Mark as checked</Button>
          )}
          {entry.fixHref ? (
            <Link className="text-sm font-medium text-primary underline-offset-2 hover:underline" href={entry.fixHref}>
              Fix
            </Link>
          ) : null}
        </form>
        {state.status === "error" && state.message ? (
          <p className="mt-1 text-right text-xs text-destructive" role="alert">{state.message}</p>
        ) : null}
      </td>
    </tr>
  );
}

export function reviewHint(entry: Pick<NotClearEntry, "sourceType" | "entryLabel" | "dayUnknown">): string {
  if (entry.dayUnknown) return "Check the actual date, then save it.";
  switch (entry.sourceType) {
    case "lease_deposit_event":
      if (entry.entryLabel === "Deposit kept") return "Already credited or nothing due? Mark as checked.";
      if (entry.entryLabel === "Deposit received") return "Check the receipt date. Don’t enter the deposit again.";
      return "Check the refund or rent payment against the deposit history.";
    case "tenant_invoice_payment": return "Check payment history before entering anything.";
    case "tenant_invoice_line":
    case "tenant_invoice_correction": return "Check the bill. If it’s wrong, fix it first.";
    case "expense_transaction": return "Check the bill and receipt. Fix any mistake first.";
    case "lease_lifecycle_event": return "Check the lease dates and terms.";
    case "owner_cash_event":
    case "property_withdrawal": return "Check the owner account history before entering anything.";
    case "owner_profile_question": return "Check the owner’s details before closing the statement.";
  }
}

function lastDayOfMonth(monthStart: string) {
  const [year, month] = monthStart.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${monthStart.slice(0, 8)}${String(last).padStart(2, "0")}`;
}
