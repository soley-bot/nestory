import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const requireContext = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(async () => ({ rpc })));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: createClient }));
vi.mock("@/lib/auth/context", () => ({ requireSuperAdminContext: requireContext }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  correctOwnerBalanceAdjustmentAction,
  recordOwnerBalanceAdjustmentAction,
  removeOwnerBalanceAdjustmentAction,
} from "./owner-balance-adjustment-actions";

const org = "00000000-0000-4000-8000-000000000001";
const property = "11111111-1111-4111-8111-111111111111";
const owner = "22222222-2222-4222-8222-222222222222";
const adjustment = "33333333-3333-4333-8333-333333333333";
const idle = { status: "idle" as const };

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  rpc.mockReset(); requireContext.mockReset(); createClient.mockClear();
  requireContext.mockResolvedValue({ organizationId: org });
  rpc.mockResolvedValue({ data: { adjustment_id: adjustment }, error: null });
});

describe("owner balance adjustment actions", () => {
  it("submits signed targets through the checked command and reports a stale balance", async () => {
    const fields = { propertyId: property, ownerPersonId: owner, adjustmentDate: "2026-11-01", balanceMonth: "2026-11",
      amount: "-0.01", expectedBalance: "24.16", direction: "balance", reason: "Verified cost", idempotencyKey: "owner-adjust-target" };
    expect((await recordOwnerBalanceAdjustmentAction(idle, form(fields))).message).toContain("24.17 taken");
    expect(rpc).toHaveBeenCalledWith("record_owner_balance_target", expect.objectContaining({
      p_expected_balance: "24.16", p_target_balance: "-0.01", p_property_id: property, p_owner_person_id: owner,
    }));
    rpc.mockResolvedValueOnce({ error: { code: "40001", message: "owner_balance_target_stale" } });
    expect((await recordOwnerBalanceAdjustmentAction(idle, form({ ...fields, amount: "0" }))).message).toContain("balance changed");
    expect((await recordOwnerBalanceAdjustmentAction(idle, form({ ...fields, balanceMonth: "2026-10" }))).status).toBe("error");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("sends Take from balance as a negative exact amount", async () => {
    const result = await recordOwnerBalanceAdjustmentAction(idle, form({ propertyId: property, ownerPersonId: owner,
      adjustmentDate: "2026-10-01", amount: "1,250.5", direction: "take", reason: "Excel balance end of October", idempotencyKey: "owner-adjust-key-1" }));
    expect(result).toEqual({ status: "success", message: expect.stringContaining("taken from the owner balance") });
    expect(rpc).toHaveBeenCalledWith("record_owner_balance_adjustment", {
      p_organization_id: org, p_property_id: property, p_owner_person_id: owner, p_adjustment_date: "2026-10-01",
      p_signed_amount: "-1250.50", p_reason: "Excel balance end of October", p_idempotency_key: "owner-adjust-key-1",
    });
  });
  it("refuses a missing direction, zero or a short reason before calling the database", async () => {
    const base = { propertyId: property, ownerPersonId: owner, adjustmentDate: "2026-10-01", amount: "10", direction: "add", reason: "Fix", idempotencyKey: "owner-adjust-key-2" };
    expect(await recordOwnerBalanceAdjustmentAction(idle, form({ ...base, direction: "" }))).toMatchObject({ status: "error" });
    for (const amount of ["-10", "1,25", "10,0.00"]) {
      expect(await recordOwnerBalanceAdjustmentAction(idle, form({ ...base, amount }))).toMatchObject({ status: "error" });
    }
    expect(await recordOwnerBalanceAdjustmentAction(idle, form({ ...base, amount: "0" }))).toMatchObject({ status: "error", message: "Enter an amount greater than zero." });
    expect(await recordOwnerBalanceAdjustmentAction(idle, form({ ...base, reason: "x" }))).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("shows a plain message when the month is closed", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "55000", message: "owner_balance_adjustment_period_closed" } });
    const result = await recordOwnerBalanceAdjustmentAction(idle, form({ propertyId: property, ownerPersonId: owner,
      adjustmentDate: "2026-08-01", amount: "10", direction: "add", reason: "Old month", idempotencyKey: "owner-adjust-key-3" }));
    expect(result).toEqual({ status: "error", message: expect.stringContaining("This month is closed") });
  });
  it("edits with a new signed amount and removes with a reason", async () => {
    await correctOwnerBalanceAdjustmentAction(idle, form({ propertyId: property, adjustmentId: adjustment,
      adjustmentDate: "2026-11-01", amount: "75", direction: "add", reason: "Wrong amount", idempotencyKey: "owner-adjust-key-4" }));
    expect(rpc).toHaveBeenCalledWith("correct_owner_balance_adjustment", {
      p_organization_id: org, p_adjustment_id: adjustment, p_adjustment_date: "2026-11-01", p_signed_amount: "75.00",
      p_reason: "Wrong amount", p_idempotency_key: "owner-adjust-key-4",
    });
    const removed = await removeOwnerBalanceAdjustmentAction(idle, form({ propertyId: property, adjustmentId: adjustment,
      reason: "Entered twice", idempotencyKey: "owner-adjust-key-5" }));
    expect(removed).toMatchObject({ status: "success" });
    expect(rpc).toHaveBeenLastCalledWith("remove_owner_balance_adjustment", {
      p_organization_id: org, p_adjustment_id: adjustment, p_reason: "Entered twice", p_idempotency_key: "owner-adjust-key-5",
    });
  });
});
