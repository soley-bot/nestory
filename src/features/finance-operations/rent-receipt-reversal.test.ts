import { describe, expect, it, vi } from "vitest";
import { reverseSettlement } from "./rent-receipt-reversal";

const input = { organizationId: "org", settlementId: "payment", reversalDate: "2026-10-15",
  reason: "Duplicate receipt", idempotencyKey: "one-key" };

describe("atomic reversal", () => {
  it.each(["through_ips", "direct_to_owner"] as const)("sends the %s reversal once", async route => {
    const rpc = vi.fn().mockResolvedValue({ data: "reversal", error: null });
    const client = { rpc } as unknown as Parameters<typeof reverseSettlement>[0];
    expect(await reverseSettlement(client, { ...input, route })).toEqual({ data: "reversal", error: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("reverse_rent_payment", {
      p_organization_id: "org", p_route: route, p_payment_id: "payment",
      p_reversal_date: "2026-10-15", p_reason: input.reason, p_idempotency_key: "one-key",
    });
  });

  it.each(["tenant_payment_owner_allocation_required", "owner_collection_owner_allocation_required",
    "owner_roster_missing", "financial_month_locked", "dependent_owner_cash"])("never assigns owner money after rejection %s", async message => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message } });
    const client = { rpc } as unknown as Parameters<typeof reverseSettlement>[0];
    expect(await reverseSettlement(client, { ...input, route: "through_ips" })).toMatchObject({ error: { message } });
    expect(rpc).toHaveBeenCalledOnce();
  });
});
