import type { createSupabaseServerClient } from "@/lib/db/server";
import { readReportSourceBatches, readReportSourceById } from "@/features/reports/data/report-source-completeness";
import { canonicalizeSignedOwnerOpeningAmount } from "./owner-balance.money";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
export type WaitingCost = { id: string; label: string; date: string; amountCents: number; unitId: string | null; unit?: string };
export type WaitingRow = { sourceType: string; sourceLineId: string; allocationState: string; eventDate: string; grossSignedAmount: string };

export const isWaitingCost = (row: Pick<WaitingRow, "allocationState" | "sourceType">) =>
  row.sourceType === "owner_paid_cost" && row.allocationState !== "allocated";

/** Names the owner costs that are saved but not in the owner statement yet. */
export async function nameWaitingCosts(
  client: Client, organizationId: string, propertyId: string, rows: readonly WaitingRow[],
): Promise<WaitingCost[]> {
  const waiting = new Map(rows.filter(isWaitingCost).map(row => [row.sourceLineId, row]));
  if (!waiting.size) return [];
  const costs = await readReportSourceBatches("Expense details", waiting.keys(), ids =>
    readReportSourceById("Expense details", (from, to) => client.from("ips_expense_responsibilities")
      .select("id,customer_label,finance_expense_items!inner(description,unit_id,units(unit_number))", { count: "exact" })
      .eq("organization_id", organizationId).eq("property_id", propertyId)
      .in("id", ids).order("id").range(from, to)), row => row.id);
  return costs.map(cost => {
    const row = waiting.get(cost.id)!;
    const expense = cost.finance_expense_items;
    return {
      id: cost.id, label: [...new Set([cost.customer_label, expense.description].map(text => text?.trim()).filter(Boolean))].join(": ") || "Expense", date: row.eventDate, unitId: expense.unit_id,
      unit: expense.units?.unit_number,
      amountCents: Math.abs(Number(canonicalizeSignedOwnerOpeningAmount(row.grossSignedAmount).replace(".", ""))),
    };
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Costs waiting between two days for one property, or for one unit of it. */
export async function getWaitingCosts(client: Client, scope: {
  organizationId: string; propertyId: string; unitId?: string; from: string; to: string;
}): Promise<WaitingCost[]> {
  const { data, error } = await client.rpc("get_owner_event_allocation_queue", {
    p_organization_id: scope.organizationId, p_property_id: scope.propertyId, p_currency: "USD",
    p_period_start: scope.from, p_period_end: scope.to,
  }).eq("source_type", "owner_paid_cost").neq("allocation_state", "allocated");
  if (error) throw new Error("Unable to check the owner statement for these costs.");
  const costs = await nameWaitingCosts(client, scope.organizationId, scope.propertyId, (data ?? []).map(row => ({
    allocationState: row.allocation_state, eventDate: row.event_date, grossSignedAmount: row.gross_signed_amount,
    sourceLineId: row.source_line_id, sourceType: row.source_type,
  })));
  return scope.unitId ? costs.filter(cost => cost.unitId === scope.unitId) : costs;
}
