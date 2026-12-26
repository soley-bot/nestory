import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), permission: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }));

import { changeLeasePriceAction } from "./lease-price-action";

const leaseId = "00000000-0000-4000-8000-000000000001";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ fromMonth: "2026-11-01", idempotencyKey: "lease-price-test-1", leaseId, parking: "25", total: "700", ...values })) data.set(name, value);
  return data;
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.permission.mockResolvedValue({ organizationId: "org" });
  mocks.rpc.mockResolvedValue({ data: { billsChanged: 2 }, error: null });
});

it("sends the rent without the parking", async () => {
  expect(await changeLeasePriceAction({}, form({ changeRenewal: "on" }))).toMatchObject({ status: "success" });
  expect(mocks.permission).toHaveBeenCalledWith("leases.change_terms");
  expect(mocks.rpc).toHaveBeenCalledWith("change_lease_price", {
    p_change_renewal: true, p_from_month: "2026-11-01", p_idempotency_key: "lease-price-test-1", p_lease_id: leaseId,
    p_organization_id: "org", p_parking: 25, p_rent: 675,
  });
});

it("treats empty parking as none and leaves the renewal alone", async () => {
  await changeLeasePriceAction({}, form({ parking: "" }));
  expect(mocks.rpc.mock.calls[0]![1]).toMatchObject({ p_change_renewal: false, p_parking: 0, p_rent: 700 });
});

it.each([[{ parking: "700" }, /less than the total/], [{ total: "" }, /Enter the total/], [{ fromMonth: "2026-11-05" }, /Choose the month/]])(
  "does not save %o", async (values, message) => {
    const state = await changeLeasePriceAction({}, form(values as Record<string, string>));
    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(message) });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

it.each([
  ["lease_price_below_money_received", "23514", /already paid more than the new price/],
  ["lease_price_parking_already_billed", "23514", /parking on a bill the tenant already paid/],
  ["lease_price_month_too_late", "22023", /no later than next month/],
  ["payment_correction_forbidden", "42501", /Ask a finance admin/],
])("explains %s", async (message, code, expected) => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });
  expect(await changeLeasePriceAction({}, form({}))).toMatchObject({ status: "error", message: expect.stringMatching(expected) });
});
