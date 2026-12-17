import type { createSupabaseServerClient } from "@/lib/db/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Reversal and any required owner assignment must commit together. */
export async function reverseSettlement(client: Client, input: {
  organizationId: string;
  route: "through_ips" | "direct_to_owner";
  settlementId: string;
  reversalDate: string;
  reason: string;
  idempotencyKey: string;
}) {
  return client.rpc("reverse_rent_payment", {
    p_organization_id: input.organizationId,
    p_route: input.route,
    p_payment_id: input.settlementId,
    p_reversal_date: input.reversalDate,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });
}
