import { ownerCashActivityHref } from "@/features/owner-balances/owner-account-view";
import { createSupabaseServerClient } from "@/lib/db/server";
import { NOT_CLEAR_SOURCE_TYPES, type NotClearSourceType } from "@/features/finance-operations/not-clear";

export type NotClearEntry = {
  amount: number;
  bookedDate: string;
  dayUnknown: boolean;
  entryLabel: string;
  fixHref: string | null;
  id: string;
  note: string | null;
  propertyLabel: string;
  sourceType: NotClearSourceType;
  unitLabel: string | null;
};

/**
 * Open "Not clear" money entries (expenses, rent payments, deposit activity
 * and owner money), unit first. Pass a property and
 * month to see only one owner statement's entries. A read failure shows no
 * list rather than breaking the page around it.
 */
export async function getNotClearEntries(
  organizationId: string,
  filter: { monthStart?: string; propertyId?: string } = {},
): Promise<NotClearEntry[]> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("list_open_finance_entry_flags", {
    p_organization_id: organizationId,
    ...(filter.propertyId ? { p_property_id: filter.propertyId } : {}),
    ...(filter.monthStart ? { p_month_start: filter.monthStart } : {}),
  });
  if (error || !Array.isArray(data)) return [];
  return data.flatMap((row) => {
    const sourceType = NOT_CLEAR_SOURCE_TYPES.find((type) => type === row.source_type);
    if (!sourceType) return [];
    return [{
    amount: Number(row.amount ?? 0),
    bookedDate: row.booked_date,
    dayUnknown: row.day_unknown,
    entryLabel: row.entry_label,
    fixHref: notClearFixHref(sourceType, row.open_id, row.property_id, row.booked_date),
    id: row.id,
    note: row.note,
    propertyLabel: row.property_label,
    sourceType,
    unitLabel: row.unit_label,
    }];
  });
}

/** Where "Fix" goes: the expense, the rent bill, the lease or the owner's account for that month. */
export function notClearFixHref(
  sourceType: NotClearSourceType,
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
  }
}
