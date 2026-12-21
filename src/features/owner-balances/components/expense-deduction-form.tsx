"use client";

import { useActionState, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { blockedControl, reportActionFailure, reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { FinancialDraftBoundary, FinancialForm, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { nextDeductionMonth } from "../deduction-month";
import { saveExpenseDeduction } from "../expense-deduction-action";
import type { TimingCharge, TimingScope } from "../payment-timing";

type Props = {
  charge: TimingCharge;
  scope: TimingScope;
  suggestedDate?: string;
  onSaved: (message: string) => void;
  onCancel: () => void;
};

export function ExpenseDeductionForm(props: Props) {
  const { charge, scope } = props;
  const session = useFinancialWriteContext();
  if (charge.kind !== "expense" || !charge.canCorrect) return null;
  if (!session || session.context.status !== "open" || (session.context.enforced && scope.expectedGeneration === undefined)
    || !charge.date.startsWith(scope.monthStart.slice(0, 7))) {
    return <p role="alert">Reload the statement before changing this deduction.</p>;
  }
  return <FinancialDraftBoundary expectedGeneration={scope.expectedGeneration}>
    <DeductionDraft key={[scope.propertyId, scope.ownerPersonId, charge.id, charge.date, charge.amount].join(":")} {...props} />
  </FinancialDraftBoundary>;
}

type Mode = "date" | "owed" | "carry";

function DeductionDraft({ charge, scope, suggestedDate, onSaved, onCancel }: Props) {
  const { getBusinessDateValue } = useBusinessDate();
  const [mode, setMode] = useState<Mode>("date");
  const [dates, setDates] = useState({ date: "", carry: "" });
  const newDate = mode === "owed" ? "" : dates[mode];
  const nextMonth = nextDeductionMonth(scope.monthStart);
  const selectedMonth = mode === "carry" ? nextMonth : scope.monthStart;
  const [reasons, setReasons] = useState({ date: "Correct owner deduction date", owed: "Owner reimbursement still due to IPS", carry: "Prior funds insufficient. Settle from the first rent received next month." });
  const reason = reasons[mode];
  const [invalid, setInvalid] = useState<"date" | "reason" | null>(null);
  const picker = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const reasonInput = useRef<HTMLInputElement>(null);
  const errorBox = useRef<HTMLParagraphElement>(null);
  const errorId = useId();
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const signature = JSON.stringify([scope.propertyId, scope.ownerPersonId, charge.id, charge.date,
    charge.amount, mode, mode !== "owed" ? newDate : null, reason.trim()]);
  const [state, action, pending] = useActionState(async (_: unknown, data: FormData) => {
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: `expense-deduction-${crypto.randomUUID()}` };
    }
    data.set("idempotencyKey", attempt.current.key);
    data.set("reason", reason.trim());
    let result;
    try {
      result = await saveExpenseDeduction(data);
    } catch {
      reportBlockedAttempt({ operation: "owner_deduction", reason: "save_unconfirmed", stage: "save" });
      return { signature, saved: false, message: "Reload to check whether the change was saved before trying again." };
    }
    if (result.status === "success") onSaved(result.message);
    else reportActionFailure("owner_deduction", result.message);
    return { signature, saved: result.status === "success", message: result.message };
  }, null);
  const failure = state && !state.saved && state.signature === signature ? state.message : null;
  useEffect(() => { picker.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus(); }, []);
  useEffect(() => { if (failure && !pending) errorBox.current?.focus(); }, [failure, pending]);

  const minDate = mode === "carry" ? nextMonth : charge.expenseDate && charge.expenseDate > scope.monthStart ? charge.expenseDate : scope.monthStart;
  const amount = formatMoney(charge.amount / 100);
  const month = formatLeaseMonth(selectedMonth, "long");
  function checkDate(value: string) {
    if (!z.iso.date().safeParse(value).success || !value.startsWith(selectedMonth.slice(0, 7))) return `Choose a date in ${month}.`;
    if (value < minDate) return `Choose ${formatDate(minDate)} or later.`;
    if (value === charge.date) return "Choose a different deduction date.";
    if (value > getBusinessDateValue()) return "Choose a date on or before today.";
    return null;
  }
  const rentDate = mode === "date" && suggestedDate && suggestedDate > charge.date && !checkDate(suggestedDate) ? suggestedDate : null;
  const dateIssue = checkDate(newDate);
  const dateBlockReason = !newDate ? "required_field" : newDate === charge.date ? "no_change"
    : z.iso.date().safeParse(newDate).success && newDate > getBusinessDateValue() ? "future_date" : "invalid_date";
  const reasonIssue = reason.trim().length < 8 || reason.trim().length > 400;
  const badDate = mode !== "owed" && !!dateIssue && (!!newDate || invalid === "date");
  const badReason = invalid === "reason" && reasonIssue;

  function applyRentDate() {
    const input = picker.current?.querySelector<HTMLInputElement>('input[name="newDate"]');
    if (!rentDate || !input || input.matches(":disabled")) return;
    // DatePickerField listens for input on its form field. This also marks the draft dirty.
    input.value = rentDate;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function validate(event: FormEvent<HTMLFormElement>) {
    if (pending || state?.saved) {
      event.preventDefault();
      return;
    }
    if (mode !== "owed" && dateIssue) {
      event.preventDefault();
      reportBlockedAttempt({ operation: "owner_deduction", reason: dateBlockReason, stage: "validation" });
      setInvalid("date");
      event.currentTarget.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    } else if (reasonIssue) {
      event.preventDefault();
      reportBlockedAttempt({ operation: "owner_deduction", reason: reason.trim() ? "invalid_field" : "required_field", stage: "validation" });
      setInvalid("reason");
      reasonInput.current?.focus();
    } else {
      setInvalid(null);
    }
  }

  return (
    <FinancialForm aria-label="Correct owner deduction" noValidate className="space-y-3 text-sm"
      draftGuard={{ pending, saved: !!state?.saved }} onSubmit={validate} action={action}>
      <input type="hidden" name="propertyId" value={scope.propertyId} />
      <input type="hidden" name="ownerPersonId" value={scope.ownerPersonId} />
      <input type="hidden" name="allocationId" value={charge.id} />
      <input type="hidden" name="originalDate" value={charge.date} />
      <input type="hidden" name="amountCents" value={charge.amount} />
      <fieldset className="flex flex-wrap gap-x-5 gap-y-1">
        <legend className="sr-only">Owner deduction</legend>
        {(["date", "owed", "carry"] as const).filter(choice => choice !== "carry" || nextMonth <= getBusinessDateValue()).map(choice => (
          <label key={choice} className="flex min-h-8 cursor-pointer items-center gap-2 font-medium">
            <input type="radio" name="mode" value={choice} required
              checked={mode === choice} onChange={() => { setMode(choice); setInvalid(null); }} />
            {choice === "date" ? "Change deduction date" : choice === "carry" ? "Use next month’s rent" : "Leave owed to IPS"}
          </label>
        ))}
      </fieldset>
      {mode !== "owed" && <div className="grid gap-1">
        {mode === "carry" && <p>Use the first rent date already assigned next month. The owner owes IPS until that day.</p>}
        <span>New deduction date · {month}</span>
        <div className="flex flex-wrap gap-2">
          <div ref={picker} className="min-w-0 flex-1 basis-40">
            <DatePickerField key={mode} ariaLabel="New deduction date" name="newDate" defaultValue={newDate} required
              initialMonth={selectedMonth.slice(0, 7)} minValue={minDate} onValueChange={value => setDates(previous => previous[mode] === value ? previous : { ...previous, [mode]: value })}
              aria-invalid={badDate} aria-describedby={badDate ? errorId : undefined} />
          </div>
          {rentDate && <Button type="button" variant="outline" onClick={applyRentDate} aria-describedby={hintId}>
            Use {formatDate(rentDate)} rent date
          </Button>}
        </div>
        {rentDate && <p id={hintId} className="text-xs text-muted-foreground">
          Rent arrived that day. It may not cover this expense.
        </p>}
      </div>}
      <label className="grid gap-1">Reason
        <Input name="reason" required ref={reasonInput} value={reason} minLength={8} maxLength={400}
          placeholder="Why is this changing? (8–400 characters)" onChange={event => setReasons({ ...reasons, [mode]: event.target.value })}
          aria-invalid={badReason} aria-describedby={badReason ? errorId : undefined} />
      </label>
      {(mode === "owed" || !dateIssue) && <p role="status" className="rounded-md bg-muted p-2">
        {mode !== "owed"
          ? `Move the ${amount} deduction from ${formatDate(charge.date)} to ${formatDate(newDate)}.`
          : `Leave ${amount} owed to IPS. No automatic deduction later for any balance on this expense.`}
        {" "}The vendor bill stays unchanged.
      </p>}
      {(badDate || badReason || failure) && <p id={errorId} role="alert" tabIndex={-1} ref={errorBox} className="text-destructive">
        {badDate ? dateIssue : badReason ? "Enter a reason with 8 to 400 characters." : failure}
      </p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>Cancel</Button>
        <span {...(!pending && !state?.saved && mode !== "owed" && dateIssue ? blockedControl("owner_deduction", dateBlockReason) : {})}>
        <Button type="submit" disabled={pending || !!state?.saved || (mode !== "owed" && !!dateIssue)}>
          {pending ? "Saving…" : mode !== "owed" ? "Save date" : "Confirm owed to IPS"}
        </Button>
        </span>
      </div>
    </FinancialForm>
  );
}
