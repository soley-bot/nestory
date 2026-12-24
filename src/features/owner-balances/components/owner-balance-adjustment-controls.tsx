"use client";

import { ReasonButton } from "@/components/ui/reason-button";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FinancialForm, FinancialFormCancel } from "@/lib/finance/financial-write-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { SelectControl } from "@/components/ui/select-control";
import { Modal } from "@/components/ui/modal";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate } from "@/lib/dates/format";
import { previewBalanceChange } from "../owner-balance.money";
import {
  correctOwnerBalanceAdjustmentAction,
  recordOwnerBalanceAdjustmentAction,
  removeOwnerBalanceAdjustmentAction,
  type OwnerBalanceAdjustmentState,
} from "@/features/owner-balances/owner-balance-adjustment-actions";

type Scope = { propertyId: string; ownerPersonId: string; ownerLabel: string; selectedMonth: string; balance?: string };
type Existing = { adjustmentId: string; date: string; amount: string; reason: string };

const directionOptions = [
  { value: "add", label: "Add to balance (owner gets more)" },
  { value: "take", label: "Take from balance (owner gets less)" },
];

/** Super Admin only: "Adjust balance" next to "Record owner contribution". */
export function OwnerBalanceAdjustmentControl({ canAdjust, ...scope }: Scope & { canAdjust: boolean }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  if (!canAdjust) return null;
  return <>
    <Button type="button" size="sm" variant="outline" onClick={() => { setSaved(null); setOpen(true); }}>Adjust balance</Button>
    <Modal open={open} size="compact" onClose={() => setOpen(false)} title="Adjust owner balance"
      description="Use this when the owner balance is wrong and you know the right amount. It shows as its own line on the owner statement.">
      {open ? <AdjustmentForm scope={scope} onClose={() => setOpen(false)} onSuccess={message => { setSaved(message); setOpen(false); }} /> : null}
    </Modal>
    {saved ? <p role="status" className="basis-full text-sm text-success">{saved}</p> : null}
  </>;
}

/** Edit and Remove on one adjustment line. */
export function OwnerBalanceAdjustmentRowActions({ canAdjust, propertyId, existing }: { canAdjust: boolean; propertyId: string; existing: Existing }) {
  const [mode, setMode] = useState<"edit" | "remove" | null>(null);
  if (!canAdjust) return null;
  return <span className="mt-1 flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" onClick={() => setMode("edit")}>Edit</Button>
    <Button type="button" size="sm" variant="outline" onClick={() => setMode("remove")}>Remove</Button>
    <Modal open={mode !== null} size="compact" onClose={() => setMode(null)}
      title={mode === "remove" ? "Remove balance adjustment" : "Edit balance adjustment"}
      description={mode === "remove"
        ? "The adjustment stays in the history. The opposite amount is added on the same date, so the balance goes back."
        : "The old adjustment is removed on its date and the new one is added."}>
      {mode === "edit" ? <AdjustmentForm propertyId={propertyId} existing={existing} onClose={() => setMode(null)} onSuccess={() => setMode(null)} /> : null}
      {mode === "remove" ? <RemoveForm propertyId={propertyId} existing={existing} onClose={() => setMode(null)} /> : null}
    </Modal>
  </span>;
}

