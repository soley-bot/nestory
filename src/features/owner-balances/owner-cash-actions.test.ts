import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ operation: vi.fn(), correction: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceOperationContext: mocks.operation, requireFinanceCorrectionContext: mocks.correction }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }));
import { recordOwnerContributionAction, correctOwnerDistributionDateAction } from "./owner-cash-actions";
const propertyId = "00000000-0000-4000-8000-000000000001";
const ownerPersonId = "00000000-0000-4000-8000-000000000002";
const withdrawalId = "00000000-0000-4000-8000-000000000003";
const idle = { status: "idle" as const };
const values = { propertyId, ownerPersonId, withdrawalId, currency: "USD", amount: "123.4", eventDate: "2026-09-12", distributionDate: "2026-09-13", reason: "Date entered incorrectly", idempotencyKey: "owner-cash-test-0001" };
function form(overrides: Record<string, string> = {}) { const data = new FormData(); Object.entries({ ...values, ...overrides }).forEach(([key, value]) => data.set(key, value)); return data; }
describe("owner cash commands", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.operation.mockResolvedValue({ organizationId: "org" }); mocks.correction.mockResolvedValue({ organizationId: "org" }); mocks.rpc.mockResolvedValue({ data: { withdrawalId, reversalId: ownerPersonId, oldDate: "2026-09-12", newDate: values.distributionDate }, error: null }); });
  it("records exact contribution with server organization and selected scope", async () => {
    expect(await recordOwnerContributionAction(idle, form())).toEqual({
      status: "success", message: expect.stringMatching(/^Owner contribution of USD 123\.40 recorded for 12 Sept? 2026\.$/),
      activityHref: `/properties/${propertyId}/account?month=2026-09&activity=owner_cash&ownerPersonId=${ownerPersonId}`,
    });
    expect(mocks.operation).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("record_owner_contribution", { p_amount: "123.40", p_currency: "USD", p_event_date: values.eventDate, p_unit_id: undefined, p_idempotency_key: values.idempotencyKey, p_organization_id: "org", p_owner_person_id: ownerPersonId, p_property_id: propertyId, p_reason: values.reason });
    expect(mocks.revalidate).toHaveBeenCalledWith(`/properties/${propertyId}`, "layout");
  });
  it("records money from the owner for a month only and adds it to Not clear", async () => {
    const eventId = "00000000-0000-4000-8000-000000000004";
    mocks.rpc.mockResolvedValueOnce({ data: { owner_cash_event_id: eventId, status: "recorded" }, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: "flag-id", error: null });
    const result = await recordOwnerContributionAction(idle, form({ eventDate: "2026-09-01", dayUnknown: "1", notClear: "1", notClearNote: "Cash or bank?" }));
    expect(result).toMatchObject({ status: "success", message: "Owner contribution of USD 123.40 recorded for September 2026. Added to Not clear." });
    expect(mocks.rpc).toHaveBeenLastCalledWith("flag_finance_entry_not_clear", { p_day_unknown: true, p_note: "Cash or bank?", p_organization_id: "org", p_source_id: eventId, p_source_type: "owner_cash_event" });
  });
  it("keeps the contribution when the Not clear note cannot be saved", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { owner_cash_event_id: "00000000-0000-4000-8000-000000000004" }, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "nope" } });
    const result = await recordOwnerContributionAction(idle, form({ notClear: "1" }));
    expect(result.status).toBe("success");
    expect(result.message).toContain("could not add it to the Not clear list");
  });
  it("refuses a month-only contribution that is not on the 1st", async () => {
    expect(await recordOwnerContributionAction(idle, form({ dayUnknown: "1" }))).toEqual({ status: "error", message: "Choose the month. The entry is saved on the 1st of that month." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["2026-02-30", "2026-13-01", "2025-02-29", "no-date"])("rejects invalid real date %s before RPC", async date => {
    expect(await recordOwnerContributionAction(idle, form({ eventDate: date }))).toMatchObject({ status: "error" });
    expect(await correctOwnerDistributionDateAction(idle, form({ distributionDate: date }))).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["0", "-1", "1.001", "1e2"])("rejects invalid contribution amount %s", async amount => { expect(await recordOwnerContributionAction(idle, form({ amount }))).toMatchObject({ status: "error" }); expect(mocks.rpc).not.toHaveBeenCalled(); });
  it("corrects through the single audited command", async () => {
    expect(await correctOwnerDistributionDateAction(idle, form())).toMatchObject({ status: "success" });
    expect(mocks.correction).toHaveBeenCalledOnce();
    expect(mocks.operation).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("correct_owner_distribution_date", { p_organization_id: "org", p_withdrawal_id: withdrawalId, p_distribution_date: values.distributionDate, p_reason: values.reason, p_idempotency_key: values.idempotencyKey });
  });
  it("does not claim success for a malformed correction receipt", async () => {
    mocks.rpc.mockResolvedValue({ data: {}, error: null });
    expect(await correctOwnerDistributionDateAction(idle, form())).toMatchObject({ status: "error" });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each([["already_reversed", "already been reversed"], ["financial_month_locked", "closed"], ["privileged_email_step_up_required", "Check your email"]])("explains command error %s", async (code, text) => {
    mocks.rpc.mockResolvedValue({ error: { message: code } });
    expect((await correctOwnerDistributionDateAction(idle, form())).message).toContain(text);
  });
  it("treats an unchanged date as saved", async () => {
    mocks.rpc.mockResolvedValue({ error: { message: "owner_distribution_date_unchanged" } });
    expect(await correctOwnerDistributionDateAction(idle, form())).toEqual({
      message: "Nothing to change. It was already saved this way.", status: "success",
    });
  });
  it("does not write after permission rejection", async () => {
    mocks.correction.mockRejectedValue(new Error("Forbidden")); mocks.operation.mockRejectedValue(new Error("Forbidden"));
    await expect(correctOwnerDistributionDateAction(idle, form())).rejects.toThrow("Forbidden");
    await expect(recordOwnerContributionAction(idle, form())).rejects.toThrow("Forbidden");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("keeps database failures readable without exposing internal details", async () => {
    mocks.rpc.mockResolvedValue({ error: { message: "private SQL internals" } });
    const result = await correctOwnerDistributionDateAction(idle, form());
    expect(result.status).toBe("error"); expect(result.message).not.toContain("private SQL"); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("routes unknown and busy database errors through the shared plain messages", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "brand_new_guard_failed" } });
    const unknown = await recordOwnerContributionAction(idle, form());
    expect(unknown).toEqual({ status: "error", message: "This was not saved. Refresh the page, check the date and the owner, then try again." });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    expect((await recordOwnerContributionAction(idle, form())).message).toMatch(/busy/i);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "insufficient_authoritative_held_cash" } });
    const held = await correctOwnerDistributionDateAction(idle, form());
    expect(held.message).toBe("There is not enough owner money on this date. Check the amount and the date.");
    for (const result of [unknown, held]) expect(result.message).not.toMatch(/[a-z]+_[a-z_]+/);
  });
});
