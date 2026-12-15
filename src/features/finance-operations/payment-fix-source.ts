import type { createSupabaseServerClient } from "@/lib/db/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type OriginalPayment = {
  /** Account the money went into (company-collected rent only). */
  receivingAccountId: string | null;
  allocations: Array<{ lineId: string; amount: number }>;
};

/**
 * Read how the original payment was recorded, so a fix that only changes the
 * date or reference keeps the same account and the same charges paid.
 */
export async function loadOriginalPayment(client: Client, input: {
  organizationId: string;
  route: "through_ips" | "direct_to_owner";
  settlementId: string;
}): Promise<OriginalPayment | { error: string }> {
  const unreadable = { error: "We could not read the old payment. Refresh the page and try again." };
  if (input.route === "through_ips") {
    const payment = await client.from("tenant_invoice_payments").select("reconciliation_source_id")
      .eq("organization_id", input.organizationId).eq("id", input.settlementId).maybeSingle();
    if (payment.error || !payment.data) return unreadable;
    const links = await client.from("finance_account_source_links").select("account_id")
      .eq("organization_id", input.organizationId).eq("source_id", payment.data.reconciliation_source_id);
    const accountIds = [...new Set((links.data ?? []).map(link => link.account_id))];
    if (links.error || accountIds.length !== 1) {
      return { error: "We could not tell which account this payment went into. Use Remove, then Record payment with the right details." };
    }
    // A new payment can only go into an open account. Check before anything is cancelled.
    const [account, source] = await Promise.all([
      client.from("finance_accounts").select("archived_at")
        .eq("organization_id", input.organizationId).eq("id", accountIds[0]).maybeSingle(),
      client.from("financial_reconciliation_sources").select("archived_at")
        .eq("organization_id", input.organizationId).eq("id", payment.data.reconciliation_source_id).maybeSingle(),
    ]);
    if (account.error || source.error || !account.data || !source.data) return unreadable;
    if (account.data.archived_at || source.data.archived_at) {
      return { error: "The account this payment went into is closed. Use Remove, then Record payment into an open account." };
    }
    const allocations = await client.from("tenant_invoice_payment_allocations").select("invoice_line_id, amount, allocation_order")
      .eq("organization_id", input.organizationId).eq("payment_id", input.settlementId).is("reversal_of_allocation_id", null);
    if (allocations.error) return unreadable;
    return { receivingAccountId: accountIds[0], allocations: ordered(allocations.data ?? []) };
  }
  const allocations = await client.from("owner_collection_confirmation_allocations").select("invoice_line_id, amount, allocation_order")
    .eq("organization_id", input.organizationId).eq("confirmation_id", input.settlementId);
  if (allocations.error) return unreadable;
  return { receivingAccountId: null, allocations: ordered(allocations.data ?? []) };
}

function ordered(rows: Array<{ invoice_line_id: string; amount: number | string; allocation_order: number }>) {
  return [...rows].sort((a, b) => a.allocation_order - b.allocation_order)
    .map(row => ({ lineId: row.invoice_line_id, amount: Number(row.amount) }));
}

/**
 * Split the corrected amount across the same charges as before.
 * Same amount: same split. Lower: take the difference off the last charges.
 * Higher: no split, so the normal rule spreads it over charges that are still
 * open (rent first). Putting the extra on a charge that is already fully paid
 * would be refused after the old payment is cancelled.
 */
export function correctedAllocations(original: OriginalPayment["allocations"], amount: number) {
  const cents = (value: number) => Math.round(value * 100);
  const total = original.reduce((sum, row) => sum + cents(row.amount), 0);
  const target = cents(amount);
  if (original.length === 0) return [];
  if (target === total) return original.map(row => ({ lineId: row.lineId, amount: cents(row.amount) }));
  if (target > total) return [];
  if (original.length === 1) return [{ lineId: original[0].lineId, amount: target }];
  let remove = total - target;
  const result = original.map(row => ({ lineId: row.lineId, amount: cents(row.amount) }));
  for (let index = result.length - 1; index >= 0 && remove > 0; index -= 1) {
    const take = Math.min(result[index].amount, remove);
    result[index].amount -= take;
    remove -= take;
  }
  return result.filter(row => row.amount > 0);
}
