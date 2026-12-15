import { createSupabaseServerClient } from "@/lib/db/server";

export type NotClearEntry = {
  amount: number;
  bookedDate: string;
  dayUnknown: boolean;
  entryLabel: string;
  fixHref: string | null;
  id: string;
  note: string | null;
  propertyLabel: string;
  sourceType: "expense_transaction" | "tenant_invoice_payment";
  unitLabel: string | null;
};

/**
 * Open "Not clear" expenses and rent payments, unit first. Pass a property and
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
  return data.map((row) => ({
    amount: Number(row.amount ?? 0),
    bookedDate: row.booked_date,
    dayUnknown: row.day_unknown,
    entryLabel: row.entry_label,
    fixHref: notClearFixHref(row.source_type, row.open_id),
    id: row.id,
    note: row.note,
    propertyLabel: row.property_label,
    sourceType: row.source_type === "expense_transaction" ? "expense_transaction" : "tenant_invoice_payment",
    unitLabel: row.unit_label,
  }));
}

export function notClearFixHref(sourceType: string, openId: string | null) {
  if (!openId) return null;
  return sourceType === "expense_transaction"
    ? `/bills-expenses?sourceType=expense_submission&sourceId=${openId}`
    : `/rent-income?invoiceId=${openId}`;
}
