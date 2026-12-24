"use client";

import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { useActionState, useEffect, useMemo, useState } from "react";
import { MoneyDisplay } from "@/components/data/money-display";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import { ReasonChoice } from "@/features/finance-operations/components/reason-choice";
import { removeReasonOptions } from "@/features/finance-operations/reason-options";
import {
  fixLeaseDepositEventAction,
  removeLeaseDepositEventAction,
  type DepositCorrectionState,
} from "@/features/leases/deposit-correction-actions";
import type { LeaseDepositContext, LeaseDepositEventContext } from "@/features/leases/lease.types";
import { FinancialForm } from "@/lib/finance/financial-write-provider";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";

export type DepositAccountOption = { id: string; displayName: string };

const CORRECTABLE_TYPES = ["received", "retained", "refunded"] as const;
const TYPE_LABELS: Record<string, string> = {
  received: "Deposit received",
  applied: "Deposit used",
  retained: "Deposit retained",
  refunded: "Deposit refunded",
};
const initialState: DepositCorrectionState = {};

export function depositActivityLabel(eventType: string) {
  return TYPE_LABELS[eventType] ?? "Deposit updated";
}

/** "2026-10-04" -> "October 2026". */
function monthName(date: string) {
  return formatLeaseMonth(`${date.slice(0, 7)}-01`, "long");
}

export function closedMonthMessage(date: string) {
  return `${monthName(date)} is closed. Reopen the month first.`;
}

/** Signed effect of one entry on the held deposit, in cents. */
function heldEffect(eventType: string, amountCents: number) {
  return eventType === "received" ? amountCents : -amountCents;
}

function centsFromInput(value: string): number | null {
  const trimmed = value.trim().replaceAll(",", "");
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const cents = Math.round(Number(trimmed) * 100);
  return cents > 0 ? cents : null;
}

function centsToInput(cents: number) {
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}

/**
 * The history of one deposit, with "Fix" and "Remove" on each entry.
 * Fix opens one prefilled form; Remove asks for a reason and confirms.
 * Both cancel the old entry on its own date, so an old month is corrected
 * in that month and nothing lands in today's month.
 */
