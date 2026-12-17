import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const requireContext = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(async () => ({ rpc })));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: createClient }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceOperationContext: requireContext }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { applyRetainedDepositCredit, previewRetainedDepositCredit } from "./retained-deposit-actions";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

const flagId = "11111111-1111-4111-8111-111111111111";
const fingerprint = "a".repeat(64);
beforeEach(() => {
  rpc.mockReset(); requireContext.mockReset(); createClient.mockClear();
  requireContext.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, permissionKeys: new Set(["leases.change_terms"]) });
});

describe("retained deposit owner credit", () => {
  it("previews the exact deposit before any posting", async () => {
    const preview = { owner_name: "Owner", owner_person_id: flagId, unit_label: "A1", amount: 500, event_date: "2026-10-15", currency: "USD", fingerprint };
    rpc.mockResolvedValue({ data: preview, error: null });
    expect(await previewRetainedDepositCredit(flagId)).toEqual({ status: "success", preview });
    expect(rpc).toHaveBeenCalledWith("preview_retained_deposit_credit", { p_organization_id: PILOT_ORGANIZATION_ID, p_flag_id: flagId });
  });
  it("does not call the RPC without the lease permission", async () => {
    requireContext.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, permissionKeys: new Set() });
    expect(await applyRetainedDepositCredit(flagId, fingerprint, new FormData())).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses a missing proof or a request outside Pilot", async () => {
    expect(await applyRetainedDepositCredit(flagId, "invalid", new FormData())).toMatchObject({ status: "error" });
    requireContext.mockResolvedValue({ organizationId: "another", permissionKeys: new Set(["leases.change_terms"]) });
    expect(await previewRetainedDepositCredit(flagId)).toMatchObject({ status: "error" });
    expect(await applyRetainedDepositCredit(flagId, fingerprint, new FormData())).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("warns about a possible duplicate before confirmation", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505" } });
    expect(await previewRetainedDepositCredit(flagId)).toMatchObject({ status: "error", message: expect.stringContaining("Possible duplicate") });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("shows a clear duplicate warning and does not claim success", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505" } });
    const formData = new FormData(); formData.set("__financialGeneration", "7");
    expect(await applyRetainedDepositCredit(flagId, fingerprint, formData)).toMatchObject({ status: "error", message: expect.stringContaining("already") });
    expect(rpc).toHaveBeenCalledWith("apply_retained_deposit_to_owner", {
      p_organization_id: PILOT_ORGANIZATION_ID, p_flag_id: flagId, p_fingerprint: fingerprint, p_verified: true,
    });
    expect(createClient).toHaveBeenCalledWith(formData);
    expect(formData.get("__financialGeneration")).toBe("7");
  });
});
