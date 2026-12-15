import { describe, expect, it } from "vitest";
import { otherRentBillRoute, rentBillRouteError, rentBillRouteLabel, rentBillRouteSchema } from "./rent-bill-route";

const input = {
  invoiceId: "00000000-0000-4000-8000-000000000001",
  propertyId: "00000000-0000-4000-8000-000000000002",
  expectedRoute: "direct_to_owner",
  newRoute: "through_ips",
  reason: "IPS collects this rent",
  idempotencyKey: "rent-bill-route-test",
};

describe("rent bill route", () => {
  it("accepts a change to the other collector", () => {
    expect(rentBillRouteSchema.safeParse(input).success).toBe(true);
  });

  it("refuses the same collector, a short reason and an unknown route", () => {
    expect(rentBillRouteSchema.safeParse({ ...input, newRoute: "direct_to_owner" }).success).toBe(false);
    expect(rentBillRouteSchema.safeParse({ ...input, reason: "short" }).success).toBe(false);
    expect(rentBillRouteSchema.safeParse({ ...input, newRoute: "cash" }).success).toBe(false);
  });

  it("names the other collector with the company's own label", () => {
    expect(otherRentBillRoute("through_ips")).toBe("direct_to_owner");
    expect(otherRentBillRoute("direct_to_owner")).toBe("through_ips");
    expect(rentBillRouteLabel("through_ips", "IPS")).toBe("Collected by IPS");
    expect(rentBillRouteLabel("direct_to_owner", "IPS")).toBe("Collected by owner");
  });

  it.each([
    ["rent_bill_route_already_collected", /already recorded/],
    ["rent_bill_route_month_closed", /month is closed/],
    ["rent_bill_route_not_correctable", /cannot be changed/],
    ["rent_bill_route_sources_changed", /Refresh and try again/],
    ["privileged_email_step_up_required", /Verify your email/],
    ["finance_correction_forbidden", /do not have permission/],
    ["something else", /^This was not saved\./],
    [{ code: "57014", message: "canceling statement due to statement timeout" }, /busy/],
  ] as const)("explains %s in plain words", (code, expected) => {
    expect(rentBillRouteError(code)).toMatch(expected);
  });
});
