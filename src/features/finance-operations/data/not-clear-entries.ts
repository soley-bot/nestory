import { unstable_rethrow } from "next/navigation";
import { ownerCashActivityHref } from "@/features/owner-balances/owner-account-view";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { NOT_CLEAR_SOURCE_TYPES, type NotClearSourceType } from "@/features/finance-operations/not-clear";

const NOT_CLEAR_REVIEW_SOURCE_TYPES = [
  "tenant_invoice_line",
  "tenant_invoice_correction",
  "lease_lifecycle_event",
  "owner_profile_question",
] as const;

type NotClearListedSourceType = NotClearSourceType | (typeof NOT_CLEAR_REVIEW_SOURCE_TYPES)[number];

export type NotClearEntry = {
  amount: number | null;
  bookedDate: string;
  dayUnknown: boolean;
  entryLabel: string;
  fixHref: string | null;
  id: string;
  note: string | null;
  propertyLabel: string;
  sourceType: NotClearListedSourceType;
  unitLabel: string | null;
  canApplyRetainedDeposit?: boolean;
  canCorrectMoveOut?: boolean;
};

/**
 * Open "Not clear" money entries and historical review questions, unit first.
 * Pass a property and
 * month to see only one owner statement's entries. A read failure shows no
 * list rather than breaking the page around it.
 */
export async function getNotClearEntries(
  organizationId: string,
  filter: { monthStart?: string; propertyId?: string } = {},
): Promise<NotClearEntry[]> {
  try {
    return await loadNotClearEntries(organizationId, filter);
  } catch (error) {
    unstable_rethrow(error);
    return [];
  }
}

/** Same list, but a failed read is an error instead of an empty list. */
export async function loadNotClearEntries(
  organizationId: string,
  filter: { monthStart?: string; propertyId?: string } = {},
): Promise<NotClearEntry[]> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("list_open_finance_entry_flags", {
    p_organization_id: organizationId,
    ...(filter.propertyId ? { p_property_id: filter.propertyId } : {}),
    ...(filter.monthStart ? { p_month_start: filter.monthStart } : {}),
  });
  if (error || !Array.isArray(data)) throw new Error("Could not load the Not clear entries.");
  return data.flatMap((row) => {
    const question = NOT_CLEAR_REVIEW_SOURCE_TYPES.find((type) => type === row.source_type);
    const sourceType = question ?? NOT_CLEAR_SOURCE_TYPES.find((type) => type === row.source_type);
    if (!sourceType) return [];
    return [{
      amount: question || row.amount == null ? null : Number(row.amount),
      bookedDate: row.booked_date,
      dayUnknown: question ? false : row.day_unknown,
      entryLabel: row.entry_label,
      fixHref: notClearFixHref(sourceType, row.open_id, row.property_id, row.booked_date),
      id: row.id,
      note: row.note,
      propertyLabel: row.property_label,
      sourceType,
      unitLabel: row.unit_label,
      canCorrectMoveOut: organizationId === PILOT_ORGANIZATION_ID && sourceType === "lease_lifecycle_event" && Boolean(row.unit_label),
      canApplyRetainedDeposit: organizationId === PILOT_ORGANIZATION_ID
        && sourceType === "lease_deposit_event" && row.entry_label === "Deposit kept"
        && row.day_unknown === false && Number(row.amount) > 0,
    }];
  });
}

/** Where "Fix" goes: the expense, the rent bill, the lease or the owner's account for that month. */
export function notClearFixHref(
  sourceType: NotClearListedSourceType,
  openId: string | null,
  propertyId: string,
  bookedDate: string,
) {
  if (!openId) return null;
  switch (sourceType) {
    case "expense_transaction":
      return `/bills-expenses?sourceType=expense_submission&sourceId=${openId}`;
    case "tenant_invoice_payment":
      return `/rent-income?invoiceId=${openId}`;
    case "lease_deposit_event":
      return `/leases/${encodeURIComponent(openId)}`;
    case "owner_cash_event":
    case "property_withdrawal":
      return ownerCashActivityHref(propertyId, bookedDate.slice(0, 7), openId);
    case "tenant_invoice_line":
    case "tenant_invoice_correction":
    case "lease_lifecycle_event":
    case "owner_profile_question":
      return null;
  }
}
