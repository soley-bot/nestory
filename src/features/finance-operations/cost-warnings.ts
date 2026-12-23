import type { SupabaseClient } from "@supabase/supabase-js";

import { formatCalendarDate } from "@/lib/dates/format";
import { formatMoney } from "@/lib/money/format";
import type { Database } from "@/types/database";

type CostLine = { amount: string; description: string; propertyId: string; unitId: string | null };
type SavedCost = { amount: number; date: string; propertyId: string; unitId: string | null };

const costReadLimit = 1000;

/** Words staff use for a balance that Nestory already carries into the next month. */
export function isCarriedBalance(text: string) {
  return /\bbalance\b|\bremaining expenses?\b/i.test(text)
    && /\b(last|previous) month\b|\bend of\b|\bcarr(y|ied)\b|\b(from|of) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text);
}

export function monthRange(day: string) {
  const [year, month] = day.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${day.slice(0, 7)}-01`, to: `${day.slice(0, 7)}-${lastDay}` };
}

/** Costs already saved in the month of a paid date: posted ones and ones waiting for review. */
export async function readMonthCosts(
  client: SupabaseClient<Database>, organizationId: string, day: string, propertyIds?: string[],
): Promise<SavedCost[] | null> {
  const { from, to } = monthRange(day);
  let posted = client.from("finance_expense_items").select("amount, paid_date, property_id, unit_id")
    .eq("organization_id", organizationId).gte("paid_date", from).lte("paid_date", to).is("archived_at", null);
  let waiting = client.from("expense_submissions").select("internal_cost_amount, expense_date, property_id, unit_id")
    .eq("organization_id", organizationId).gte("expense_date", from).lte("expense_date", to).eq("status", "submitted");
  if (propertyIds) {
    posted = posted.in("property_id", propertyIds);
    waiting = waiting.in("property_id", propertyIds);
  }
  const [postedRows, waitingRows] = await Promise.all([posted.limit(costReadLimit), waiting.limit(costReadLimit)]);
  if (postedRows.error || waitingRows.error) return null;
  if (postedRows.data.length >= costReadLimit || waitingRows.data.length >= costReadLimit) return null;
  return [
    ...postedRows.data.map((row) => ({ amount: Number(row.amount), date: row.paid_date ?? day, propertyId: row.property_id, unitId: row.unit_id })),
    ...waitingRows.data.map((row) => ({ amount: Number(row.internal_cost_amount), date: row.expense_date, propertyId: row.property_id, unitId: row.unit_id })),
  ];
}

/**
 * One plain warning for a new owner cost that would probably count twice, or
 * null. Staff can still save it, because two real costs can be the same.
 */
export async function findCostWarning(
  client: SupabaseClient<Database>, organizationId: string, day: string, lines: readonly CostLine[],
): Promise<string | null> {
  const carried = lines.find((line) => isCarriedBalance(line.description));
  if (carried) {
    return `"${carried.description}" looks like a balance from another month. Nestory already carries the balance to the next month, so this would count it twice.`;
  }
  const saved = await readMonthCosts(client, organizationId, day, [...new Set(lines.map((line) => line.propertyId))]);
  // The check is only a help. A failed read never stops staff from saving.
  for (const line of saved ? lines : []) {
    const cents = Math.round(Number(line.amount) * 100);
    const same = saved!.find((cost) => cost.propertyId === line.propertyId && cost.unitId === line.unitId && Math.round(cost.amount * 100) === cents);
    if (same) {
      return `A cost of ${formatMoney(Number(line.amount))} for the same unit is already in Nestory on ${formatCalendarDate(same.date)}. Check that this is not the same cost.`;
    }
  }
  return null;
}
