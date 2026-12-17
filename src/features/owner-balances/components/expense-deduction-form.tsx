"use client";

import { useActionState, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { FinancialForm, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { saveExpenseDeduction } from "../expense-deduction-action";
import type { TimingCharge, TimingScope } from "../payment-timing";

type Props = {
  charge: TimingCharge;
  scope: TimingScope;
  onSaved: (message: string) => void;
  onCancel: () => void;
};

export function ExpenseDeductionForm({ charge, scope, onSaved, onCancel }: Props) {
  const session = useFinancialWriteContext();
  const { getBusinessDateValue } = useBusinessDate();
  const [mode, setMode] = useState<"date" | "owed" | null>(null);
  const [newDate, setNewDate] = useState("");
  const [customReason, setCustomReason] = useState<string | null>(null);
  const reason = customReason ?? (mode === "owed" ? "Owner reimbursement still due to IPS" : "Correct owner deduction date");
  const [invalid, setInvalid] = useState<"date" | "reason" | null>(null);
  const firstChoice = useRef<HTMLInputElement>(null);
  const reasonInput = useRef<HTMLInputElement>(null);
  const errorBox = useRef<HTMLParagraphElement>(null);
  const errorId = useId();
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const signature = JSON.stringify([scope.propertyId, scope.ownerPersonId, charge.id, charge.date,
    charge.amount, mode, mode === "date" ? newDate : null, reason.trim()]);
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
      return { signature, saved: false, message: "Reload to check whether the change was saved before trying again." };
    }
    if (result.status === "success") onSaved(result.message);
    return { signature, saved: result.status === "success", message: result.message };
  }, null);
  const failure = state && !state.saved && state.signature === signature ? state.message : null;
  useEffect(() => { firstChoice.current?.focus(); }, []);
  useEffect(() => { if (failure && !pending) errorBox.current?.focus(); }, [failure, pending]);

  if (charge.kind !== "expense" || !charge.canCorrect) return null;
  const blocked = !session || session.invalid || session.context.status !== "open"
    || (scope.expectedGeneration !== undefined && session.context.generation !== scope.expectedGeneration)
    || (session.context.enforced && scope.expectedGeneration === undefined)
    || !charge.date.startsWith(scope.monthStart.slice(0, 7));
  const minDate = charge.expenseDate && charge.expenseDate > scope.monthStart ? charge.expenseDate : scope.monthStart;
  const amount = formatMoney(charge.amount / 100);
  const month = formatLeaseMonth(scope.monthStart, "long");
  const dateIssue = !z.iso.date().safeParse(newDate).success || !newDate.startsWith(scope.monthStart.slice(0, 7))
    ? `Choose a date in ${month}.`
    : newDate < minDate ? `Choose ${formatDate(minDate)} or later.`
    : newDate === charge.date ? "Choose a different deduction date."
    : newDate > getBusinessDateValue() ? "Choose a date on or before today." : null;
  const reasonIssue = reason.trim().length < 8 || reason.trim().length > 400;
  const badDate = mode === "date" && !!dateIssue && (!!newDate || invalid === "date");
  const badReason = invalid === "reason" && reasonIssue;

  function validate(event: FormEvent<HTMLFormElement>) {
    if (blocked || pending || state?.saved || !mode) {
      event.preventDefault();
      return;
    }
    if (mode === "date" && dateIssue) {
      event.preventDefault();
      setInvalid("date");
      event.currentTarget.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    } else if (reasonIssue) {
      event.preventDefault();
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
      {blocked ? <p role="alert">Reload the statement before changing this deduction.</p> : <>
        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">How did the owner cover this expense?</legend>
          {(["date", "owed"] as const).map(choice => (
            <label key={choice} className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="mode" value={choice} required ref={choice === "date" ? firstChoice : undefined}
                checked={mode === choice} onChange={() => { setMode(choice); setInvalid(null); }} />
              {choice === "date" ? "Change deduction date" : "Leave owed to IPS"}
            </label>
          ))}
        </fieldset>
        {mode === "date" && <div className="grid gap-1">
          <span>New deduction date · {month}</span>
          <DatePickerField ariaLabel="New deduction date" name="newDate" defaultValue={newDate} required
            initialMonth={scope.monthStart.slice(0, 7)} minValue={minDate} onValueChange={setNewDate}
            aria-invalid={badDate} aria-describedby={badDate ? errorId : undefined} />
        </div>}
        {mode && <>
          <label className="grid gap-1">Reason
            <Input name="reason" required ref={reasonInput} value={reason} minLength={8} maxLength={400}
              placeholder="Why is this changing? (8–400 characters)" onChange={event => setCustomReason(event.target.value)}
              aria-invalid={badReason} aria-describedby={badReason ? errorId : undefined} />
          </label>
          {(mode === "owed" || !dateIssue) && <p role="status" className="rounded-md bg-muted p-2">
            {mode === "date"
              ? `Move the ${amount} deduction from ${formatDate(charge.date)} to ${formatDate(newDate)}.`
              : `Leave ${amount} owed to IPS. No automatic deduction later for any balance on this expense.`}
            {" "}The vendor bill stays unchanged.
          </p>}
          {(badDate || badReason || failure) && <p id={errorId} role="alert" tabIndex={-1} ref={errorBox} className="text-destructive">
            {badDate ? dateIssue : badReason ? "Enter a reason with 8 to 400 characters." : failure}
          </p>}
        </>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>Cancel</Button>
        {mode && !blocked && <Button type="submit" disabled={pending || !!state?.saved}>
          {pending ? "Saving…" : mode === "date" ? "Save date" : "Confirm owed to IPS"}
        </Button>}
      </div>
    </FinancialForm>
  );
}
