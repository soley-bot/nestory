import { createSupabaseServerClient } from "@/lib/db/server";

export type UnpaidOwnerMonthRow = {
  alreadyPaid: boolean;
  month: string;
  ownerLabel: string;
  ownerPersonId: string;
  propertyId: string;
  propertyLabel: string;
  unitLabels: string[];
};

/**
 * Old months with money for an owner and no payment to them, for "Check old payments
 * to owners". `null` means the check failed, so the page can say so instead of
 * looking as if nothing is left to check.
 */
export async function getUnpaidOwnerMonths(organizationId: string): Promise<UnpaidOwnerMonthRow[] | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("list_unpaid_owner_months", { p_organization_id: organizationId });
  if (error || !Array.isArray(data)) return null;
  return data.map((row) => ({
    alreadyPaid: row.answer === "already_paid",
    month: row.month_start.slice(0, 7),
    ownerLabel: row.owner_label,
    ownerPersonId: row.owner_person_id,
    propertyId: row.property_id,
    propertyLabel: row.property_label,
    unitLabels: row.unit_labels,
  }));
}
