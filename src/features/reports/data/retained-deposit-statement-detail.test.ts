import { describe, expect, it, vi } from "vitest";
import { retainedDepositStatementDetail } from "./retained-deposit-statement-detail";
import { ownerStatementCash } from "./owner-statement-cash";
import { canonicalizeSignedOwnerOpeningAmount as money } from "@/features/owner-balances/owner-balance.money";

const org = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000002";
const owner = "00000000-0000-4000-8000-000000000003";
const event = "00000000-0000-4000-8000-000000000004";
const unit = "00000000-0000-4000-8000-000000000005";
const request = { organizationId: org, propertyId: property, ownerPersonId: owner, depositEventId: event, sourceFingerprint: "a".repeat(64) };
const finance = { properties: [{ id: property }], units: [{ id: unit, property_id: property, unit_number: "E1" }] };

describe("retained deposit statement credit", () => {
  it("resolves the verified unit through the checked reader", async () => {
    const rpc = vi.fn(async () => ({ data: { ...request, unitId: unit }, error: null }));
    expect(await retainedDepositStatementDetail({ rpc }, request, finance)).toEqual({ unit: "E1", unitId: unit, name: "", category: "Retained Deposit Credit" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("get_retained_deposit_owner_credit_statement_source", {
      p_organization_id: org, p_property_id: property, p_owner_person_id: owner,
      p_deposit_event_id: event, p_source_fingerprint: request.sourceFingerprint,
    });
  });
  it.each(["organizationId", "propertyId", "ownerPersonId", "depositEventId", "sourceFingerprint"])("rejects mismatched %s", async key => {
    const data = { ...request, unitId: unit, [key]: key === "sourceFingerprint" ? "b".repeat(64) : "00000000-0000-4000-8000-000000000099" };
    await expect(retainedDepositStatementDetail({ rpc: async () => ({ data, error: null }) }, request, finance)).rejects.toThrow("mismatch");
  });
  it("rejects unknown units and denied source access", async () => {
    const rpc = async () => ({ data: { ...request, unitId: unit }, error: null });
    await expect(retainedDepositStatementDetail({ rpc }, request, { ...finance, units: [] })).rejects.toThrow("unit is unavailable");
    await expect(retainedDepositStatementDetail({ rpc: async () => ({ data: null, error: "denied" }) }, request, finance)).rejects.toThrow("source is unavailable");
  });
  it("shows one owner credit while separately releasing deposit custody", () => {
    const source = { id: "citation", sourceType: "retained_deposit_owner_credit", sourceId: event, sourceLineId: event, sourceFingerprint: request.sourceFingerprint };
    const line = { id: "movement", lineKind: "movement" as const, lineNumber: 1, component: "ips_held_owner_cash" as const, businessDate: "2026-10-01", signedAmount: money("150.00"), description: "Retained deposit credit", sourceCount: 1, sources: [source] };
    const result = ownerStatementCash({ components: [
      { component: "ips_held_owner_cash", openingAmount: money("25.00"), closingAmount: money("175.00") },
      { component: "security_deposit_custody", openingAmount: money("150.00"), closingAmount: money("0.00") },
    ], lines: [line, { ...line, id: "custody", lineNumber: 2, component: "security_deposit_custody", signedAmount: money("-150.00") }] });
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]).toMatchObject({ type: "Retained deposit credit", cashInCents: 15000, cashOutCents: 0 });
    expect(result).toMatchObject({ closingCents: 17500, depositCents: 0, cashInCents: 15000 });
  });
});
