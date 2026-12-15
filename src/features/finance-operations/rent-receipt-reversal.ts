import type { createSupabaseServerClient } from "@/lib/db/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export const OWNER_ALLOCATION_REQUIRED = "tenant_payment_owner_allocation_required";

/**
 * Cancel a rent payment received by the company. Most rent payments are not
 * yet shared out to the owner, and the database refuses to cancel those
 * ("tenant_payment_owner_allocation_required"). In that case share the rent
 * lines out with the normal checked command first, then cancel. Both steps
 * are the same ones staff could do by hand in Owner accounts; the owner's
 * share is reversed together with the payment.
 */
export async function reverseRentReceipt(client: Client, input: {
  organizationId: string;
  paymentId: string;
  reversalDate: string;
  reason: string;
  idempotencyKey: string;
}): Promise<{ data: unknown; error: { message: string } | null }> {
  const reverse = () => client.rpc("reverse_tenant_invoice_payment", {
    p_organization_id: input.organizationId,
    p_payment_id: input.paymentId,
    p_reversal_date: input.reversalDate,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });
  const first = await reverse();
  if (!first.error || first.error.message !== OWNER_ALLOCATION_REQUIRED) return first;

  const shared = await shareRentReceipt(client, {
    organizationId: input.organizationId,
    paymentId: input.paymentId,
    idempotencyKey: input.idempotencyKey,
  });
  if (shared === "unreadable") return first;
  if (shared !== "ok") return shared;
  return reverse();
}

type RentAllocation = { id: string };

async function rentAllocations(client: Client, organizationId: string, paymentId: string): Promise<RentAllocation[] | null> {
  const allocations = await client.from("tenant_invoice_payment_allocations")
    .select("id, invoice_line_id")
    .eq("organization_id", organizationId)
    .eq("payment_id", paymentId)
    .is("reversal_of_allocation_id", null);
  if (allocations.error || !allocations.data?.length) return null;
  const lines = await client.from("tenant_invoice_lines")
    .select("id, line_type")
    .eq("organization_id", organizationId)
    .in("id", allocations.data.map(row => row.invoice_line_id));
  if (lines.error) return null;
  const rentLineIds = new Set((lines.data ?? []).filter(line => line.line_type === "rent").map(line => line.id));
  return allocations.data.filter(row => rentLineIds.has(row.invoice_line_id)).map(row => ({ id: row.id }));
}

async function ownerShares(client: Client, organizationId: string, allocationIds: string[]) {
  return client.from("owner_event_allocation_sets")
    .select("source_line_id, idempotency_key")
    .eq("organization_id", organizationId)
    .eq("source_type", "tenant_rent_receipt")
    .is("reversal_of_allocation_set_id", null)
    .in("source_line_id", allocationIds);
}

/**
 * Share the rent lines of one company-collected payment out to the owner, with
 * the normal checked command, skipping lines that are already shared.
 */
export async function shareRentReceipt(client: Client, input: {
  organizationId: string;
  paymentId: string;
  idempotencyKey: string;
}): Promise<"ok" | "unreadable" | { data: unknown; error: { message: string } | null }> {
  const allocations = await rentAllocations(client, input.organizationId, input.paymentId);
  if (!allocations) return "unreadable";
  if (!allocations.length) return "ok";
  const shared = await ownerShares(client, input.organizationId, allocations.map(row => row.id));
  if (shared.error) return "unreadable";
  const alreadyShared = new Set((shared.data ?? []).map(row => row.source_line_id));
  for (const allocation of allocations.filter(row => !alreadyShared.has(row.id))) {
    const result = await client.rpc("allocate_owner_event", {
      p_organization_id: input.organizationId,
      p_source_type: "tenant_rent_receipt",
      p_source_line_id: allocation.id,
      p_idempotency_key: `${input.idempotencyKey}:owner:${allocation.id}`,
    });
    if (result.error) return result;
  }
  return "ok";
}

/**
 * Whether staff had already shared this payment to the owner before a fix.
 * Shares that the fix itself made (keys starting with autoKeyPrefix) do not
 * count: those only exist so the payment can be cancelled.
 */
export async function wasRentReceiptShared(client: Client, input: {
  organizationId: string;
  paymentId: string;
  autoKeyPrefix: string;
}): Promise<boolean> {
  const allocations = await rentAllocations(client, input.organizationId, input.paymentId);
  if (!allocations?.length) return false;
  const shared = await ownerShares(client, input.organizationId, allocations.map(row => row.id));
  if (shared.error) return false;
  return (shared.data ?? []).some(row => !String(row.idempotency_key ?? "").startsWith(input.autoKeyPrefix));
}
