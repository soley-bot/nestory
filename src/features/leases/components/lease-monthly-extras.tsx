"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { RecordField, RecordForm } from "@/components/ui/record-form";
import type { LeaseMonthlyExtras as MonthlyExtras } from "@/features/leases/lease.types";
import { saveLeaseMonthlyExtrasAction, type LeaseMonthlyExtrasState } from "@/features/leases/monthly-extras-actions";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { formatMoney } from "@/lib/money/format";

export function LeaseMonthlyExtras({
  canChange,
  extras,
  leaseId,
}: {
  canChange: boolean;
  extras: MonthlyExtras;
  leaseId: string;
}) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");

  return (
    <section aria-labelledby="monthly-extras-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold" id="monthly-extras-heading">Parking and lowest fee</h2>
        {canChange && !editing ? (
          <Button onClick={() => { setMessage(""); setEditing(true); }} variant="outline">
            Change parking or lowest fee
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 max-w-xl">
          <MonthlyExtrasForm
            extras={extras}
            leaseId={leaseId}
            onClose={() => setEditing(false)}
            onSaved={(text) => { setMessage(text); setEditing(false); }}
          />
        </div>
      ) : (
        <dl className="mt-3 grid gap-3 border-y border-border py-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Parking each month</dt>
            <dd className="font-medium">
              {extras.monthlyParkingAmount === null ? "None" : formatMoney(extras.monthlyParkingAmount)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Lowest management fee</dt>
            <dd className="font-medium">
              {extras.minimumManagementFee === null ? "None" : formatMoney(extras.minimumManagementFee)}
            </dd>
          </div>
        </dl>
      )}
      {message ? <p className="mt-2 text-sm text-success" role="status">{message}</p> : null}
    </section>
  );
}

function MonthlyExtrasForm({
  extras,
  leaseId,
  onClose,
  onSaved,
}: {
  extras: MonthlyExtras;
  leaseId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const router = useRouter();
  const [parking, setParking] = useState(extras.monthlyParkingAmount?.toFixed(2) ?? "");
  const [minimum, setMinimum] = useState(extras.minimumManagementFee?.toFixed(2) ?? "");
  const [state, action, pending] = useActionState<LeaseMonthlyExtrasState, FormData>(saveLeaseMonthlyExtrasAction, {});
  useBlockedAction("lease_billing", state);
  useEffect(() => {
    if (state.status !== "success") return;
    router.refresh();
    onSaved(state.message ?? "Saved.");
  }, [onSaved, router, state]);

  return (
    <RecordForm
      action={action}
      ariaLabel="Change parking or lowest fee"
      onCancel={onClose}
      pending={pending}
      saveLabel="Save"
      savingLabel="Saving…"
      state={state}
    >
      <input name="leaseId" type="hidden" value={leaseId} />
      <p className="text-sm text-muted-foreground">
        These amounts are used on new monthly bills. Bills you already have stay the same. To change those too, use Change rent or parking. Leave a box empty if it is not used.
      </p>
      <RecordField label="Parking each month (USD)" name="monthlyParkingAmount">
        <NumberInput min="0" name="monthlyParkingAmount" onChange={(event) => setParking(event.target.value)} step="0.01" value={parking} />
      </RecordField>
      <RecordField label="Lowest management fee (USD)" name="minimumManagementFee">
        <NumberInput min="0" name="minimumManagementFee" onChange={(event) => setMinimum(event.target.value)} step="0.01" value={minimum} />
      </RecordField>
      <p className="text-sm text-muted-foreground">
        If the usual fee is lower than the lowest fee, the bill uses the lowest fee.
      </p>
    </RecordForm>
  );
}
