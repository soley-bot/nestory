"use client";

import { blockedControl, useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { FinancialForm } from "@/lib/finance/financial-write-provider";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { formatMoneyDisplay } from "@/lib/money/format";
import type { FinanceOperationsActionState, TenantInvoiceSettlement, TenantInvoiceSummary } from "../finance-operations.types";
import { fixTenantPaymentAction, removeTenantPaymentAction } from "../payment-fix-actions";
import { paymentFixChanges } from "../payment-fix";
import { removeReasonOptions } from "../reason-options";
import { ReasonChoice } from "./reason-choice";

export type PaymentCorrectionIntent = "fix" | "change_date" | "remove";

type CorrectionProps = {
  intent: PaymentCorrectionIntent;
  invoice: TenantInvoiceSummary;
  onSuccess: (message: string) => void;
  settlementId?: string;
  canChangeRentReceiptDate?: boolean;
};

export function TenantPaymentCorrectionForm(props: CorrectionProps) {
  return <CorrectionForm key={`${props.invoice.id}:${props.intent}:${props.settlementId ?? ""}`} {...props} />;
}

function CorrectionForm({
  intent,
  invoice,
  onSuccess,
  settlementId,
  canChangeRentReceiptDate = false,
}: CorrectionProps) {
  const active = invoice.settlements.filter(settlement => !settlement.isReversed);
  // Keep the chosen payment after saving: the page refresh marks it removed,
  // and the form must stay mounted to report success.
  const [selected, setSelected] = useState<TenantInvoiceSettlement | undefined>(() =>
    settlementId ? active.find(settlement => settlement.id === settlementId) : active.length === 1 ? active[0] : undefined);
  const [locked, setLocked] = useState(false);
  const choices = selected && !active.some(settlement => settlement.id === selected.id) ? [selected, ...active] : active;

  if (!selected && (settlementId || active.length === 0)) {
    return <p className="p-4 text-sm text-muted-foreground">This payment is no longer available. Check payment history.</p>;
  }

  return (
    <div className="space-y-4 p-4">
      <dl className="grid grid-cols-[minmax(80px,0.35fr)_1fr] gap-x-3 gap-y-1.5 border-b border-border pb-3 text-sm">
        <dt className="text-muted-foreground">Unit</dt><dd className="font-medium">{invoice.unitLabel}</dd>
        <dt className="text-muted-foreground">Tenant</dt><dd className="font-medium">{invoice.recipientLabel}</dd>
        <dt className="text-muted-foreground">Bill</dt><dd className="font-medium">{invoice.invoiceNumber} · {formatLeaseMonth(invoice.billingPeriodStart, "long")}</dd>
        {selected ? <>
          <dt className="text-muted-foreground">Paid to</dt>
          <dd className="break-words font-medium">{selected.route === "direct_to_owner" ? "Owner directly" : "Management company"}{selected.receiptNumber ? ` · ${selected.receiptNumber}` : ""}</dd>
        </> : null}
      </dl>
      {!settlementId && active.length > 1 ? (
        <Field label="Which payment?">
          <SelectControl
            ariaLabel="Which payment?"
            disabled={locked}
            onValueChange={value => setSelected(choices.find(settlement => settlement.id === value))}
            options={choices.map(settlement => ({ label: paymentLabel(settlement), value: settlement.id }))}
            placeholder="Choose a payment"
            value={selected?.id ?? ""}
          />
        </Field>
      ) : null}
      {selected ? intent !== "remove"
        ? <PaymentFixFields canChangeRentReceiptDate={canChangeRentReceiptDate} dateOnly={intent === "change_date"} key={selected.id} invoice={invoice} onLockChange={setLocked} onSuccess={onSuccess} settlement={selected} />
        : <PaymentRemoveFields balanceDue={invoice.balanceDue} key={selected.id} onLockChange={setLocked} onSuccess={onSuccess} settlement={selected} />
        : null}
    </div>
  );
}

function PaymentFixFields({ canChangeRentReceiptDate, dateOnly, invoice, onLockChange, onSuccess, settlement }: {
  canChangeRentReceiptDate: boolean;
  dateOnly: boolean;
  invoice: TenantInvoiceSummary;
  onLockChange: (locked: boolean) => void;
  onSuccess: (message: string) => void;
  settlement: TenantInvoiceSettlement;
}) {
  const { state, action, pending, saved } = useCorrection("fix", onLockChange, onSuccess);
  const { getBusinessDateValue, hasServerClock } = useBusinessDate();
  const originalAmount = settlement.amount.toFixed(2);
  const originalReference = settlement.reference?.trim() ?? "";
  const [amount, setAmount] = useState(originalAmount);
  const [date, setDate] = useState(settlement.date);
  const [reference, setReference] = useState(originalReference);
  const throughIps = settlement.route === "through_ips";

  // The old payment goes back on the bill, so it can be paid up to this much.
  const maxAmount = Math.round((invoice.balanceDue + settlement.amount) * 100) / 100;
  const amountNumber = Number(amount);
  const amountProblem = !/^\d+(\.\d{1,2})?$/.test(amount.trim()) || !(amountNumber > 0)
    ? "Enter an amount like 450 or 450.50."
    : amountNumber > maxAmount
      ? `This bill can take at most ${formatMoneyDisplay(maxAmount).primary}.`
      : null;
  const changes = paymentFixChanges({ amount: amount || "0", originalAmount, originalDate: settlement.date, originalReference, reference, settlementDate: date });
  const dateOnlyIntent = dateOnly || (canChangeRentReceiptDate && throughIps && changes.length === 1 && date !== settlement.date);
  const missing = (dateOnly ? null : amountProblem)
    ?? (!date ? "Choose the date the money was received." : null)
    ?? (hasServerClock && date > getBusinessDateValue() ? "Choose today or an earlier date." : null)
    ?? (changes.length === 0 ? dateOnly ? "Choose a different date to save." : "Change the date, amount or reference to save." : null);

  return (
    <FinancialForm action={action} className="space-y-4" draftGuard={{ pending, saved }}>
      {dateOnlyIntent ? <input name="intent" type="hidden" value="dateOnly" /> : null}
      {Object.entries({
        route: settlement.route, settlementId: settlement.id, invoiceId: invoice.id,
        originalDate: settlement.date, originalAmount, originalReference,
      }).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
      {dateOnly ? <p className="text-sm">Payment of <strong>{formatMoneyDisplay(settlement.amount).primary}</strong> · Choose the actual receipt date.</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {dateOnly ? <input name="amount" type="hidden" value={originalAmount} /> : <Field label="Amount">
          <NumberInput aria-invalid={amountProblem ? true : undefined} name="amount" onChange={event => setAmount(event.target.value)} required value={amount} />
        </Field>}
        <Field label={throughIps ? "Received date" : "Confirmed date"}>
          <DatePickerField ariaLabel={throughIps ? "Received date" : "Confirmed date"} defaultValue={settlement.date} name="settlementDate" onValueChange={setDate} required />
        </Field>
        {dateOnly ? <input name="reference" type="hidden" value={originalReference} /> : <Field label="Reference (optional)" fullWidth>
          <Input maxLength={160} name="reference" onChange={event => setReference(event.target.value)} value={reference} />
        </Field>}
      </div>
      {!missing ? (
        <div aria-live="polite" className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-sm">
          {date !== settlement.date ? <Change label="Date" before={formatCalendarDate(settlement.date)} after={formatCalendarDate(date)} /> : null}
          {amountNumber !== settlement.amount ? <>
            <Change label="Amount" before={formatMoneyDisplay(settlement.amount).primary} after={formatMoneyDisplay(amountNumber).primary} />
            <p>Balance after saving <strong>{formatMoneyDisplay(maxAmount - amountNumber).primary}</strong></p>
          </> : null}
          {originalReference !== reference.trim() ? <Change label="Reference" before={originalReference || "None"} after={reference.trim() || "None"} /> : null}
        </div>
      ) : null}
      {state.status === "error" ? <SaveError state={state} /> : !missing ? (
        <p className="text-sm text-muted-foreground">This replaces the selected payment. If the edit fails, the original payment stays in place.</p>
      ) : null}
      {missing && !pending ? <p className="text-sm text-muted-foreground" aria-live="polite">{missing}</p> : null}
      <Footer>
        <span className="inline-flex" {...(!pending && !saved && missing
          ? blockedControl("payment_fix", !dateOnly && amountProblem ? "invalid_amount"
            : !date ? "required_field" : changes.length === 0 ? "no_change" : "future_date")
          : {})}>
          <SubmitButton pending={pending} disabled={saved || Boolean(missing)} label={dateOnly ? "Save date" : "Save"} />
        </span>
      </Footer>
    </FinancialForm>
  );
}

function PaymentRemoveFields({ balanceDue, onLockChange, onSuccess, settlement }: {
  balanceDue: number;
  onLockChange: (locked: boolean) => void;
  onSuccess: (message: string) => void;
  settlement: TenantInvoiceSettlement;
}) {
  const [reason, setReason] = useState("");
  const { state, action, pending, saved } = useCorrection("remove", onLockChange, onSuccess);
  return (
    <FinancialForm action={action} className="space-y-4" draftGuard={{ pending, saved }}>
      <input name="route" type="hidden" value={settlement.route} />
      <input name="settlementId" type="hidden" value={settlement.id} />
      <input name="reversalDate" type="hidden" value={settlement.date} />
      <p className="text-sm">Remove the payment of <strong>{formatMoneyDisplay(settlement.amount).primary}</strong> on {formatCalendarDate(settlement.date)}?</p>
      <ReasonChoice label="Why remove it?" onChange={setReason} options={removeReasonOptions.payment} />
      <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-sm">
        <p>Balance after removal <strong>{formatMoneyDisplay(balanceDue + settlement.amount).primary}</strong></p>
        <p className="text-muted-foreground">The payment stays in history. No refund is sent.</p>
      </div>
      {state.status === "error" ? <SaveError state={state} /> : null}
      {!reason && !pending ? <p className="text-sm text-muted-foreground">Choose why to remove it.</p> : null}
      <Footer>
        <span className="inline-flex" {...(!pending && !saved && !reason ? blockedControl("payment_remove", "required_field") : {})}>
          <SubmitButton destructive pending={pending} disabled={saved || !reason} label="Remove payment" />
        </span>
      </Footer>
    </FinancialForm>
  );
}

const unknownOutcome = "We couldn’t confirm the change. Check payment history before trying again.";

function useCorrection(kind: "fix" | "remove", onLockChange: (locked: boolean) => void, onSuccess: (message: string) => void) {
  const lastAttempt = useRef<{ details: string; key: string } | null>(null);
  const [state, action, pending] = useActionState<FinanceOperationsActionState, FormData>(async (previous, data) => {
    if (previous.status === "success") return previous;
    // Retries of the same submission use one key, even if the response was lost.
    const details = JSON.stringify(Array.from(data.entries()));
    if (lastAttempt.current?.details !== details) {
      lastAttempt.current = { details, key: `payment-${kind}-${globalThis.crypto.randomUUID()}` };
    }
    data.set("idempotencyKey", lastAttempt.current.key);
    try {
      const save = kind === "fix" ? fixTenantPaymentAction : removeTenantPaymentAction;
      return await save({}, data);
    } catch (error) {
      unstable_rethrow(error);
      return { status: "error", message: unknownOutcome };
    }
  }, {});
  useBlockedAction(kind === "fix" ? "payment_fix" : "payment_remove", state);
  const saved = state.status === "success";
  const handled = useRef<FinanceOperationsActionState | null>(null);
  useEffect(() => { onLockChange(pending || saved); }, [onLockChange, pending, saved]);
  useEffect(() => {
    if (!saved || handled.current === state) return;
    handled.current = state;
    onSuccess(state.message ?? (kind === "fix" ? "Payment updated." : "Payment removed. It stays in history."));
  }, [kind, onSuccess, saved, state]);
  return { state, action, pending, saved };
}

function Change({ label, before, after }: { label: string; before: string; after: string }) {
  return <p className="flex flex-wrap justify-between gap-x-2">
    <span className="text-muted-foreground">{label}</span>
    <span className="min-w-0 break-words font-medium tabular-nums">{before} → {after}</span>
  </p>;
}

function SaveError({ state }: { state: FinanceOperationsActionState }) {
  return <p className="rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.message || unknownOutcome}</p>;
}

function paymentLabel(settlement: TenantInvoiceSettlement) {
  return [formatCalendarDate(settlement.date), formatMoneyDisplay(settlement.amount).primary, settlement.reference?.trim() || null, settlement.receiptNumber]
    .filter(Boolean).join(" · ");
}

function Field({ children, label, fullWidth }: { children: ReactNode; label: string; fullWidth?: boolean }) {
  return <label className={`block space-y-1.5 text-sm${fullWidth ? " sm:col-span-2" : ""}`}><span className="font-medium">{label}</span>{children}</label>;
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex items-center justify-end gap-2 border-t border-border bg-background px-4 py-3">{children}</div>;
}

function SubmitButton({ disabled, destructive, label, pending }: { disabled?: boolean; destructive?: boolean; label: string; pending: boolean }) {
  return <Button disabled={pending || disabled} type="submit" variant={destructive ? "destructive" : "default"}>{pending ? "Saving…" : label}</Button>;
}
