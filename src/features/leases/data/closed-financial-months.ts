import { createSupabaseServerClient } from "@/lib/db/server";
import { readAllRows } from "@/lib/db/read-all-rows";

/**
 * Months ("YYYY-MM") that are closed for any branch. The database refuses a
 * deposit change dated in any closed month, so the screen uses this list to
 * explain that before staff press a button. If the list cannot be read the
 * screen shows no hint and the database still guards the write.
 */
export async function getClosedFinancialMonths(organizationId: string): Promise<string[]> {
  const supabase = await createSupabaseServerClient();
  const result = await readAllRows<{ id: string; month_start: string }>((from, to) => supabase
    .from("financial_month_locks")
    .select("id, month_start")
    .eq("organization_id", organizationId)
    .eq("is_locked", true)
    .order("month_start", { ascending: false })
    .order("id")
    .range(from, to));
  if (result.error || !result.data) return [];
  return [...new Set(result.data.map((row) => row.month_start.slice(0, 7)))];
}
