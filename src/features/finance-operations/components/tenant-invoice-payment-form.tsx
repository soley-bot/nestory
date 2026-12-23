"use client";

import { blockedControl, useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { FinancialForm, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";

import {
  useActionState,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { useOverlayDraftGuard, type OverlayDraftGuard } from "@/components/ui/overlay-dismissal-context";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import {
  confirmOwnerCollectionAction,
  recordTenantInvoicePaymentAction,
} from "@/features/finance-operations/actions";
import type {
  FinanceOperationsActionState,
  TenantInvoiceSummary,
} from "@/features/finance-operations/finance-operations.types";
import type { FinanceAccountOption } from "@/features/finance-accounts/finance-accounts.types";
import {
  findConfiguredAccountId,
  isTenantPaymentReceivingAccount,
} from "@/features/finance-accounts/finance-account-selection";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatLeaseMonth } from "@/lib/dates/format";
import { formatMoneyDisplay } from "@/lib/money/format";
import { DayOrMonthField, NotClearField } from "./not-clear-fields";

export type TenantPaymentReceiptResult = {
  href: string | null;
  paymentId: string | null;
  requiresReview?: boolean;
  unavailable: boolean;
};

type TenantInvoicePaymentFormProps = {
  invoice: TenantInvoiceSummary;
  selectedMonth?: string;
  onChooseAnother?: () => void;
  onReceiptResult: (result: TenantPaymentReceiptResult) => void;
  onSuccess: (message: string) => void;
  ownerLabel: string;
  payFromAccounts: FinanceAccountOption[];
  showAmountInSubmitLabel?: boolean;
  submitLabel?: string;
};

export function TenantInvoicePaymentForm(
  props: TenantInvoicePaymentFormProps,
) {
  return (
    <TenantInvoicePaymentFormStateful
      {...props}
      key={`${props.invoice.id}:${props.invoice.collectionRoute}`}
    />
  );
}

function TenantInvoicePaymentFormStateful({
  invoice,
  selectedMonth,
  onChooseAnother,
  onReceiptResult,
  onSuccess,
  ownerLabel,
  payFromAccounts,
  showAmountInSubmitLabel,
  submitLabel,
}: TenantInvoicePaymentFormProps) {
  const temporarilyUnavailable = useFinancialWriteContext()?.temporarilyUnavailable ?? false;
  const { getBusinessDateValue } = useBusinessDate();
  const today = getBusinessDateValue();
  const [receivedDate, setReceivedDate] = useState(selectedMonth && selectedMonth !== today.slice(0, 7) ? "" : today);
  const idempotencyKey = useStableActionId(
    invoice.collectionRoute === "through_ips" ? "payment" : "owner-confirm",
  );
  const action =
    invoice.collectionRoute === "through_ips"
      ? recordTenantInvoicePaymentAction
      : confirmOwnerCollectionAction;
  const [state, formAction, pending] = useActionState(action, {});
  useBlockedAction("payment_record", state);
  const [dirty, setDirty] = useState(false);
  const [confirmInvoiceSwitch, setConfirmInvoiceSwitch] = useState(false);
  useOverlayDraftGuard(useMemo<OverlayDraftGuard>(() => ({ status: pending ? "saving" : state.status === "success" ? "saved" : dirty || state.status === "error" ? "dirty" : "clean" }), [pending, dirty, state.status]));
  const [amountValue, setAmountValue] = useState(String(invoice.balanceDue));
  const errorId = useId();
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const deliveredSuccessRef = useRef<FinanceOperationsActionState | null>(null);
  const submittedSafeValuesRef = useRef<Map<string, string>>(new Map());
  const receivingAccounts = payFromAccounts.filter(
    (account) => isTenantPaymentReceivingAccount(account, invoice.propertyId),
  );
  const defaultReceivingAccountId = getDefaultReceivingAccountId(
    receivingAccounts,
    invoice.propertyId,
  );
  const [receivingAccountId, setReceivingAccountId] = useState(defaultReceivingAccountId);

  // Rent often arrives a few days before its month. Its own month is the usual choice.
  const rentMonthStart = `${invoice.billingPeriodStart.slice(0, 7)}-01`;
  const paidEarly = invoice.collectionRoute === "through_ips" && Boolean(receivedDate) && receivedDate < rentMonthStart;
  const [keepRealMonth, setKeepRealMonth] = useState(false);

  const outstandingLines = invoice.lines.filter((line) => line.balanceDue > 0);
  const settlementDateLabel =
    invoice.collectionRoute === "through_ips"
      ? "Received date"
      : "Confirmed date";
  const paymentAmount = Number(amountValue);
  const paymentAmountDisplay =
    Number.isFinite(paymentAmount) &&
    paymentAmount > 0 &&
    paymentAmount === Number(paymentAmount.toFixed(2))
      ? formatMoneyDisplay(paymentAmount).primary
      : null;
  const actionLabel =
    submitLabel ??
    (invoice.collectionRoute === "through_ips"
      ? showAmountInSubmitLabel && paymentAmountDisplay
        ? `Record ${paymentAmountDisplay} payment`
        : "Record payment"
      : "Confirm collected");

  useEffect(() => {
    if (state.status !== "error") return;
    restoreSafeUncontrolledValues(
      formRef.current,
      submittedSafeValuesRef.current,
    );
    errorRef.current?.focus();
  }, [state]);

  useEffect(() => {
    if (state.status !== "success" || !state.message) return;
    if (deliveredSuccessRef.current === state) return;
    deliveredSuccessRef.current = state;
    if (invoice.collectionRoute === "through_ips") {
      onReceiptResult({
        href: state.artifactHref ?? null,
        paymentId: state.paymentId ?? null,
        ...(state.receiptRequiresReview ? { requiresReview: true } : {}),
        unavailable: state.publicationStatus === "failed",
      });
    }
    onSuccess(state.message);
  }, [invoice.collectionRoute, onReceiptResult, onSuccess, state]);

  return (
    <FinancialForm
      action={formAction}
      onChangeCapture={() => setDirty(true)}
      onInputCapture={() => setDirty(true)}
      aria-describedby={state.status === "error" ? errorId : undefined}
      className="space-y-4 p-4"
      onSubmitCapture={(event) => {
        submittedSafeValuesRef.current = captureSafeUncontrolledValues(
          event.currentTarget,
        );
      }}
      ref={formRef}
    >
      <DefinitionRows
        rows={[
          ["Invoice", invoice.invoiceNumber],
          ["Customer", invoice.recipientLabel],
          ["Billing month", formatLeaseMonth(invoice.billingPeriodStart, "long")],
          ["Unit", invoice.unitLabel],
          ["Balance", formatMoneyDisplay(invoice.balanceDue).primary],
          ...(invoice.collectionRoute === "through_ips"
            ? ([
                [
                  "Applied to",
                  <span key="allocation-target" className="block space-y-0.5">
                    <span className="block">{ownerLabel}</span>
                    <span className="block font-normal text-muted-foreground">{invoice.propertyLabel}</span>
                  </span>,
                ],
              ] satisfies [string, ReactNode][])
            : []),
        ]}
      />
      <input name="invoiceId" type="hidden" value={invoice.id} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount">
          <NumberInput
            className="h-10 text-lg font-semibold tabular-nums md:text-lg"
            name="amount"
            onChange={(event) => setAmountValue(event.target.value)}
            required
            value={amountValue}
          />
        </Field>
        {invoice.collectionRoute === "through_ips" ? (
          <DayOrMonthField dateName="settlementDate" label={settlementDateLabel} onValueChange={setReceivedDate} value={receivedDate || (selectedMonth ? `${selectedMonth}-01` : "")}>
            {/* Close picker portals and release focus locks on pause; retain their values in this form. */}
            <DatePickerField
              key={temporarilyUnavailable ? "paused-date" : "active-date"}
              ariaLabel={settlementDateLabel}
              defaultValue={receivedDate}
              initialMonth={selectedMonth}
              onValueChange={setReceivedDate}
              name="settlementDate"
              required
            />
          </DayOrMonthField>
        ) : (
          <Field label={settlementDateLabel}>
            <DatePickerField
              key={temporarilyUnavailable ? "paused-date" : "active-date"}
              ariaLabel={settlementDateLabel}
              defaultValue={receivedDate}
              initialMonth={selectedMonth}
              onValueChange={setReceivedDate}
              name="settlementDate"
              required
            />
          </Field>
        )}
        {invoice.collectionRoute === "through_ips" ? (
          <Field label="Received into">
            <div className="space-y-1.5">
              <SelectControl
                key={temporarilyUnavailable ? "paused-account" : "active-account"}
                ariaLabel="Received into"
                value={receivingAccountId}
                onValueChange={setReceivingAccountId}
                name="receivingAccountId"
                options={receivingAccounts.map((account) => ({
                  label: account.displayName,
                  value: account.id,
                }))}
                placeholder="Choose receiving account"
                required
              />

            </div>
          </Field>
        ) : null}
        {paidEarly ? (
          <fieldset className="space-y-2 rounded-md border border-warning/40 bg-warning-soft/30 p-3 text-sm sm:col-span-2">
            <legend className="sr-only">Month for this payment</legend>
            <p>This bill is for {formatLeaseMonth(rentMonthStart, "long")}, but the money came earlier. Which month is it for?</p>
            <label className="flex items-center gap-2">
              <input type="radio" checked={!keepRealMonth} onChange={() => setKeepRealMonth(false)} />
              {formatLeaseMonth(rentMonthStart, "long")} (usual). Saved on the 1st, with the real day in the note.
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={keepRealMonth} onChange={() => setKeepRealMonth(true)} />
              {formatLeaseMonth(receivedDate, "long")}. Shows on that month&apos;s owner statement.
            </label>
            {keepRealMonth ? null : <input name="saveInRentMonth" type="hidden" value={rentMonthStart} />}
          </fieldset>
        ) : null}
        <Field label="Reference (optional)">
          <Input
            name="reference"
            placeholder="e.g. bank transfer · ABA 1234"
          />
        </Field>
        {invoice.collectionRoute === "through_ips" ? <NotClearField /> : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Use the date the {invoice.collectionRoute === "through_ips" ? "payment was received" : "owner collected the money"}. This sets the cash reporting month.
      </p>
      {invoice.collectionRoute === "through_ips" ? (
        <p className="text-xs text-muted-foreground">A receipt is prepared after saving.</p>
      ) : null}
      {invoice.collectionRoute === "through_ips" || outstandingLines.length > 1 ? (
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
            {invoice.collectionRoute === "through_ips" ? "How payment is applied" : "How payment is applied"}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs text-muted-foreground">Payments cover rent first, then other charges in invoice order.{outstandingLines.length > 1 ? " Enter amounts to change how this payment is split." : ""}</p>
            {outstandingLines.length > 1 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {outstandingLines.map((line) => (
                  <Field key={line.id} label={`${line.label} · ${formatMoneyDisplay(line.balanceDue).primary}`}>
                    <NumberInput name={`allocation:${line.id}`} placeholder="Leave blank to pay rent first" />
                  </Field>
                ))}
              </div>
            ) : null}
            {invoice.collectionRoute === "through_ips" ? (
              <p className="text-xs text-muted-foreground">
                If the PDF receipt fails, your payment stays saved. Try creating the receipt again.
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
      {invoice.collectionRoute === "direct_to_owner" ? (
        <p className="text-xs text-muted-foreground">
          This marks the invoice “Collected by owner” and does not add cash to
          the property account.
        </p>
      ) : null}
      {state.status === "error" && state.message ? (
        <p
          className="rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger"
          id={errorId}
          ref={errorRef}
          role="alert"
          tabIndex={-1}
        >
          {state.message}
        </p>
      ) : null}
      <FormFooter>
        {onChooseAnother ? (
          <Button type="button" disabled={pending} onClick={() => {
            if (dirty || state.status === "error") setConfirmInvoiceSwitch(true);
            else onChooseAnother();
          }}>Choose another</Button>
        ) : (
          <span />
        )}
        <span className="inline-flex" {...(!pending && !receivedDate ? blockedControl("payment_record", "required_field") : {})}>
          <SubmitButton disabled={!receivedDate} label={actionLabel} />
        </span>
      </FormFooter>
      <ConfirmationDialog
        cancelLabel="Keep editing"
        confirmLabel={pending ? undefined : "Discard changes"}
        description="Your changes will be lost when you choose another invoice."
        onCancel={() => setConfirmInvoiceSwitch(false)}
        onConfirm={(event) => {
          if (pending) { event.preventDefault(); return; }
          setConfirmInvoiceSwitch(false);
          onChooseAnother?.();
        }}
        open={confirmInvoiceSwitch}
        title="Discard unsaved changes?"
      />
    </FinancialForm>
  );
}

function useStableActionId(prefix: string) {
  const [id] = useState(() => `${prefix}-${globalThis.crypto.randomUUID()}`);
  return id;
}

function getDefaultReceivingAccountId(
  accounts: FinanceAccountOption[],
  propertyId: string,
) {
  const configuredAccountId = findConfiguredAccountId(
    accounts,
    "operating_bank",
    propertyId,
  );
  if (configuredAccountId) return configuredAccountId;
  const propertyAccounts = accounts.filter(
    (account) => account.propertyId === propertyId,
  );
  if (propertyAccounts.length === 1) return propertyAccounts[0]?.id;
  return accounts.length === 1 ? accounts[0]?.id : undefined;
}

function captureSafeUncontrolledValues(form: HTMLFormElement) {
  const values = new Map<string, string>();
  for (const entry of Array.from(form.elements)) {
    if (
      entry instanceof HTMLInputElement &&
      (entry.name === "reference" ||
        entry.name.startsWith("allocation:"))
    ) {
      values.set(entry.name, entry.value);
    }
  }
  return values;
}

function restoreSafeUncontrolledValues(
  form: HTMLFormElement | null,
  values: Map<string, string>,
) {
  if (!form) return;
  for (const [name, value] of values) {
    const control = form.elements.namedItem(name);
    if (control instanceof HTMLInputElement) control.value = value;
  }
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

function FormFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex items-center justify-between gap-2 border-t border-border bg-background px-4 py-3">
      {children}
    </div>
  );
}

function SubmitButton({ label, disabled }: { label: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button disabled={pending || disabled} type="submit" variant="default">
      {pending ? "Saving…" : label}
    </Button>
  );
}

function DefinitionRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="border-b border-border pb-3">
      {rows.map(([label, value]) => (
        <div
          className="grid grid-cols-[minmax(80px,0.35fr)_1fr] gap-3 py-1.5"
          key={label}
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words text-sm font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
