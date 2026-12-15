"use client";

import { FinancialForm } from "@/lib/finance/financial-write-provider";

import { useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import { useOverlayDraftGuard, type OverlayDraftGuard } from "@/components/ui/overlay-dismissal-context";
import {
  findConfiguredAccountId,
  isTenantPaymentReceivingAccount,
} from "@/features/finance-accounts/finance-account-selection";
import type { FinanceAccountOption } from "@/features/finance-accounts/finance-accounts.types";
import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { formatMoneyDisplay } from "@/lib/money/format";
import type { FinanceOperationsActionState, TenantInvoiceSettlement, TenantInvoiceSummary } from "../finance-operations.types";
import { fixTenantPaymentAction, removeTenantPaymentAction, type PaymentFixActionState } from "../payment-fix-actions";
import { paymentFixChanges } from "../payment-fix";
import { removeReasonOptions } from "../reason-options";
import { ReasonChoice } from "./reason-choice";

export type PaymentCorrectionIntent = "fix" | "remove";

/**
 * One place to correct a rent payment. "Fix" edits the payment in one form;
 * "Remove" cancels it. Both cancel the old payment on its own date.
 */
export function TenantPaymentCorrectionForm({
  intent,
  invoice,
  onSuccess,
  payFromAccounts,
  settlementId,
}: {
  intent: PaymentCorrectionIntent;
  invoice: TenantInvoiceSummary;
  onSuccess: (message: string) => void;
  payFromAccounts: FinanceAccountOption[];
  settlementId?: string;
}) {
  const active = invoice.settlements.filter(settlement => !settlement.isReversed);
  // Keep the chosen payment after saving: the page refresh marks it removed,
  // and the form must stay mounted to report success.
  const [selected, setSelected] = useState<TenantInvoiceSettlement | undefined>(() =>
    settlementId ? active.find(settlement => settlement.id === settlementId) : active.length === 1 ? active[0] : undefined);

  if (!selected && active.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">This bill has no payment to fix. Every payment is already removed.</p>;
  }

  return (
    <div className="space-y-4 p-4">
      <dl className="grid grid-cols-[minmax(80px,0.35fr)_1fr] gap-x-3 gap-y-1.5 border-b border-border pb-3 text-sm">
        <dt className="text-muted-foreground">Unit</dt><dd className="font-medium">{invoice.unitLabel}</dd>
        <dt className="text-muted-foreground">Tenant</dt><dd className="font-medium">{invoice.recipientLabel}</dd>
        <dt className="text-muted-foreground">Bill</dt><dd className="font-medium">{invoice.invoiceNumber} · {formatLeaseMonth(invoice.billingPeriodStart, "long")}</dd>
      </dl>
      {!settlementId && active.length > 1 ? (
        <Field label="Which payment?">
          <SelectControl
            ariaLabel="Which payment?"
            onValueChange={value => setSelected(active.find(settlement => settlement.id === value))}
            options={active.map(settlement => ({ label: paymentLabel(settlement), value: settlement.id }))}
            placeholder="Choose a payment"
            value={selected?.id ?? ""}
          />
        </Field>
      ) : null}
      {selected ? intent === "fix"
        ? <PaymentFixFields key={selected.id} invoice={invoice} onSuccess={onSuccess} payFromAccounts={payFromAccounts} settlement={selected} />
        : <PaymentRemoveFields key={selected.id} onSuccess={onSuccess} settlement={selected} />
        : null}
    </div>
  );
}

function PaymentFixFields({ invoice, onSuccess, payFromAccounts, settlement }: {
  invoice: TenantInvoiceSummary;
  onSuccess: (message: string) => void;
  payFromAccounts: FinanceAccountOption[];
  settlement: TenantInvoiceSettlement;
}) {
  const [idempotencyKey] = useState(() => `payment-fix-${globalThis.crypto.randomUUID()}`);
  const [state, action, pending] = useActionState<PaymentFixActionState, FormData>(fixTenantPaymentAction, {});
  const originalAmount = settlement.amount.toFixed(2);
  const originalReference = settlement.reference ?? "";
  const [amount, setAmount] = useState(originalAmount);
  const [date, setDate] = useState(settlement.date);
  const [reference, setReference] = useState(originalReference);
  const throughIps = settlement.route === "through_ips";
  const receivingAccounts = payFromAccounts.filter(account => isTenantPaymentReceivingAccount(account, invoice.propertyId));
  const [receivingAccountId, setReceivingAccountId] = useState(() => defaultReceivingAccountId(receivingAccounts, invoice.propertyId) ?? "");
  const oldCancelled = state.status === "error" && state.oldCancelled === true;
  useOverlayDraftGuard(useMemo<OverlayDraftGuard>(() => ({ status: pending ? "saving" : state.status === "success" ? "saved" : oldCancelled ? "dirty" : "clean" }), [oldCancelled, pending, state.status]));
  useSuccessMessage(state, onSuccess);

  // The old payment goes back on the bill, so it can be paid up to this much.
  const maxAmount = Math.round((invoice.balanceDue + settlement.amount) * 100) / 100;
  const amountNumber = Number(amount);
  const amountProblem = !/^\d+(\.\d{1,2})?$/.test(amount.trim()) || !(amountNumber > 0)
    ? "Enter an amount like 450 or 450.50."
    : amountNumber > maxAmount
      ? `This bill can take at most ${formatMoneyDisplay(maxAmount).primary}.`
      : null;
  const changes = paymentFixChanges({ amount: amount || "0", originalAmount, originalDate: settlement.date, originalReference, reference, settlementDate: date });
  const missing = amountProblem
    ?? (!date ? "Choose the date the money was received." : null)
    ?? (throughIps && !receivingAccountId ? "Choose where the money was received." : null)
    ?? (!oldCancelled && changes.length === 0 ? "Change the date, amount or reference to save." : null);

  return (
    <FinancialForm action={action} className="space-y-4">
      {Object.entries({
        route: settlement.route, settlementId: settlement.id, invoiceId: invoice.id,
        originalDate: settlement.date, originalAmount, originalReference,
        idempotencyKey, oldCancelled: oldCancelled ? "1" : "0",
      }).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
      <p className="text-sm text-muted-foreground">Change only what is wrong, then save.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount">
          <NumberInput aria-invalid={amountProblem ? true : undefined} name="amount" onChange={event => setAmount(event.target.value)} required value={amount} />
        </Field>
        <Field label={throughIps ? "Received date" : "Confirmed date"}>
          <DatePickerField ariaLabel={throughIps ? "Received date" : "Confirmed date"} defaultValue={settlement.date} name="settlementDate" onValueChange={setDate} required />
        </Field>
        {throughIps && receivingAccounts.length > 1 ? (
          <Field label="Received into">
            <SelectControl ariaLabel="Received into" name="receivingAccountId" onValueChange={setReceivingAccountId}
              options={receivingAccounts.map(account => ({ label: account.displayName, value: account.id }))} required value={receivingAccountId} />
          </Field>
        ) : throughIps ? <input name="receivingAccountId" type="hidden" value={receivingAccountId} /> : null}
        <Field label="Reference (optional)">
          <Input name="reference" onChange={event => setReference(event.target.value)} value={reference} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">Was {formatCalendarDate(settlement.date)} · {formatMoneyDisplay(settlement.amount).primary}{originalReference ? ` · ${originalReference}` : ""}. The old payment stays in history.</p>
      {state.status === "error" && state.message ? <p className="rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.message}</p> : null}
      {missing && !pending ? <p className="text-sm text-muted-foreground" aria-live="polite">{missing}</p> : null}
      <Footer><SubmitButton disabled={Boolean(missing)} label="Save" /></Footer>
    </FinancialForm>
  );
}

function PaymentRemoveFields({ onSuccess, settlement }: {
  onSuccess: (message: string) => void;
  settlement: TenantInvoiceSettlement;
}) {
  const [idempotencyKey] = useState(() => `payment-remove-${globalThis.crypto.randomUUID()}`);
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState<FinanceOperationsActionState, FormData>(removeTenantPaymentAction, {});
  useOverlayDraftGuard(useMemo<OverlayDraftGuard>(() => ({ status: pending ? "saving" : state.status === "success" ? "saved" : "clean" }), [pending, state.status]));
  useSuccessMessage(state, onSuccess, "Payment removed. It stays in history.");
  return (
    <FinancialForm action={action} className="space-y-4">
      <input name="route" type="hidden" value={settlement.route} />
      <input name="settlementId" type="hidden" value={settlement.id} />
      <input name="reversalDate" type="hidden" value={settlement.date} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <p className="text-sm">Remove the payment of <strong>{formatMoneyDisplay(settlement.amount).primary}</strong> on {formatCalendarDate(settlement.date)}?</p>
      <ReasonChoice label="Why remove it?" onChange={setReason} options={removeReasonOptions.payment} />
      <p className="text-xs text-muted-foreground">The bill shows this amount as unpaid again. The payment stays in history. No money is sent back to the tenant.</p>
      {state.status === "error" && state.message ? <p className="rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{state.message}</p> : null}
      {!reason && !pending ? <p className="text-sm text-muted-foreground">Choose why to remove it.</p> : null}
      <Footer><SubmitButton destructive disabled={!reason} label="Remove payment" /></Footer>
    </FinancialForm>
  );
}

function useSuccessMessage(state: FinanceOperationsActionState, onSuccess: (message: string) => void, fallback = "Saved.") {
  const handled = useRef<FinanceOperationsActionState | null>(null);
  useEffect(() => {
    if (state.status !== "success" || handled.current === state) return;
    handled.current = state;
    onSuccess(state.message ?? fallback);
  }, [fallback, onSuccess, state]);
}

function defaultReceivingAccountId(accounts: FinanceAccountOption[], propertyId: string) {
  const configured = findConfiguredAccountId(accounts, "operating_bank", propertyId);
  if (configured) return configured;
  const propertyAccounts = accounts.filter(account => account.propertyId === propertyId);
  if (propertyAccounts.length === 1) return propertyAccounts[0]?.id;
  return accounts.length === 1 ? accounts[0]?.id : undefined;
}

function paymentLabel(settlement: TenantInvoiceSettlement) {
  return [formatCalendarDate(settlement.date), formatMoneyDisplay(settlement.amount).primary, settlement.reference?.trim() || null, settlement.receiptNumber]
    .filter(Boolean).join(" · ");
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return <label className="block space-y-1.5 text-sm"><span className="font-medium">{label}</span>{children}</label>;
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex items-center justify-end gap-2 border-t border-border bg-background px-4 py-3">{children}</div>;
}

function SubmitButton({ disabled, destructive, label }: { disabled?: boolean; destructive?: boolean; label: string }) {
  const { pending } = useFormStatus();
  return <Button disabled={pending || disabled} type="submit" variant={destructive ? "destructive" : "default"}>{pending ? "Saving…" : label}</Button>;
}
