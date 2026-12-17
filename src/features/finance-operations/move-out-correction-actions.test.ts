import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), context: vi.fn(), client: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceOperationContext: mocks.context }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: mocks.client }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { correctPreopeningMoveOut } from "./move-out-correction-actions";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
const values = { flagId: "11111111-1111-4111-8111-111111111111", expectedDate: "2026-10-04", newDate: "2026-09-18", reason: "Confirmed by operations" };
beforeEach(() => { vi.clearAllMocks(); mocks.client.mockResolvedValue({ rpc: mocks.rpc }); mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, permissionKeys: new Set(["leases.close", "leases.change_terms", "finance.correct_records"]) }); mocks.rpc.mockResolvedValue({ data: values.flagId, error: null }); });
describe("move-out correction", () => {
  it("passes the exact expected date and captured financial generation", async () => {
    const intent = new FormData(); intent.set("__financialGeneration", "7");
    expect(await correctPreopeningMoveOut(values, intent)).toMatchObject({ status: "success" });
    expect(mocks.client).toHaveBeenCalledWith(intent);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("correct_preopening_move_out", { p_organization_id: PILOT_ORGANIZATION_ID, p_flag_id: values.flagId, p_expected_date: values.expectedDate, p_new_date: values.newDate, p_reason: values.reason });
    expect(mocks.revalidate).toHaveBeenCalledWith("/leases", "layout");
    expect(mocks.revalidate).toHaveBeenCalledWith("/balances", "layout");
  });
  it.each(["leases.close", "leases.change_terms", "finance.correct_records"])("requires %s at the server", async permission => {
    mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, permissionKeys: new Set(["leases.close", "leases.change_terms", "finance.correct_records"].filter(key => key !== permission)) });
    expect(await correctPreopeningMoveOut(values, new FormData())).toMatchObject({ status: "error" }); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("refuses another organization", async () => {
    mocks.context.mockResolvedValue({ organizationId: "other", permissionKeys: new Set(["leases.close", "leases.change_terms", "finance.correct_records"]) });
    expect(await correctPreopeningMoveOut(values, new FormData())).toMatchObject({ status: "error" }); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["2026-02-30", "2026-10-04", "2026-11-04", "bad"])("rejects invalid or non-earlier date %s", async newDate => {
    expect(await correctPreopeningMoveOut({ ...values, newDate }, new FormData())).toMatchObject({ status: "error" }); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["40001", "55000", "23514"])("keeps a failed %s result open", async code => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "Guard rejected" } });
    expect(await correctPreopeningMoveOut(values, new FormData())).toMatchObject({ status: "error" }); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("does not claim success without a returned correction identity", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await correctPreopeningMoveOut(values, new FormData())).toMatchObject({ status: "error" }); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