export function DepositEntryHistory({
  accounts,
  canCorrect,
  closedMonths,
  defaultAccountId,
  deposit,
  isArchived,
  onDraftChange,
  onSaved,
  onSavingChange,
}: {
  accounts: DepositAccountOption[];
  canCorrect: boolean;
  closedMonths: readonly string[];
  defaultAccountId?: string;
  deposit: LeaseDepositContext;
  isArchived: boolean;
  onDraftChange: (active: boolean) => void;
  onSaved: (message: string) => void;
  /** Tells the drawer a fix or remove is being saved, so it cannot be closed mid-save. */
  onSavingChange?: (saving: boolean) => void;
}) {
  const [open, setOpen] = useState<{ eventId: string; mode: "fix" | "remove" } | null>(null);
  useEffect(() => { onDraftChange(open !== null); }, [open, onDraftChange]);
  const entries = deposit.events.filter((event) => !event.reversalOfId);

  if (!entries.length) {
    return <p className="mt-2 text-sm text-muted-foreground">No deposit changes recorded.</p>;
  }

  return (
    <div className="mt-2 divide-y divide-border border-y border-border">
      {entries.map((event) => {
        const cancelled = event.cancelledNote !== null;
        const correctable = canCorrect && event.reversible
          && (CORRECTABLE_TYPES as readonly string[]).includes(event.eventType)
          && (!isArchived || event.eventType === "refunded");
        const monthClosed = closedMonths.includes(event.eventDate.slice(0, 7));
        const isOpen = open?.eventId === event.id;
        return (
          <div className="py-3 text-sm" key={event.id}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className={cancelled ? "text-muted-foreground line-through" : undefined}>
                {depositActivityLabel(event.eventType)} on {formatDate(event.eventDate)} ·{" "}
                <MoneyDisplay value={event.amountDisplay} />
                {event.reference ? <span className="text-muted-foreground"> · {event.reference}</span> : null}
              </span>
              {correctable && !isOpen ? (
                <span className="flex gap-2">
                  <Button
                    aria-label={`Fix ${depositActivityLabel(event.eventType).toLowerCase()} on ${formatDate(event.eventDate)}`}
                    disabled={monthClosed || open !== null}
                    onClick={() => setOpen({ eventId: event.id, mode: "fix" })}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Fix
                  </Button>
                  <Button
                    aria-label={`Remove ${depositActivityLabel(event.eventType).toLowerCase()} on ${formatDate(event.eventDate)}`}
                    disabled={monthClosed || open !== null}
                    onClick={() => setOpen({ eventId: event.id, mode: "remove" })}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Remove
                  </Button>
                </span>
              ) : null}
              {correctable && !isOpen && !monthClosed && open !== null ? (
                <p className="w-full text-right text-xs text-muted-foreground">
                  Finish the other entry first.
                </p>
              ) : null}
            </div>
            {cancelled ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Cancelled{event.cancelledNote ? ` · ${event.cancelledNote}` : ""}
              </p>
            ) : null}
            {correctable && monthClosed && !cancelled ? (
              <p className="mt-1 text-xs text-muted-foreground">{closedMonthMessage(event.eventDate)}</p>
            ) : null}
            {isOpen && open.mode === "fix" ? (
              <FixDepositEntryForm
                accounts={accounts}
                closedMonths={closedMonths}
                defaultAccountId={defaultAccountId}
                deposit={deposit}
                event={event}
                isArchived={isArchived}
                onCancel={() => setOpen(null)}
                onPendingChange={onSavingChange}
                onSaved={(message) => { setOpen(null); onSaved(message); }}
              />
            ) : null}
            {isOpen && open.mode === "remove" ? (
              <RemoveDepositEntryForm
                deposit={deposit}
                event={event}
                onCancel={() => setOpen(null)}
                onPendingChange={onSavingChange}
                onSaved={(message) => { setOpen(null); onSaved(message); }}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function usePendingReport(pending: boolean, onPendingChange?: (pending: boolean) => void) {
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);
}

function useSaved(state: DepositCorrectionState, onSaved: (message: string) => void) {
  useEffect(() => {
    if (state.status === "success") onSaved(state.message ?? "Deposit updated.");
  }, [state, onSaved]);
}

function EntrySummary({ event }: { event: LeaseDepositEventContext }) {
  return (
    <p className="text-sm">
      {depositActivityLabel(event.eventType)} on {formatDate(event.eventDate)} ·{" "}
      <MoneyDisplay value={event.amountDisplay} />
      {event.reference ? <span className="text-muted-foreground"> · {event.reference}</span> : null}
    </p>
  );
}

function FixDepositEntryForm({
  accounts,
  closedMonths,
  defaultAccountId,
  deposit,
  event,
  isArchived,
  onCancel,
  onPendingChange,
  onSaved,
}: {
  accounts: DepositAccountOption[];
  closedMonths: readonly string[];
  defaultAccountId?: string;
  deposit: LeaseDepositContext;
  event: LeaseDepositEventContext;
  isArchived: boolean;
  onCancel: () => void;
  onPendingChange?: (pending: boolean) => void;
  onSaved: (message: string) => void;
}) {
  const [idempotencyKey] = useState(() => `deposit-fix:${crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(fixLeaseDepositEventAction, initialState);
  useBlockedAction("deposit", state);
  useSaved(state, onSaved);
  usePendingReport(pending, onPendingChange);
  const [eventType, setEventType] = useState(event.eventType);
  const [eventDate, setEventDate] = useState(event.eventDate);
  const [amount, setAmount] = useState(centsToInput(event.amountCents));
  const [reference, setReference] = useState(event.reference);
  // Keep the entry's own account so a fix never moves money between accounts.
  const [accountId, setAccountId] = useState(
    event.liabilityAccountId ?? defaultAccountId ?? accounts[0]?.id ?? "",
  );
  const typeOptions = (isArchived ? ["refunded"] : [...CORRECTABLE_TYPES])
    .map((value) => ({ label: TYPE_LABELS[value]!, value }));

  const amountCents = centsFromInput(amount);
  const changes = [
    eventDate !== event.eventDate ? "Wrong date" : null,
    amountCents !== null && amountCents !== event.amountCents ? "Wrong amount" : null,
    eventType !== event.eventType ? "Wrong type" : null,
    reference.trim() !== event.reference.trim() ? "Note changed" : null,
    event.liabilityAccountId && accountId !== event.liabilityAccountId ? "Wrong account" : null,
  ].filter((change): change is string => Boolean(change));
  const reason = changes.join(", ");

  const problem = useMemo(() => {
    if (amountCents === null) return "Enter the amount, for example 500 or 500.50.";
    if (!eventDate) return "Choose the date.";
    if (!accountId) return "There is no deposit account yet. An admin can add one in Petty cash & accounts.";
    if (closedMonths.includes(eventDate.slice(0, 7))) return closedMonthMessage(eventDate);
    if (!changes.length) return accounts.length > 1
      ? "Change the date, amount, type, note or account first."
      : "Change the date, amount, type or note first.";
    const heldAfter = deposit.heldBalanceCents - heldEffect(event.eventType, event.amountCents)
      + heldEffect(eventType, amountCents);
    if (heldAfter < 0) {
      return eventType === "received"
        ? "Part of this deposit was already refunded or kept. Remove that later entry first."
        : "This is more than the deposit money held. Check the amount.";
    }
    const heldWithoutOld = deposit.heldBalanceCents - heldEffect(event.eventType, event.amountCents);
    if (event.eventType === "received" && heldWithoutOld < 0 && eventType === "received"
      && amountCents > deposit.amountCents - deposit.heldBalanceCents) {
      return "Part of this deposit was already refunded or kept. Remove that later entry first, fix this one, then add the later entry again.";
    }
    // The database caps what is held, not the total ever received: a deposit
    // can be refunded and paid again.
    if (eventType === "received" && deposit.amountCents > 0 && heldAfter > deposit.amountCents) {
      return "The deposit held would be more than the deposit amount on the lease. Check the amount.";
    }
    return null;
  }, [accountId, accounts.length, amountCents, changes.length, closedMonths, deposit, event, eventDate, eventType]);

  return (
    <FinancialForm
      action={action}
      aria-label="Fix deposit entry"
      className="mt-3 space-y-4 rounded-md border border-border bg-muted/30 p-4"
    >
      <input name="eventId" type="hidden" value={event.id} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <input name="reason" type="hidden" value={reason} />
      <p className="font-medium">Fix this entry</p>
      <p className="text-xs text-muted-foreground">
        Change only what is wrong. The old entry is cancelled on its own date ({formatDate(event.eventDate)}) and the history keeps both.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Activity">
          <SelectControl ariaLabel="Activity" name="eventType" onValueChange={setEventType} options={typeOptions} value={eventType} />
        </Field>
        <Field label="Date">
          <DatePickerField ariaLabel="Date" defaultValue={event.eventDate} name="eventDate" onValueChange={setEventDate} />
        </Field>
        <Field label="Amount">
          <NumberInput aria-label="Amount" name="amount" onChange={(change) => setAmount(change.target.value)} value={amount} />
        </Field>
        <Field label="Receipt or note">
          <Input aria-label="Receipt or note" maxLength={200} name="reference" onChange={(change) => setReference(change.target.value)} value={reference} />
        </Field>
        {accounts.length > 1 ? (
          <Field label="Deposit account">
            <SelectControl
              ariaLabel="Deposit account"
              name="liabilityAccountId"
              onValueChange={setAccountId}
              options={accounts.map((account) => ({ label: account.displayName, value: account.id }))}
              value={accountId}
            />
          </Field>
        ) : (
          <input name="liabilityAccountId" type="hidden" value={accountId} />
        )}
      </div>
      {problem ? <p className="text-sm text-muted-foreground" role="note">{problem}</p> : null}
      {state.status === "error" && state.message ? <p className="text-sm text-danger" role="alert">{state.message}</p> : null}
      <div className="flex justify-end gap-2">
        <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">Cancel</Button>
        <Button disabled={pending || problem !== null} type="submit">{pending ? "Saving..." : "Save fix"}</Button>
      </div>
    </FinancialForm>
  );
}

function RemoveDepositEntryForm({
  deposit,
  event,
  onCancel,
  onPendingChange,
  onSaved,
}: {
  deposit: LeaseDepositContext;
  event: LeaseDepositEventContext;
  onCancel: () => void;
  onPendingChange?: (pending: boolean) => void;
  onSaved: (message: string) => void;
}) {
  const [idempotencyKey] = useState(() => `deposit-remove:${crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(removeLeaseDepositEventAction, initialState);
  useBlockedAction("deposit", state);
  useSaved(state, onSaved);
  usePendingReport(pending, onPendingChange);
  const [reason, setReason] = useState("");
  const strandsLaterEntry = deposit.heldBalanceCents - heldEffect(event.eventType, event.amountCents) < 0;
  const problem = strandsLaterEntry
    ? "Part of this deposit was already refunded or kept. Remove that later entry first."
    : !reason ? "Choose a reason first." : null;

  return (
    <FinancialForm
      action={action}
      aria-label="Remove deposit entry"
      className="mt-3 space-y-4 rounded-md border border-border bg-muted/30 p-4"
    >
      <input name="eventId" type="hidden" value={event.id} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <p className="font-medium">Remove this deposit entry?</p>
      <EntrySummary event={event} />
      <p className="text-xs text-muted-foreground">
        It is cancelled on its own date ({formatDate(event.eventDate)}). The history keeps a record of it. No money is moved.
      </p>
      {strandsLaterEntry ? null : (
        <ReasonChoice label="Why remove it?" onChange={setReason} options={removeReasonOptions.deposit} />
      )}
      {problem ? <p className="text-sm text-muted-foreground" role="note">{problem}</p> : null}
      {state.status === "error" && state.message ? <p className="text-sm text-danger" role="alert">{state.message}</p> : null}
      <div className="flex justify-end gap-2">
        <Button disabled={pending} onClick={onCancel} type="button" variant="ghost">Cancel</Button>
        <Button disabled={pending || problem !== null} type="submit" variant="destructive">
          {pending ? "Removing..." : "Remove entry"}
        </Button>
      </div>
    </FinancialForm>
  );
}

function Field({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}
