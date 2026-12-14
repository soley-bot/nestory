import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/context", () => ({
  requireFinanceCorrectionContext: mocks.context,
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: mocks.rpc }),
}));

import { correctRentBillRouteAction } from "./rent-bill-route-actions";

const invoiceId = "00000000-0000-4000-8000-000000000001";
const propertyId = "00000000-0000-4000-8000-000000000002";

function form(overrides: Partial<Record<string, string>> = {}) {
  const data = new FormData();
  const values = {
    expectedRoute: "direct_to_owner",
    idempotencyKey: "rent-bill-route-test",
    invoiceId,
    newRoute: "through_ips",
    propertyId,
    reason: "IPS collects this rent",
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) data.set(key, value);
  }
  return data;
}

describe("correct who collects a rent bill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.context.mockResolvedValue({ organizationId: "org" });
  });

  it("sends one checked command and refreshes the rent screens", async () => {
    mocks.rpc.mockResolvedValue({
      data: { action: "collection_route", collection_route: "through_ips", invoice_id: invoiceId, previous_route: "direct_to_owner" },
      error: null,
    });

    const result = await correctRentBillRouteAction({}, form());

    expect(result).toEqual({ status: "success", message: "Saved. You can now record the payment on this bill." });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("correct_unpaid_rent_bill_collection_route", {
      p_expected_route: "direct_to_owner",
      p_idempotency_key: "rent-bill-route-test",
      p_invoice_id: invoiceId,
      p_new_route: "through_ips",
      p_organization_id: "org",
      p_reason: "IPS collects this rent",
    });
    expect(mocks.revalidate).toHaveBeenCalledWith(`/properties/${propertyId}`, "layout");
    expect(mocks.revalidate).toHaveBeenCalledWith("/rent-income", "layout");
  });

  it("tells staff the next step when the owner collects", async () => {
    mocks.rpc.mockResolvedValue({
      data: { collection_route: "direct_to_owner", invoice_id: invoiceId },
      error: null,
    });

    const result = await correctRentBillRouteAction({}, form({ expectedRoute: "through_ips", newRoute: "direct_to_owner" }));

    expect(result).toEqual({ status: "success", message: "Saved. You can now confirm that the owner received this rent." });
  });

  it("refuses bad input before any database call", async () => {
    const result = await correctRentBillRouteAction({}, form({ newRoute: "direct_to_owner" }));

    expect(result.status).toBe("error");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("explains a refusal from the database and refreshes nothing", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "rent_bill_route_already_collected" } });

    const result = await correctRentBillRouteAction({}, form());

    expect(result).toEqual({
      status: "error",
      message: "Money is already recorded on this bill. Reverse it first, then change who collects.",
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("does not report success when the answer is for another bill or route", async () => {
    mocks.rpc.mockResolvedValue({
      data: { collection_route: "direct_to_owner", invoice_id: invoiceId },
      error: null,
    });

    const result = await correctRentBillRouteAction({}, form());

    expect(result.status).toBe("error");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