function AdjustmentForm({ scope, propertyId, existing, onClose, onSuccess }: {
  scope?: Scope; propertyId?: string; existing?: Existing; onClose: () => void; onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const { getBusinessDateValue } = useBusinessDate();
  const today = getBusinessDateValue();
  const month = existing?.date.slice(0, 7) ?? scope?.selectedMonth ?? today.slice(0, 7);
  const [adjustmentDate, setAdjustmentDate] = useState(existing?.date ?? (month === today.slice(0, 7) ? today : `${month}-01`));
  const [direction, setDirection] = useState(scope?.balance ? "balance" : existing?.amount.startsWith("-") ? "take" : existing ? "add" : "");
  const [amount, setAmount] = useState(scope?.balance ?? existing?.amount.replace(/^-/, "") ?? "");
  const target = direction === "balance";
  const sameMonth = adjustmentDate.slice(0, 7) === month;
  const preview = scope?.balance && sameMonth ? previewBalanceChange(scope.balance, amount, direction) : null;
  const [key] = useState(() => `owner-adjust-${globalThis.crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(existing ? correctOwnerBalanceAdjustmentAction : recordOwnerBalanceAdjustmentAction,
    { status: "idle" } as OwnerBalanceAdjustmentState);
  useEffect(() => { if (state.status === "success") { onSuccess(state.message ?? "Saved."); router.refresh(); } }, [state, onSuccess, router]);
  return <FinancialForm draftGuard={{ pending, saved: state.status === "success" }} action={action} onReset={event => event.preventDefault()}>
    <input name="propertyId" type="hidden" value={scope?.propertyId ?? propertyId} />
    <input name="idempotencyKey" type="hidden" value={key} />
    {existing ? <input name="adjustmentId" type="hidden" value={existing.adjustmentId} /> : <input name="ownerPersonId" type="hidden" value={scope?.ownerPersonId} />}
    <div className="space-y-4 p-4">
      {scope ? <dl className="flex flex-wrap gap-x-2 text-sm"><dt className="text-muted-foreground">Owner</dt><dd className="font-medium">{scope.ownerLabel}</dd></dl> : null}
      <label className="grid min-w-0 gap-1 text-sm">Change
        <SelectControl ariaLabel="Change" name={target ? undefined : "direction"} value={direction}
          onValueChange={next => {
            setDirection(next);
            if (next === "balance" || target) setAmount(next === "balance" ? scope?.balance ?? "" : "");
          }}
          options={[...(scope?.balance ? [{ value: "balance", label: "Edit the balance" }] : [{ value: "", label: "Choose" }]), ...directionOptions]} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-sm">{target ? "New balance (USD)" : "Amount (USD)"}
          <NumberInput currencyPaste aria-label={target ? "New balance (USD)" : "Amount (USD)"} name="amount"
            required placeholder="0.00" value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm">Date
          <DatePickerField ariaLabel="Date" name="adjustmentDate" defaultValue={adjustmentDate} initialMonth={month} onValueChange={setAdjustmentDate} required />
        </label>
      </div>
      {target ? <>
        <input type="hidden" name="direction" value="balance" />
        <input type="hidden" name="expectedBalance" value={scope?.balance} />
        <input type="hidden" name="balanceMonth" value={month} />
        <p className="text-xs text-muted-foreground">Current balance (USD) {scope?.balance}. Use a minus sign when the owner owes IPS.</p>
      </> : null}
      {preview ? <p aria-live="polite" className="text-sm font-medium tabular-nums">
        {preview.direction === "add" ? "Add" : "Take"} USD {preview.amount} · New balance (USD) {preview.result}
      </p> : target ? <p className="text-sm text-muted-foreground">
        {sameMonth ? "Enter a different balance with up to two decimal places." : "Choose a date in the selected month to edit this balance."}
      </p> : <p className="text-xs text-muted-foreground">Only the month must be right. If you do not know the day, use the 1st.</p>}
      <label className="grid gap-1 text-sm">Reason
        <Input aria-label="Reason" name="reason" required minLength={3} maxLength={500} defaultValue={existing?.reason}
          placeholder="For example: balance in the Excel file, end of October" />
      </label>
      <p className="text-xs text-muted-foreground">The owner sees this reason on the statement.</p>
      {state.status === "error" ? <p role="alert" className="text-sm text-destructive">{state.message}</p> : null}
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">
      <FinancialFormCancel variant="outline" onClick={onClose} disabled={pending}>Cancel</FinancialFormCancel>
      <ReasonButton type="submit" disabled={pending} reason={!pending && (!adjustmentDate ? "Choose a date." : target && !preview && "Enter the new balance.")}>{pending ? "Saving…" : existing ? "Save changes" : "Save adjustment"}</ReasonButton>
    </div>
  </FinancialForm>;
}

function RemoveForm({ propertyId, existing, onClose }: { propertyId: string; existing: Existing; onClose: () => void }) {
  const router = useRouter();
  const [key] = useState(() => `owner-adjust-remove-${globalThis.crypto.randomUUID()}`);
  const [state, action, pending] = useActionState(removeOwnerBalanceAdjustmentAction, { status: "idle" } as OwnerBalanceAdjustmentState);
  useEffect(() => { if (state.status === "success") { onClose(); router.refresh(); } }, [state, onClose, router]);
  const plain = existing.amount.replace(/^-/, "");
  return <FinancialForm draftGuard={{ pending, saved: state.status === "success" }} action={action} onReset={event => event.preventDefault()}>
    <input name="propertyId" type="hidden" value={propertyId} />
    <input name="adjustmentId" type="hidden" value={existing.adjustmentId} />
    <input name="idempotencyKey" type="hidden" value={key} />
    <div className="space-y-4 p-4">
      <dl className="grid grid-cols-2 gap-2 rounded-md border p-3 text-sm">
        <dt>Date</dt><dd>{formatDate(existing.date)}</dd>
        <dt>Change</dt><dd>{existing.amount.startsWith("-") ? `Take USD ${plain}` : `Add USD ${plain}`}</dd>
        <dt>Reason</dt><dd className="break-words">{existing.reason}</dd>
      </dl>
      <label className="grid gap-1 text-sm">Why remove it?
        <Input aria-label="Why remove it?" name="reason" required minLength={3} maxLength={500} />
      </label>
      {state.status === "error" ? <p role="alert" className="text-sm text-destructive">{state.message}</p> : null}
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">
      <FinancialFormCancel variant="outline" onClick={onClose} disabled={pending}>Cancel</FinancialFormCancel>
      <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Removing…" : "Remove adjustment"}</Button>
    </div>
  </FinancialForm>;
}
