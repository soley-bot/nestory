"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { FinancialDraftBoundary, FinancialForm, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { reportActionFailure, reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";
import { saveOwnerFunding } from "../owner-funding-action";
import type { TimingFunding, TimingScope } from "../payment-timing";

type Entry = TimingFunding["entries"][number];
type Props = {
  scope: TimingScope;
  funding: TimingFunding;
  entry?: Entry;
  onCancel: () => void;
  onSaved: (message: string) => void;
  onRecheck: () => void;
};

const dollars = (cents: number) => (cents / 100).toFixed(2);
export function OwnerFundingForm(props: Props) {
  const session = useFinancialWriteContext();
  if (!session || session.context.status !== "open" ||
    (session.context.enforced && props.scope.expectedGeneration === undefined)) {
    return <p role="alert">Reload the statement to check owner funds.</p>;
  }
  return <FinancialDraftBoundary expectedGeneration={props.scope.expectedGeneration}>
    <FundingDraft {...props} />
  </FinancialDraftBoundary>;
}

function FundingDraft({ funding, scope, entry, onCancel, onSaved, onRecheck }: Props) {
  const { getBusinessDateValue } = useBusinessDate();
  const amountField = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState(entry?.date ?? "");
  const [amount, setAmount] = useState(entry ? dollars(entry.amount) : "");
  const [unit, setUnit] = useState(entry?.unitId ?? "");
  const [reason, setReason] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const signature = JSON.stringify([entry?.id, amount, date, unit, reason.trim()]);
  const [result, submit, pending] = useActionState(async (_: unknown, data: FormData) => {
    // Reuse the key after an interrupted response. Editing a field starts a new intent.
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: "owner-funding-" + crypto.randomUUID() };
    }
    data.set("idempotencyKey", attempt.current.key);
    let response;
    try {
      response = await saveOwnerFunding(data);
    } catch {
      reportBlockedAttempt({ operation: "owner_cash", reason: "save_unconfirmed", stage: "save" });
      return { signature, saved: false, uncertain: true, message: "Recheck owner funds before trying again. We could not confirm the save." };
    }
    if (response.status === "success") onSaved(response.message);
    else reportActionFailure("owner_cash", response.message);
    return { signature, saved: response.status === "success", message: response.message,
      uncertain: response.status === "error" && response.uncertain };
  }, null);
  useEffect(() => { amountField.current?.querySelector("input")?.focus(); }, []);

  const duplicate = funding.entries.find(row => row.id !== entry?.id && row.date === date &&
    dollars(row.amount) === Number(amount).toFixed(2) && (!unit || !row.unitId || unit === row.unitId));
  const label = entry ? "Edit owner funds" : "Add owner funds";
  const changedAfterUnknownSave = result?.uncertain && result.signature !== signature;
  const issue = changedAfterUnknownSave ? "Recheck owner funds before changing this payment. The previous save may have gone through."
    : !/^(?:0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0
    ? "Enter the amount received, with up to two decimal places."
    : !date ? "Choose the day the owner paid."
    : date > getBusinessDateValue() ? "Choose today or an earlier date."
    : duplicate ? "Already recorded for this date. Cancel and edit that entry instead."
    : entry && entry.date === date && dollars(entry.amount) === Number(amount).toFixed(2) ? "Change the date or amount."
    : entry && reason.trim().length < 8 ? "Give a reason using at least 8 characters." : "";
  const [validate, setValidate] = useState(false);
  const error = (duplicate || validate || changedAfterUnknownSave) && issue ? issue : result?.signature === signature && !result.saved ? result.message : "";
  const month = scope.monthStart.slice(0, 7);
  return <FinancialForm aria-label={label} noValidate className="grid grid-cols-1 gap-3 rounded-lg border p-3"
    draftGuard={{ pending, saved: !!result?.saved }} action={submit} onSubmit={event => {
      if (issue || result?.saved || pending) {
        event.preventDefault();
        setValidate(true);
        if (issue) reportBlockedAttempt({ operation: "owner_cash", stage: "validation", reason: "invalid_field" });
      }
    }}>
    <input type="hidden" name="mode" value={entry ? "edit" : "add"} />
    <input type="hidden" name="propertyId" value={scope.propertyId} />
    <input type="hidden" name="ownerPersonId" value={scope.ownerPersonId} />
    {entry && <>
      <input type="hidden" name="originalId" value={entry.id} />
      <input type="hidden" name="originalDate" value={entry.date} />
      <input type="hidden" name="originalAmount" value={dollars(entry.amount)} />
    </>}
    <div>
      <h4 className="font-semibold">{label}</h4>
      <p className="text-muted-foreground">{entry
        ? `Replace the $${dollars(entry.amount)} received on ${formatDate(entry.date)}. The original stays in history.`
        : "Use the actual amount and date, even for a partial payment. Keep rent and tenant deposits separate."}</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid min-w-0 gap-1" ref={amountField}>
        <label className="grid min-w-0 gap-1">Amount received (USD)
          <NumberInput name="amount" currencyPaste required placeholder="0.00" value={amount}
            onChange={e => setAmount(e.target.value)} />
        </label>
      </div>
      <div className="grid min-w-0 gap-1">
        <span>Date received</span>
        <DatePickerField ariaLabel="Date received" name="date" required defaultValue={entry?.date ?? ""}
          initialMonth={month} onValueChange={setDate} />
      </div>
    </div>
    {date && !date.startsWith(month) && <p className="text-muted-foreground">
      This payment will appear in {formatLeaseMonth(date, "long")}.
    </p>}
    {!entry && funding.units.length > 0 && <div className="grid gap-1">
      <span>Unit</span>
      <SelectControl ariaLabel="Unit for owner funds" name="unitId" value={unit} onValueChange={setUnit}
        options={[{ value: "", label: "Whole property" }, ...funding.units.map(({ id, label }) => ({ value: id, label }))]} />
    </div>}
    <label className="grid gap-1">{entry ? "Reason for change" : "Note (optional)"}
      <Input name="reason" required={!!entry} value={reason} maxLength={500} onChange={e => setReason(e.target.value)}
        placeholder={entry ? "What was wrong? (8 characters or more)" : "Bank reference or receipt number"} />
    </label>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {result?.uncertain
        ? <Button type="button" variant="outline" onClick={onRecheck} disabled={pending}>Recheck owner funds</Button>
        : <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>Cancel</Button>}
      {!changedAfterUnknownSave && <Button type="submit" disabled={pending || !!result?.saved}>
        {pending ? "Saving…" : entry ? "Save changes" : "Save owner funds"}
      </Button>}
    </div>
  </FinancialForm>;
}
