import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { saveExpenseDeduction } from "./expense-deduction-action";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), client: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceCorrectionContext: mocks.auth }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: mocks.client }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));

const owner = "80000000-0000-4000-8000-000000000001";
const allocation = "80000000-0000-4000-8000-000000000002";
const property = "10000000-0000-4000-8000-000000000003";
const auth = { organizationId: PILOT_ORGANIZATION_ID, role: "super_admin", capabilities: { canOperateFinance: true } };
const record = { allocationId: allocation, ownerId: owner, amount: 85.25, date: null, replacementId: null,
  reversalId: "80000000-0000-4000-8000-000000000004" };
function form(extra: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ propertyId: property, ownerPersonId: owner, allocationId: allocation,
    originalDate: "2026-10-02", amountCents: "8525", reason: "Verified against the receipt", mode: "owed",
    idempotencyKey: "save-expense-one", ...extra })) data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue(auth);
  mocks.client.mockResolvedValue({ rpc: mocks.rpc });
});

describe("Expense deduction correction", () => {
  it("passes an explicit null only for an intentional IPS advance", async () => {
    const data = form();
    mocks.rpc.mockResolvedValue({ data: record, error: null });
    expect(await saveExpenseDeduction(data)).toMatchObject({ status: "success" });
    expect(mocks.client).toHaveBeenCalledWith(data);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("correct_pending_expense_deduction_date", expect.objectContaining({
      p_allocation_id: allocation, p_property_id: property, p_organization_id: PILOT_ORGANIZATION_ID,
      p_owner_person_id: owner, p_new_date: null, p_amount: 85.25, p_idempotency_key: "save-expense-one",
    }));
    expect(mocks.refresh).toHaveBeenCalledWith("/balances");
  });
  it("accepts only a matching dated result and never resubmits", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: record }).mockResolvedValueOnce({ data: { ...record,
      date: "2026-10-08", replacementId: "80000000-0000-4000-8000-000000000005" } });
    const data = form({ mode: "date", newDate: "2026-10-08" });
    expect((await saveExpenseDeduction(data)).status).toBe("error");
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect((await saveExpenseDeduction(data)).status).toBe("success");
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it("refuses a missing date, extra date, different month, invalid cents or unchanged date", async () => {
    for (const data of [form({ mode: "date" }), form({ newDate: "2026-10-08" }), form({ amountCents: "1.1" }),
      form({ mode: "date", newDate: "2026-11-03" }), form({ mode: "date", newDate: "2026-10-02" })]) {
      expect((await saveExpenseDeduction(data)).status).toBe("error");
    }
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it("requires an explicit carry and a date in the following month", async () => {
    for (const date of ["2026-10-03", "2026-12-01", "2026-09-01"]) {
      expect((await saveExpenseDeduction(form({ mode: "carry", newDate: date }))).status).toBe("error");
    }
    expect(mocks.client).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: { ...record, date: "2027-01-03", replacementId: "80000000-0000-4000-8000-000000000005" } });
    const carry = form({ originalDate: "2026-12-05", mode: "carry", newDate: "2027-01-03" });
    expect((await saveExpenseDeduction(carry)).status).toBe("success");
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it("blocks other organizations, roles and missing payment permissions", async () => {
    for (const change of [{ organizationId: "elsewhere" }, { role: "finance_member" }, { capabilities: { canOperateFinance: false } }]) {
      mocks.auth.mockResolvedValueOnce({ ...auth, ...change });
      expect((await saveExpenseDeduction(form())).status).toBe("error");
    }
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it("keeps an underfunded save as an error and does not fall back to owed", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: "insufficient_authoritative_held_cash" } });
    const result = await saveExpenseDeduction(form({ mode: "date", newDate: "2026-10-03" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("not enough owner money") });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
