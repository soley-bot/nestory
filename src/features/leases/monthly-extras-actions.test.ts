import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requirePermission: vi.fn(async () => ({ organizationId: "organization-1" })) }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: vi.fn(async () => ({ rpc: mocks.rpc })) }));

import { saveLeaseMonthlyExtrasAction } from "./monthly-extras-actions";

const leaseId = "00000000-0000-4000-8000-000000000001";
const form = (parking: string, minimum: string) => {
  const data = new FormData();
  data.set("leaseId", leaseId);
  data.set("monthlyParkingAmount", parking);
  data.set("minimumManagementFee", minimum);
  return data;
};
beforeEach(() => vi.clearAllMocks());

it("saves both amounts and treats an empty box as not used", async () => {
  mocks.rpc.mockResolvedValue({ data: leaseId, error: null });
  expect((await saveLeaseMonthlyExtrasAction({}, form("25", ""))).status).toBe("success");
  expect(mocks.rpc).toHaveBeenCalledWith("set_lease_monthly_extras", {
    p_lease_id: leaseId, p_minimum_management_fee: 0, p_monthly_parking_amount: 25, p_organization_id: "organization-1",
  });
});

it("refuses a wrong amount before saving", async () => {
  expect((await saveLeaseMonthlyExtrasAction({}, form("-5", ""))).status).toBe("error");
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("explains an ended lease in plain words", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "55000", message: "lease_monthly_extras_active_lease_required" } });
  expect((await saveLeaseMonthlyExtrasAction({}, form("25", "50"))).message).toBe("This lease has ended, so it makes no new bills.");
});
