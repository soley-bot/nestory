"use client";

import { useActionState, useState } from "react";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { recordWithdrawalAction } from "@/features/finance-operations/actions";
import type { FinanceOperationsActionState, PropertyFinancePosition } from "@/features/finance-operations/finance-operations.types";
import { EarlierPaymentQuestion, useEarlierOwnerPayments } from "@/features/owner-balances/components/earlier-payment-question";
import { formatLeaseMonth } from "@/lib/dates/format";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { FinancialForm, FinancialFormCancel } from "@/lib/finance/financial-write-provider";
import { formatMoneyDisplay } from "@/lib/money/format";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { ActionMessage, DefinitionRows, Field, FormFooter, SubmitButton, useStableActionId, useSuccess } from "./finance-form-primitives";
import { DayOrMonthField, NotClearField } from "./not-clear-fields";

/** `recordMonth` opens the form for an old payment staff say was already made in that month. */
export function WithdrawalForm({
  onClose,
  onSuccess,
  position,
  recordMonth,
}: {
  onClose: () => void;
  onSuccess: (message: string) => void;
  position: Pick<PropertyFinancePosition, "ownerLabel" | "ownerPersonId" | "propertyId" | "propertyLabel">
    & Partial<Pick<PropertyFinancePosition, "availableWithdrawal" | "cashHeldByIps" | "ownerOwesIps">>;
  recordMonth?: string;
}) {
  const { getBusinessDateValue } = useBusinessDate();
  const idempotencyKey = useStableActionId("withdrawal");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const today = getBusinessDateValue();
  const [withdrawalDate, setWithdrawalDate] = useState(recordMonth ? "" : today);
  // The date picker keeps its own value, so going back to today needs a new one.
  const [dateReset, setDateReset] = useState(0);
  // Today's limit already takes off later costs and fees. An older payout can be
  // higher; the server checks the owner money on the payment date.
  const isPastPayment = withdrawalDate < today;
  const otherMonth = Boolean(recordMonth && withdrawalDate && withdrawalDate.slice(0, 7) !== recordMonth);
  const earlier = useEarlierOwnerPayments({ date: otherMonth ? "" : withdrawalDate, initialMonth: recordMonth, ownerPersonId: position.ownerPersonId, propertyId: position.propertyId });
  const oldMonth = earlier.recordingMonth;
  // Someone else recorded this month after the list was loaded.
  const alreadyRecorded = Boolean(recordMonth && !earlier.checking && !earlier.error
    && !earlier.months.some((item) => item.month === recordMonth));
  const recordMonthName = recordMonth ? formatLeaseMonth(`${recordMonth}-01`, "long") : "";
  const [state, action, pending] = useActionState(
    recordWithdrawalAction,
    {} as FinanceOperationsActionState,
  );
  useBlockedAction("owner_cash", state);
  useSuccess(state, onSuccess);
  return (
    <FinancialForm draftGuard={{pending, saved: state.status === "success"}} action={action} className="space-y-4 bg-muted/15 p-4">
      <DefinitionRows
        rows={[
          ["Property", position.propertyLabel],
          ["Owner", position.ownerLabel],
          ...(position.ownerOwesIps && position.cashHeldByIps !== undefined ? [
            ["Money held for the owner", formatMoneyDisplay(position.cashHeldByIps).primary] as [string, string],
            ["Owner still owes", formatMoneyDisplay(position.ownerOwesIps).primary] as [string, string],
          ] : []),
          ...(position.availableWithdrawal === undefined ? [] : [
            ["Most you can pay now", formatMoneyDisplay(position.availableWithdrawal).primary] as [string, string],
          ]),
        ]}
      />
      <input name="propertyId" type="hidden" value={position.propertyId} />
      <input
        name="ownerPersonId"
        type="hidden"
        value={position.ownerPersonId ?? ""}
      />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <input name="oldPaymentMonth" type="hidden" value={recordMonth ?? earlier.oldPaymentMonth ?? ""} />
      {alreadyRecorded ? <p className="text-sm text-destructive" role="alert">
        A payment to this owner is already recorded for {recordMonthName}. Close this form. There is nothing more to do.
      </p> : <EarlierPaymentQuestion earlier={earlier} onRecordMonth={() => setWithdrawalDate("")} onPayNow={recordMonth ? undefined : () => { setWithdrawalDate(today); setDateReset((count) => count + 1); }} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Field label="Amount">
            <NumberInput currencyPaste
              max={position.availableWithdrawal}
              name="amount"
              aria-describedby="distribution-amount-help"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </Field>
          <p id="distribution-amount-help" className="mt-1 text-xs text-muted-foreground">
            Partial payouts are allowed. The unpaid balance stays in the owner account.
          </p>
        </div>
        <div>
          <DayOrMonthField key={`${oldMonth ?? "now"}-${dateReset}`} dateName="withdrawalDate" label="Payment date" onValueChange={setWithdrawalDate} value={withdrawalDate || (oldMonth ? `${oldMonth}-01` : "")}>
            <DatePickerField
              ariaLabel="Payment date"
              defaultValue={withdrawalDate}
              initialMonth={oldMonth ?? undefined}
              name="withdrawalDate"
              onValueChange={setWithdrawalDate}
              aria-describedby="distribution-date-help"
              required
            />
          </DayOrMonthField>
          {otherMonth ? <p className="mt-1 text-xs text-destructive" role="alert">Choose a Payment date in {recordMonthName}.</p> : null}
          <p id="distribution-date-help" className="mt-1 text-xs text-muted-foreground">
            Use the actual payment date, not the rent month. {recordMonth
              ? "Nestory checks the owner money on this date when you save."
              : isPastPayment
              ? "This is a past date, so the amount can be more than the most you can pay now. Nestory checks the owner money on this date when you save."
              : "Available cash is checked on this date."}
          </p>
        </div>
        <Field label="Reference">
          <Input
            name="reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="e.g. August rent payout"
            required
          />
        </Field>
        <NotClearField />
      </div>
      <ActionMessage state={state} />
      <FormFooter>
        <FinancialFormCancel onClick={onClose} type="button" variant="ghost">
          Cancel
        </FinancialFormCancel>
        <SubmitButton disabled={earlier.blocked || alreadyRecorded || otherMonth || !withdrawalDate} label={recordMonth || earlier.oldPaymentMonth ? "Record old payment" : "Pay owner"} />
      </FormFooter>
    </FinancialForm>
  );
}
