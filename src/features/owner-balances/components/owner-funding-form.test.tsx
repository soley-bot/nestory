// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";
import { PaymentTimingReview } from "./payment-timing-review";

const mock = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), refresh: vi.fn(), prepare: vi.fn() }));
vi.mock("../payment-timing-action", () => ({ readPaymentTiming: mock.read }));
vi.mock("../owner-funding-action", () => ({ saveOwnerFunding: mock.save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mock.refresh }) }));
vi.mock("@/features/reports/remediation-actions", () => ({ prepareReportDraftAction: mock.prepare }));
vi.mock("@/features/ledger/actions", () => ({ setLedgerPeriodLockAction: vi.fn() }));
vi.mock("../expense-deduction-action", () => ({ saveExpenseDeduction: vi.fn() }));

const context = { generation: 3, status: "open" as const, enforced: true, financial_start_date: "2026-10-01" };
const scope = { propertyId: "property", ownerPersonId: "owner", monthStart: "2026-10-01" };
const day = "2026-10-02";
const entry = { id: "saved", date: day, amount: 5000, reference: "Bank transfer", unitId: "a" };
const funding = { canEdit: true, canAdd: true, units: [{ id: "a", label: "Room 1" }], entries: [entry] };
const facts = {
  funding, receipts: [], cashByDate: { [day]: 5000 },
  charges: [{ id: "bill", lineId: "line", label: "Lighting", date: day, amount: 12525, canCorrect: true, kind: "expense" }],
};
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) }));
  mock.read.mockResolvedValue(facts);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
function setDate(value: string) {
  fireEvent.input(screen.getByRole("form").querySelector('input[name="date"]')!, { target: { value } });
}

async function open() {
  render(<FinancialWriteProvider organizationId="org" context={context}>
    <BusinessDateProvider businessDate="2026-12-17" serverTime="2026-12-17T03:00:00Z" timeZone="Asia/Phnom_Penh">
      <PaymentTimingReview {...scope} offerDraft />
    </BusinessDateProvider>
  </FinancialWriteProvider>);
  fireEvent.click(button("Review owner funds and deductions"));
  await screen.findByText("Owner funds are $75.25 short on 02 Oct 2026");
}

it("shows existing receipts, takes a partial payment once and rechecks the remaining gap without preparing a draft", async () => {
  await open();
  expect(screen.getByText(/Room 1 · Bank transfer/)).toBeTruthy();
  expect(screen.getByText(/If IPS paid first/)).toBeTruthy();
  fireEvent.click(button("Add owner funds"));
  expect(screen.queryByRole("button", { name: "Prepare draft" })).toBeNull();
  expect((screen.getByLabelText("Amount received (USD)") as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("combobox", { name: "Date received" }).textContent).toContain("Select date");
  change("Amount received (USD)", "$25.25");
  setDate("2026-10-01");
  let resolve!: (value: unknown) => void;
  mock.save.mockImplementation(() => new Promise(done => { resolve = done; }));
  mock.read.mockResolvedValue({ ...facts, cashByDate: { [day]: 7525 } });
  const form = screen.getByRole("form");
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());
  const data = mock.save.mock.calls[0][0];
  expect(Object.fromEntries(data)).toMatchObject({ propertyId: "property", ownerPersonId: "owner",
    amount: "25.25", date: "2026-10-01", mode: "add", [FINANCIAL_GENERATION_FIELD]: "3" });
  expect(data.has("originalId")).toBe(false);
  await act(async () => resolve({ status: "success", message: "Funds saved once." }));
  expect(await screen.findByText(/Owner funds are \$50.00 short/)).toBeTruthy();
  expect(mock.save).toHaveBeenCalledOnce();
  expect(mock.prepare).not.toHaveBeenCalled();
  expect(mock.refresh).toHaveBeenCalledOnce();
});

it("edits the original receipt and reuses the key if the response is lost", async () => {
  await open();
  fireEvent.click(button(/Edit owner funds/));
  expect((screen.getByLabelText("Amount received (USD)") as HTMLInputElement).value).toBe("50.00");
  expect(screen.queryByLabelText("Unit for owner funds")).toBeNull();
  setDate("2026-10-01");
  change("Amount received (USD)", "125.25");
  change("Reason for change", "Checked bank receipt");
  mock.save.mockRejectedValueOnce(new Error("network")).mockResolvedValue({ status: "success", message: "Changed once." });
  fireEvent.click(button("Save changes"));
  expect((await screen.findByRole("alert")).textContent).toContain("Recheck owner funds");
  expect(mock.save).toHaveBeenCalledOnce();
  expect(mock.read).toHaveBeenCalledOnce();
  expect((screen.getByLabelText("Amount received (USD)") as HTMLInputElement).value).toBe("125.25");
  mock.read.mockResolvedValue({ ...facts, cashByDate: { [day]: 12525 } });
  fireEvent.click(button("Save changes"));
  expect(await screen.findByText(/Posted funds cover/)).toBeTruthy();
  const [first, retry] = mock.save.mock.calls.map(([data]) => Object.fromEntries(data));
  expect(first).toMatchObject({ originalId: "saved", originalAmount: "50.00", originalDate: day,
    date: "2026-10-01", amount: "125.25", mode: "edit" });
  expect(first.idempotencyKey).toBeTruthy();
  expect(retry).toEqual(first);
  expect(mock.prepare).not.toHaveBeenCalled();
});

it("rechecks the active owner after an unknown save instead of sending a changed amount as a second payment", async () => {
  await open();
  fireEvent.click(button("Add owner funds"));
  change("Amount received (USD)", "25");
  setDate(day);
  mock.save.mockRejectedValueOnce(new Error("interrupted"));
  fireEvent.click(button("Save owner funds"));
  await screen.findByRole("alert");
  change("Amount received (USD)", "30");
  expect(screen.queryByRole("button", { name: "Save owner funds" })).toBeNull();
  fireEvent.submit(screen.getByRole("form"));
  expect(mock.save).toHaveBeenCalledOnce();
  fireEvent.click(button("Recheck owner funds"));
  await screen.findByRole("button", { name: "Add owner funds" });
  expect(mock.read).toHaveBeenCalledTimes(2);
  expect(mock.save).toHaveBeenCalledOnce();
});

it("points an exact duplicate to Edit, and never substitutes a missing date or a future date", async () => {
  await open();
  fireEvent.click(button("Add owner funds"));
  change("Amount received (USD)", "50");
  fireEvent.click(button("Save owner funds"));
  expect(screen.getByRole("alert").textContent).toContain("Choose the day");
  setDate("2026-12-20");
  fireEvent.click(button("Save owner funds"));
  expect(screen.getByRole("alert").textContent).toContain("earlier");
  setDate(day);
  fireEvent.click(button("Save owner funds"));
  expect(screen.getByRole("alert").textContent).toContain("Already recorded");
  expect(mock.save).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(button(/Edit owner funds/)).toBeTruthy();
});

it("keeps deductions available when the owner cash list fails to load", async () => {
  mock.read.mockResolvedValue({ ...facts, funding: undefined });
  await open();
  expect(screen.queryByRole("button", { name: "Add owner funds" })).toBeNull();
  expect(button(/Fix deduction for Lighting/)).toBeTruthy();
  expect(screen.getByText(/Could not check owner funds/)).toBeTruthy();
});

it("shows saved payments without offering writes to a reader", async () => {
  mock.read.mockResolvedValue({ ...facts, funding: { ...funding, canAdd: false, canEdit: false } });
  await open();
  expect(screen.getByText(/Bank transfer/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Add owner funds|Edit owner funds/ })).toBeNull();
});
