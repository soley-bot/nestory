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

  const allocations = await client.from("tenant_invoice_payment_allocations")
    .select("id, invoice_line_id")
    .eq("organization_id", input.organizationId)
    .eq("payment_id", input.paymentId)
    .is("reversal_of_allocation_id", null);
  if (allocations.error || !allocations.data?.length) return first;
  const lines = await client.from("tenant_invoice_lines")
    .select("id, line_type")
    .eq("organization_id", input.organizationId)
    .in("id", allocations.data.map(row => row.invoice_line_id));
  if (lines.error) return first;
  const rentLineIds = new Set((lines.data ?? []).filter(line => line.line_type === "rent").map(line => line.id));
  const rentAllocations = allocations.data.filter(row => rentLineIds.has(row.invoice_line_id));
  if (!rentAllocations.length) return first;
  // Share only the rent lines that are not shared yet.
  const shared = await client.from("owner_event_allocation_sets")
    .select("source_line_id")
    .eq("organization_id", input.organizationId)
    .eq("source_type", "tenant_rent_receipt")
    .in("source_line_id", rentAllocations.map(row => row.id));
  if (shared.error) return first;
  const alreadyShared = new Set((shared.data ?? []).map(row => row.source_line_id));
  for (const allocation of rentAllocations.filter(row => !alreadyShared.has(row.id))) {
    const result = await client.rpc("allocate_owner_event", {
      p_organization_id: input.organizationId,
      p_source_type: "tenant_rent_receipt",
      p_source_line_id: allocation.id,
      p_idempotency_key: `${input.idempotencyKey}:owner:${allocation.id}`,
    });
    if (result.error) return result;
  }
  return reverse();
}
