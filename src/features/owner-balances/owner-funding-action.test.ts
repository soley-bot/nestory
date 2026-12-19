import { beforeEach, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";
import { saveOwnerFunding } from "./owner-funding-action";

const mock = vi.hoisted(() => ({ operate: vi.fn(), correct: vi.fn(), client: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mock.revalidate }));
vi.mock("@/lib/auth/context", () => ({
  requireFinanceOperationContext: mock.operate, requireFinanceCorrectionContext: mock.correct,
}));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: mock.client }));

const id = (n: number) => "80000000-0000-4000-8000-00000000000" + n;
const context = { organizationId: PILOT_ORGANIZATION_ID, capabilities: { canOperateFinance: true, canCorrectFinance: true } };
const edit = { mode: "edit", originalId: id(3), originalDate: "2026-10-07", originalAmount: "90", reason: "Checked bank receipt" };
const receipt = { originalId: id(3), replacementId: id(4), reversalId: id(5), newAmount: "100.05", newDate: "2026-10-01" };
function form(fields: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ mode: "add", propertyId: id(1), ownerPersonId: id(2), amount: "100.05",
    date: receipt.newDate, idempotencyKey: "fund-retry-1", [FINANCIAL_GENERATION_FIELD]: "3", ...fields })) data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.operate.mockResolvedValue(context);
  mock.correct.mockResolvedValue(context);
  mock.client.mockResolvedValue({ rpc: mock.rpc });
  mock.rpc.mockResolvedValue({ data: receipt, error: null });
});

it("records just one contribution on its real date and refreshes the reports", async () => {
  const data = form({ unitId: id(8) });
  mock.rpc.mockResolvedValue({ data: { owner_cash_event_id: id(3) }, error: null });
  expect(await saveOwnerFunding(data)).toMatchObject({ status: "success" });
  expect(mock.client).toHaveBeenCalledWith(data);
  expect(mock.correct).not.toHaveBeenCalled();
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("record_owner_contribution_checked", {
    p_organization_id: PILOT_ORGANIZATION_ID, p_property_id: id(1), p_owner_person_id: id(2),
    p_event_date: receipt.newDate, p_amount: 100.05, p_currency: "USD", p_unit_id: id(8),
    p_reason: "Money received from owner", p_idempotency_key: "fund-retry-1",
  });
  expect(mock.revalidate).toHaveBeenCalledWith("/balances");
  expect(mock.revalidate).toHaveBeenCalledWith("/reports");
});

it("corrects and backdates through a single call with original values and owner scope", async () => {
  expect(await saveOwnerFunding(form(edit))).toMatchObject({ status: "success" });
  expect(mock.correct).toHaveBeenCalledOnce();
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("correct_owner_contribution_for_review", {
    p_organization_id: PILOT_ORGANIZATION_ID, p_property_id: id(1), p_owner_person_id: id(2),
    p_cash_event_id: id(3), p_event_date: receipt.newDate, p_amount: 100.05,
    p_expected_event_date: edit.originalDate, p_expected_amount: 90, p_reason: edit.reason, p_idempotency_key: "fund-retry-1",
  });
});

it.each<Record<string, string>>([{ amount: "0" }, { amount: "1.005" }, { date: "2026-10-99" }, { originalId: id(3) },
  { ...edit, amount: "90.00", date: edit.originalDate }, { ...edit, unitId: id(6) },
  { organizationId: id(7) }])("refuses invalid or ambiguous data before writing (%j)", async fields => {
  expect((await saveOwnerFunding(form(fields))).status).toBe("error");
  expect(mock.rpc).not.toHaveBeenCalled();
});

it.each([{ ...context, organizationId: id(7) }, { ...context, capabilities: { canOperateFinance: false, canCorrectFinance: true } },
  { ...context, capabilities: { canOperateFinance: true, canCorrectFinance: false } }])("checks correction permissions and scope", async auth => {
  mock.correct.mockResolvedValue(auth);
  expect((await saveOwnerFunding(form(edit))).status).toBe("error");
  expect(mock.rpc).not.toHaveBeenCalled();
});

it.each([["owner_contribution_duplicate", "already recorded"], ["owner_contribution_changed", "Recheck"],
  ["owner_contribution_already_reversed", "Recheck"], ["owner_contribution_owner_period_closed", "closed"],
  ["dependent_owner_cash", "original is unchanged"], ["financial_generation_stale", "session"]])
("gives a next step after %s without retrying", async (message, expected) => {
  mock.rpc.mockResolvedValue({ error: { message } });
  const result = await saveOwnerFunding(form(edit));
  expect(result.status).toBe("error");
  expect(result.message).toContain(expected);
  expect(mock.rpc).toHaveBeenCalledOnce();
  expect(mock.revalidate).not.toHaveBeenCalled();
});

it.each([{ newDate: "2026-10-07" }, { newAmount: 90 }, { originalId: id(9) }, { reversalId: id(4) }])
("does not claim success for a contradictory receipt", async delta => {
  mock.rpc.mockResolvedValue({ data: { ...receipt, ...delta }, error: null });
  expect((await saveOwnerFunding(form(edit))).status).toBe("error");
  expect(mock.rpc).toHaveBeenCalledOnce();
});
