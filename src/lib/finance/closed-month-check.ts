import { FINANCE_MONTH_CLOSED_MESSAGE } from "@/lib/finance/finance-error-catalog";
import type { DatabaseErrorLike } from "@/lib/finance/finance-error-message";
import { normalizeFinanceError } from "@/lib/finance/finance-error-message";

type LockReader = {
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/**
 * Some owner-money checks in the database run before the closed-month check. When one of
 * those fails, staff would see "owner money used later" for a date in a closed month, and
 * moving the date would not help. This read-only check finds that case so the screen can
 * say the month is closed instead. It never allows anything; the database still decides.
 */
const OWNER_CASH_ORDER_TOKENS = [
  "backdated_owner_cash_consumer",
  "insufficient_authoritative_held_cash",
  "owner_distribution_would_underfund_owner_cash",
];

export function isOwnerCashOrderError(error: DatabaseErrorLike) {
  const normalized = normalizeFinanceError(error);
  return OWNER_CASH_ORDER_TOKENS.some(token => normalized.token === token || normalized.text.includes(token));
}

export async function closedMonthMessageFor(
  supabase: LockReader,
  { date, organizationId, propertyId }: { date: string; organizationId: string; propertyId: string },
): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  try {
    const property = await supabase.from("properties").select("branch_id")
      .eq("organization_id", organizationId).eq("id", propertyId).maybeSingle();
    const branchId: string | null = property?.data?.branch_id ?? null;
    const locks = await supabase.from("financial_month_locks").select("branch_id")
      .eq("organization_id", organizationId).eq("month_start", `${date.slice(0, 7)}-01`).eq("is_locked", true);
    if (locks?.error || !Array.isArray(locks?.data)) return null;
    const closed = locks.data.some((lock: { branch_id: string | null }) =>
      lock.branch_id === null || branchId === null || lock.branch_id === branchId);
    return closed ? FINANCE_MONTH_CLOSED_MESSAGE : null;
  } catch {
    return null;
  }
}
