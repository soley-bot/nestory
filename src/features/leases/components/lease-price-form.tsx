"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { NumberInput } from "@/components/ui/number-input";
import { RecordField, RecordForm } from "@/components/ui/record-form";
import { SelectControl } from "@/components/ui/select-control";
import { changeLeasePriceAction, type LeasePriceState } from "@/features/leases/lease-price-action";
import { getLeasePriceMonths, splitLeasePrice } from "@/features/leases/lease-price";
import type { LeaseMonthlyExtras, LeaseSummary } from "@/features/leases/lease.types";
import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { formatMoney } from "@/lib/money/format";
import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";

export function LeasePriceModal({
  businessDate,
  closedMonths,
  extras,
  lease,
  onClose,
  onOtherChange,
  onSuccess,
}: {
  businessDate: string;
  closedMonths?: readonly string[];
  extras: LeaseMonthlyExtras;
  lease: LeaseSummary;
  onClose: () => void;
  onOtherChange: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<LeasePriceState, FormData>(changeLeasePriceAction, {});
  useBlockedAction("lease_billing", state);
  const [idempotencyKey] = useState(() => `lease-price:${lease.id}:${crypto.randomUUID()}`);
  const term = lease.terms.find((item) => item.status === "active");
  const renewal = lease.terms.find((item) => item.status === "upcoming" && term && item.startDate > term.endDate);
  const months = getLeasePriceMonths(lease.terms, businessDate, closedMonths);
  const thisMonth = `${businessDate.slice(0, 7)}-01`;
  const [fromMonth, setFromMonth] = useState(months.includes(thisMonth) ? thisMonth : months[0] ?? "");
  const [total, setTotal] = useState(((term?.rentAmount ?? 0) + (extras.monthlyParkingAmount ?? 0)).toFixed(2));
  const [parking, setParking] = useState(extras.monthlyParkingAmount?.toFixed(2) ?? "");
  const [changeRenewal, setChangeRenewal] = useState(false);
  const price = total.trim() ? splitLeasePrice(Number(total), Number(parking || 0)) : null;
  const bills = (extras.bills ?? []).filter((bill) => bill.month >= fromMonth);

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? "New price saved.");
    router.refresh();
  }, [onSuccess, router, state]);

  return (
    <Modal onClose={onClose} open title="Change rent or parking">
      <RecordForm
        action={action}
        ariaLabel="Change rent or parking"
        contentClassName="space-y-5 p-4"
        onCancel={onClose}
        pending={pending}
        saveLabel="Save new price"
        savingLabel="Saving…"
        state={state}
      >
        <input name="leaseId" type="hidden" value={lease.id} />
        <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
        <div className="border-l-2 border-foreground pl-3">
          <p className="font-medium text-foreground">{lease.propertyName} / {lease.unitLabel}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{lease.tenantName}</p>
        </div>
        <RecordField label="New price starts from" name="fromMonth" required>
          <SelectControl
            ariaLabel="New price starts from"
            name="fromMonth"
            onValueChange={setFromMonth}
            options={months.map((month) => ({ label: formatLeaseMonth(month, "long"), value: month }))}
            required
            value={fromMonth}
          />
        </RecordField>
        <div className="grid gap-4 sm:grid-cols-2">
          <RecordField label="Total the tenant pays each month (USD)" name="total" required>
            <NumberInput min="0" name="total" onChange={(event) => setTotal(event.target.value)} required step="0.01" value={total} />
          </RecordField>
          <RecordField label="Parking inside that total (USD)" name="parking">
            <NumberInput min="0" name="parking" onChange={(event) => setParking(event.target.value)} placeholder="No parking" step="0.01" value={parking} />
          </RecordField>
        </div>
        <div aria-live="polite" className="space-y-2 border-y border-border py-3 text-sm">
          {price ? (
            <p className="font-medium">
              Rent {formatMoney(price.rent)} + parking {formatMoney(price.parking)} = {formatMoney(price.rent + price.parking)} each month
            </p>
          ) : (
            <p className="text-destructive">The parking must be less than the total.</p>
          )}
          {bills.length ? (
            <div>
              <p>These bills change to the new price:</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {bills.map((bill) => (
                  <li key={bill.month}>{formatLeaseMonth(bill.month, "long")}, now {formatMoney(bill.total)}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-muted-foreground">Bills already made from this month change too. New bills use the new price.</p>
          )}
          <p className="text-muted-foreground">Payments already entered are kept. The management fee is worked out from the rent, not the parking.</p>
        </div>
        {renewal && price ? (
          <div className="space-y-1 text-sm">
            <label className="flex items-center gap-2 font-medium">
              <input checked={changeRenewal} name="changeRenewal" onChange={(event) => setChangeRenewal(event.target.checked)} type="checkbox" />
              Use this price for the renewal too
            </label>
            <p className="text-muted-foreground">
              Renewal from {formatCalendarDate(renewal.startDate)}: the tenant will pay{" "}
              {formatMoney((changeRenewal ? price.rent : renewal.rentAmount) + price.parking)} each month
              {" "}(rent {formatMoney(changeRenewal ? price.rent : renewal.rentAmount)} + parking {formatMoney(price.parking)}).
            </p>
          </div>
        ) : null}
        <Button className="h-auto px-0" onClick={onOtherChange} type="button" variant="link">
          Change the due day or start in the middle of a month instead
        </Button>
      </RecordForm>
    </Modal>
  );
}
