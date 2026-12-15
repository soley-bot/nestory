import type { createSupabaseServerClient } from "@/lib/db/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type RpcResult = { data: unknown; error: { message: string } | null };

export type SettlementRoute = "through_ips" | "direct_to_owner";

export const OWNER_ALLOCATION_REQUIRED = "tenant_payment_owner_allocation_required";
export const OWNER_COLLECTION_ALLOCATION_REQUIRED = "owner_collection_owner_allocation_required";

const SOURCE_TYPE: Record<SettlementRoute, string> = {
  through_ips: "tenant_rent_receipt",
  direct_to_owner: "owner_direct_rent_receipt",
};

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
}): Promise<RpcResult> {
  return reverseSettlement(client, {
    organizationId: input.organizationId,
    route: "through_ips",
    settlementId: input.paymentId,
    reversalDate: input.reversalDate,
    reason: input.reason,
    idempotencyKey: input.idempotencyKey,
  });
}

/**
 * Cancel a rent payment on either route. Rent the owner collected must also
 * be registered on the owner's account before the database will cancel it
 * ("owner_collection_owner_allocation_required"); register it first.
 */
export async function reverseSettlement(client: Client, input: {
  organizationId: string;
  route: SettlementRoute;
  settlementId: string;
  reversalDate: string;
  reason: string;
  idempotencyKey: string;
}): Promise<RpcResult> {
  const reverse = () => input.route === "through_ips"
    ? client.rpc("reverse_tenant_invoice_payment", {
        p_organization_id: input.organizationId,
        p_payment_id: input.settlementId,
        p_reversal_date: input.reversalDate,
        p_reason: input.reason,
        p_idempotency_key: input.idempotencyKey,
      })
    : client.rpc("reverse_owner_collection_confirmation", {
        p_organization_id: input.organizationId,
        p_confirmation_id: input.settlementId,
        p_reversal_date: input.reversalDate,
        p_reason: input.reason,
        p_idempotency_key: input.idempotencyKey,
      });
  const first = await reverse();
  const needsShare = input.route === "through_ips" ? OWNER_ALLOCATION_REQUIRED : OWNER_COLLECTION_ALLOCATION_REQUIRED;
  if (!first.error || first.error.message !== needsShare) return first;

  const shared = await shareSettlement(client, {
    organizationId: input.organizationId,
    route: input.route,
    settlementId: input.settlementId,
    idempotencyKey: input.idempotencyKey,
  });
  if (shared === "unreadable") return first;
  if (shared !== "ok") return shared;
  return reverse();
}

type SettlementAllocation = { id: string; lineId: string };

/**
 * The allocations the owner's account needs for one payment: the rent lines
 * of a company-collected payment, or every line of an owner collection.
 */
async function ownerAllocations(client: Client, organizationId: string, route: SettlementRoute, settlementId: string): Promise<SettlementAllocation[] | null> {
  const allocations = route === "through_ips"
    ? await client.from("tenant_invoice_payment_allocations")
        .select("id, invoice_line_id")
        .eq("organization_id", organizationId)
        .eq("payment_id", settlementId)
        .is("reversal_of_allocation_id", null)
    : await client.from("owner_collection_confirmation_allocations")
        .select("id, invoice_line_id")
        .eq("organization_id", organizationId)
        .eq("confirmation_id", settlementId)
        .is("reversal_of_allocation_id", null);
  if (allocations.error || !allocations.data?.length) return null;
  const rows = allocations.data.map(row => ({ id: row.id, lineId: row.invoice_line_id }));
  if (route === "direct_to_owner") return rows;
  const lines = await client.from("tenant_invoice_lines")
    .select("id, line_type")
    .eq("organization_id", organizationId)
    .in("id", rows.map(row => row.lineId));
  if (lines.error) return null;
  const rentLineIds = new Set((lines.data ?? []).filter(line => line.line_type === "rent").map(line => line.id));
  return rows.filter(row => rentLineIds.has(row.lineId));
}

async function ownerShares(client: Client, organizationId: string, route: SettlementRoute, allocationIds: string[]) {
  return client.from("owner_event_allocation_sets")
    .select("source_line_id, idempotency_key")
    .eq("organization_id", organizationId)
    .eq("source_type", SOURCE_TYPE[route])
    .is("reversal_of_allocation_set_id", null)
    .in("source_line_id", allocationIds);
}

/**
 * Share one payment out to the owner's account with the normal checked
 * command, skipping lines that are already shared. With lineIds, only the
 * allocations on those bill lines are shared.
 */
export async function shareSettlement(client: Client, input: {
  organizationId: string;
  route: SettlementRoute;
  settlementId: string;
  idempotencyKey: string;
  lineIds?: Set<string>;
}): Promise<"ok" | "unreadable" | RpcResult> {
  const all = await ownerAllocations(client, input.organizationId, input.route, input.settlementId);
  if (!all) return "unreadable";
  const allocations = input.lineIds ? all.filter(row => input.lineIds!.has(row.lineId)) : all;
  if (!allocations.length) return "ok";
  const shared = await ownerShares(client, input.organizationId, input.route, allocations.map(row => row.id));
  if (shared.error) return "unreadable";
  const alreadyShared = new Set((shared.data ?? []).map(row => row.source_line_id));
  for (const allocation of allocations.filter(row => !alreadyShared.has(row.id))) {
    const result = await client.rpc("allocate_owner_event", {
      p_organization_id: input.organizationId,
      p_source_type: SOURCE_TYPE[input.route],
      p_source_line_id: allocation.id,
      p_idempotency_key: `${input.idempotencyKey}:owner:${allocation.id}`,
    });
    if (result.error) return result;
  }
  return "ok";
}

/**
 * The bill lines of this payment that staff had already shared to the owner
 * before a fix. Shares the fix itself made (keys starting with autoKeyPrefix)
 * do not count: those only exist so the payment can be cancelled.
 */
export async function staffSharedLines(client: Client, input: {
  organizationId: string;
  route: SettlementRoute;
  settlementId: string;
  autoKeyPrefix: string;
}): Promise<Set<string> | null> {
  const allocations = await ownerAllocations(client, input.organizationId, input.route, input.settlementId);
  if (!allocations) return null;
  if (!allocations.length) return new Set();
  const shared = await ownerShares(client, input.organizationId, input.route, allocations.map(row => row.id));
  if (shared.error) return null;
  const staffShared = new Set((shared.data ?? [])
    .filter(row => !String(row.idempotency_key ?? "").startsWith(input.autoKeyPrefix))
    .map(row => row.source_line_id));
  return new Set(allocations.filter(row => staffShared.has(row.id)).map(row => row.lineId));
}
