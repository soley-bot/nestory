"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { NumberInput } from "@/components/ui/number-input";
import { recordWithdrawalAction } from "@/features/finance-operations/actions";
import type { FinanceOperationsActionState } from "@/features/finance-operations/finance-operations.types";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatLeaseMonth } from "@/lib/dates/format";
import { FinancialForm, FinancialFormCancel, FinancialReportLink } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { publishOwnerMonthAction, type PublishOwnerMonthState } from "./actions";

type Scope = { month: string; ownerName: string; ownerPersonId: string; place: string; propertyId: string };
type FormProps = { onClose: () => void; onSaved: (message: string) => void };

export function PublishStatementControl(props: Scope & { closingBalance: number }) {
  return (
    <SavingDialog label="Publish statement" title={`Publish ${formatLeaseMonth(props.month, "long")}`}>
      {(form) => <PublishForm {...props} {...form} />}
    </SavingDialog>
  );
}

export function PayOwnerControl(props: Scope & { due: number; limit: number }) {
  return (
    <SavingDialog label="Pay owner" title="Pay owner">
      {(form) => <PayOwnerForm {...props} {...form} />}
    </SavingDialog>
  );
}

export function StatementDownloads({ query }: { query: string }) {
  return ([["pdf", "Download PDF"], ["xlsx", "Download Excel"]] as const).map(([format, label]) => (
    <Button asChild key={format} size="sm" variant="outline">
      <FinancialReportLink download href={`/api/reports/owner-month-statement?${query}&format=${format}`}>{label}</FinancialReportLink>
    </Button>
  ));
}

function SavingDialog({ children, label, title }: { children: (form: FormProps) => React.ReactNode; label: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState("");
  const router = useRouter();
  return (
    <>
      <Button onClick={() => { setSaved(""); setOpen(true); }} size="sm" type="button">{label}</Button>
      <Modal onClose={() => setOpen(false)} open={open} size="compact" title={title}>
        {open ? children({
          onClose: () => setOpen(false),
          onSaved: (message) => { setSaved(message); setOpen(false); router.refresh(); },
        }) : null}
      </Modal>
      {saved ? <p className="basis-full text-sm text-success" role="status">{saved}</p> : null}
    </>
  );
}

function PublishForm({ closingBalance, month, onClose, onSaved, ownerName, ownerPersonId, place, propertyId }: Scope & FormProps & { closingBalance: number }) {
  const [state, action, pending] = useActionState(publishOwnerMonthAction, { status: "idle" } as PublishOwnerMonthState);
  useBlockedAction("owner_statement", state);
  useEffect(() => { if (state.status === "success") onSaved(state.message ?? "Published."); }, [onSaved, state]);
  return (
    <FinancialForm action={action} draftGuard={{ pending, saved: state.status === "success" }}>
      <input name="propertyId" type="hidden" value={propertyId} />
      <input name="ownerPersonId" type="hidden" value={ownerPersonId} />
      <input name="month" type="hidden" value={month} />
      <input name="closingBalance" type="hidden" value={closingBalance.toFixed(2)} />
      <div className="space-y-3 p-4 text-sm">
        <Facts rows={[
          ["Unit", place], ["Owner", ownerName],
          [closingBalance < 0 ? "Owner owes IPS" : "Balance at month end", formatMoney(Math.abs(closingBalance))],
        ]} />
        <p>This statement will not change after you publish it. If you fix an entry later, the difference is counted in the next month.</p>
        {state.status === "error" ? <p className="text-destructive" role="alert">{state.message}</p> : null}
      </div>
      <Footer label={pending ? "Publishing" : "Publish statement"} onClose={onClose} pending={pending} />
    </FinancialForm>
  );
}

function PayOwnerForm({ due, limit, month, onClose, onSaved, ownerName, ownerPersonId, place, propertyId }: Scope & FormProps & { due: number; limit: number }) {
  const today = useBusinessDate().getBusinessDateValue();
  const [idempotencyKey] = useState(() => `owner-month-pay-${globalThis.crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(recordWithdrawalAction, {} as FinanceOperationsActionState);
  useBlockedAction("owner_cash", state);
  useEffect(() => { if (state.status === "success") onSaved(state.message ?? "Payment to owner recorded."); }, [onSaved, state]);
  const suggested = Math.min(due, limit);
  return (
    <FinancialForm action={action} draftGuard={{ pending, saved: state.status === "success" }} onReset={(event) => event.preventDefault()}>
      <input name="propertyId" type="hidden" value={propertyId} />
      <input name="ownerPersonId" type="hidden" value={ownerPersonId} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <div className="space-y-3 p-4 text-sm">
        <Facts rows={[
          ["Unit", place], ["Owner", ownerName],
          [`Left to pay for ${formatLeaseMonth(month, "long")}`, formatMoney(due)],
          ["Most you can pay now", formatMoney(limit)],
        ]} />
        {limit < due ? <p>Later costs or fees used some of this money, so you can pay less than the statement shows.</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">Amount (USD)
            <NumberInput aria-label="Amount (USD)" currencyPaste defaultValue={suggested > 0 ? suggested.toFixed(2) : ""} name="amount" placeholder="0.00" required />
          </label>
          <label className="grid min-w-0 gap-1">Payment date
            <DatePickerField ariaLabel="Payment date" defaultValue={today} name="withdrawalDate" required />
          </label>
        </div>
        <label className="grid gap-1">Bank reference
          <Input aria-label="Bank reference" defaultValue={`${formatLeaseMonth(month, "long")} statement`} maxLength={160} name="reference" required />
        </label>
        {state.status === "error" ? <p className="text-destructive" role="alert">{state.message}</p> : null}
      </div>
      <Footer label={pending ? "Saving" : "Pay owner"} onClose={onClose} pending={pending} />
    </FinancialForm>
  );
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      {rows.map(([label, value]) => (
        <div className="contents" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>
      ))}
    </dl>
  );
}

function Footer({ label, onClose, pending }: { label: string; onClose: () => void; pending: boolean }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">
      <FinancialFormCancel disabled={pending} onClick={onClose} variant="outline">Cancel</FinancialFormCancel>
      <Button disabled={pending} type="submit">{label}</Button>
    </div>
  );
}
