import { createSupabaseServerClient } from "@/lib/db/server";
import { moneyMoveLabel, type OwnerStatementMonth } from "./owner-statement-months";

export type OwnerStatementEntry = {
  amount: number;
  balanceEffect: number;
  carriedForward: boolean;
  date: string;
  id: string;
  kind: string;
  label: string;
  notClear: boolean;
  note: string | null;
  payee: string | null;
  /** What the owner reads. A cost shows its own name; reasons staff type stay inside. */
  printedLabel: string;
  unitLabel: string | null;
};

const MAX_ENTRIES = 500;
// Deposits and money that is not the owner's stay off the owner's statement.
const HIDDEN_KINDS = "(other_received,deposit_received,deposit_returned,deposit_kept,deposit_used)";

export async function getOwnerStatementMonths(organizationId: string, month: string): Promise<OwnerStatementMonth[]> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("get_owner_statement_months", {
    p_month: `${month}-01`,
    p_organization_id: organizationId,
  });
  if (error) throw new Error("Owner statements could not be loaded.");
  return (data ?? []).map((row) => ({
    carriedForwardCount: row.carried_forward_count,
    closingBalance: Number(row.closing_balance),
    costs: Number(row.costs),
    earlierOpenMonth: row.earlier_open_month?.slice(0, 7) ?? null,
    entryCount: row.entry_count,
    managementFee: Number(row.management_fee),
    notClearCount: row.not_clear_count,
    openingBalance: Number(row.opening_balance),
    otherChanges: Number(row.other_changes),
    ownerName: row.owner_name ?? "Owner",
    ownerPersonId: row.owner_person_id,
    paidLater: Number(row.paid_later),
    paidToOwner: Number(row.paid_to_owner),
    propertyId: row.property_id,
    propertyLabel: row.property_label,
    published: Boolean(row.published_at),
    rentCollected: Number(row.rent_collected),
    rentPaidToOwner: Number(row.rent_paid_to_owner),
    unitLabel: row.unit_label,
  }));
}

export async function getOwnerStatementEntries(
  organizationId: string,
  scope: { month: string; ownerPersonId: string; propertyId: string },
): Promise<{ entries: OwnerStatementEntry[]; more: boolean }> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client
    .from("owner_statement_moves")
    .select("unit_id, source_type, source_id, kind, happened_on, amount, owner_effect, note, payee, corrects_source_id, carried_forward, not_clear")
    .eq("organization_id", organizationId)
    .eq("property_id", scope.propertyId)
    .eq("owner_person_id", scope.ownerPersonId)
    .eq("currency", "USD")
    .eq("statement_month", `${scope.month}-01`)
    .not("kind", "in", HIDDEN_KINDS)
    .order("happened_on")
    .order("typed_at")
    .order("source_id")
    .limit(MAX_ENTRIES + 1);
  if (error) throw new Error("The entries of this statement could not be loaded.");
  const unitIds = [...new Set((data ?? []).flatMap((row) => row.unit_id ?? []))];
  const units = unitIds.length > 0
    ? await client.from("units").select("id, unit_number").eq("organization_id", organizationId).in("id", unitIds)
    : { data: [], error: null };
  if (units.error) throw new Error("The units of this statement could not be loaded.");
  const unitLabels = new Map((units.data ?? []).map((unit) => [unit.id, unit.unit_number]));
  return {
    entries: (data ?? []).slice(0, MAX_ENTRIES).map((row) => ({
      amount: Number(row.amount),
      balanceEffect: Number(row.owner_effect),
      carriedForward: Boolean(row.carried_forward),
      date: row.happened_on ?? "",
      id: `${row.source_type}:${row.source_id}:${row.kind}`,
      kind: row.kind ?? "",
      label: moneyMoveLabel(row.kind ?? "", Boolean(row.corrects_source_id)),
      notClear: Boolean(row.not_clear),
      note: [row.note, row.payee].filter(Boolean).join(" · ") || null,
      payee: row.payee,
      printedLabel: (row.kind === "cost" && row.source_type !== "expense_customer_adjustment" && row.note) || moneyMoveLabel(row.kind ?? "", Boolean(row.corrects_source_id)),
      unitLabel: unitLabels.get(row.unit_id ?? "") ?? null,
    })),
    more: (data ?? []).length > MAX_ENTRIES,
  };
}

/** The most that can be paid to this owner today. */
export async function getOwnerPayLimit(
  organizationId: string,
  scope: { ownerPersonId: string; propertyId: string; today: string },
): Promise<number> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("get_owner_available_withdrawal", {
    p_as_of_date: scope.today,
    p_currency: "USD",
    p_organization_id: organizationId,
    p_owner_person_id: scope.ownerPersonId,
    p_property_id: scope.propertyId,
  });
  // No amount means nothing can be paid now.
  const available = data && typeof data === "object" && !Array.isArray(data) ? Number(data.available_withdrawal ?? 0) : Number.NaN;
  if (error || !Number.isFinite(available)) throw new Error("The amount that can be paid to this owner could not be loaded.");
  return available;
}
