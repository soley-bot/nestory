// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaymentTimingReview } from "./payment-timing-review";

const blocked = vi.hoisted(() => vi.fn());
vi.mock("@/lib/observability/blocked-attempt-client", async original => ({
  ...await original<typeof import("@/lib/observability/blocked-attempt-client")>(),
  reportBlockedAttempt: blocked,
}));

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), read: vi.fn(), prepare: vi.fn(), paused: false }));
vi.mock("@/features/reports/remediation-actions", () => ({ prepareReportDraftAction: mocks.prepare }));
vi.mock("@/features/ledger/actions", () => ({ setLedgerPeriodLockAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("../payment-timing-action", () => ({ readPaymentTiming: mocks.read }));
vi.mock("@/lib/finance/financial-write-provider", async original => ({
  ...await original<typeof import("@/lib/finance/financial-write-provider")>(),
  useFinancialWriteContext: () => ({ context: { generation: 3, status: "open" }, invalid: mocks.paused, temporarilyUnavailable: mocks.paused }),
}));
vi.mock("./expense-deduction-form", () => ({
  ExpenseDeductionForm: ({ charge, onSaved, suggestedDate }: { charge: { label: string }; onSaved: (s: string) => void; suggestedDate?: string }) =>
    <button data-rent-date={suggestedDate} onClick={() => onSaved("Saved once")}>Confirm {charge.label}</button>,
}));

const scope = { monthStart: "2026-10-01", propertyId: "building", ownerPersonId: "person" };
const bill = { id: "a", lineId: "original", date: "2026-10-02", amount: 8000, kind: "expense",
  label: "Repair", unit: "Unit 3", expenseDate: "2026-10-02", canCorrect: true };
const facts = { charges: [bill, { ...bill, label: "Cleaning", id: "b", lineId: "second", amount: 9300 }],
  receipts: [{ invoiceId: "later", amount: 60000, kind: "rent", assigned: true, date: "2026-10-06" }],
  cashByDate: { "2026-10-02": 0 } };
const open = () => fireEvent.click(screen.getByRole("button", { name: "Review owner funds and deductions" }));
afterEach(() => { cleanup(); vi.resetAllMocks(); mocks.paused = false; });

it("does not report a failed automatic refresh after a successful deduction", async () => {
  mocks.read.mockResolvedValueOnce(facts).mockRejectedValueOnce(new Error("offline"));
  render(<PaymentTimingReview {...scope} />);
  expect(blocked).not.toHaveBeenCalled();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Fix deduction for Repair/ }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Repair" }));
  await screen.findByRole("alert");
  expect(blocked).not.toHaveBeenCalled();
});

describe("Review owner funds and deductions", () => {
  it("lists carried bills while the prior month is open without predicting a shortfall or offering a second deduction", async () => {
    const charges = [4500, 9700].map((amount, i) => ({ ...bill, amount, id: String(i), lineId: "earlier-" + i,
      label: "Prior bill " + i, expenseDate: "2026-10-22", date: "2026-11-01", canCorrect: false }));
    mocks.read.mockResolvedValue({ charges, receipts: [], cashByDate: { "2026-11-01": 0 } });
    render(<PaymentTimingReview {...scope} monthStart="2026-11-01" earlierMonthPending />);
    open();
    expect((await screen.findByRole("link", { name: "Prior bill 0" })).getAttribute("href")).toContain("sourceId=earlier-0");
    expect(screen.getByText("$45.00")).toBeTruthy();
    expect(screen.getByText("$97.00")).toBeTruthy();
    expect(screen.getByText(/opening balance/i)).toBeTruthy();
    expect(screen.queryByText(/short|funds cover|available for/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Fix deduction|Prepare draft/ })).toBeNull();
  });
  it("keeps eligible same-month edits accessible but stops suggesting dates while the opening balance can change", async () => {
    mocks.read.mockResolvedValue({ ...facts, receipts: [{ ...facts.receipts[0], unit: bill.unit }] });
    render(<PaymentTimingReview {...scope} earlierMonthPending />);
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Fix deduction for Repair/ }));
    expect(screen.getByRole("button", { name: "Confirm Repair" }).getAttribute("data-rent-date")).toBeNull();
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("opens the matching expense review after a shortfall without retrying a financial command", async () => {
    mocks.prepare.mockResolvedValue({ status: "error", message: "Insufficient funds", nextStep: "reviewDeductions" });
    mocks.read.mockResolvedValue({ ...facts, receipts: [{ ...facts.receipts[0], unit: bill.unit }] });
    const page = render(<PaymentTimingReview {...scope} offerDraft />);
    fireEvent.click(screen.getByRole("button", { name: "Prepare draft" }));
    fireEvent.click(await screen.findByRole("button", { name: /Fix deduction for Repair/ }));
    expect(screen.queryByText("Insufficient funds")).toBeNull();
    const edit = screen.getByRole("button", { name: "Confirm Repair" });
    expect(edit.getAttribute("data-rent-date")).toBe("2026-10-06");
    mocks.paused = true;
    page.rerender(<PaymentTimingReview {...scope} offerDraft />);
    expect(screen.queryByRole("button", { name: "Confirm Repair" })).toBeNull();
    mocks.paused = false;
    page.rerender(<PaymentTimingReview {...scope} offerDraft />);
    expect(screen.getByRole("button", { name: "Confirm Repair" })).toBe(edit);
    expect(mocks.prepare).toHaveBeenCalledOnce();
    expect(mocks.read).toHaveBeenCalledOnce();
  });
  it("does not open the editor on a different draft error", async () => {
    mocks.prepare.mockResolvedValue({ status: "error", message: "Check the previous statement." });
    render(<PaymentTimingReview {...scope} offerDraft />);
    fireEvent.click(screen.getByRole("button", { name: "Prepare draft" }));
    expect(await screen.findByText("Check the previous statement.")).toBeTruthy();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("checks only on request, opens one expense and rereads after saving", async () => {
    mocks.read.mockResolvedValueOnce(facts).mockResolvedValueOnce({ ...facts, charges: [facts.charges[1]] });
    render(<PaymentTimingReview {...scope} />);
    expect(mocks.read).not.toHaveBeenCalled();
    open();
    expect(await screen.findByText(/\$173.00 short/)).toBeTruthy();
    expect(mocks.read).toHaveBeenCalledWith({ ...scope, expectedGeneration: 3 });
    expect(screen.getByRole("link", { name: /600.00 received/ }).getAttribute("href")).toContain("invoiceId=later");
    const url = new URL(screen.getByRole("link", { name: "Repair" }).getAttribute("href")!, "http://localhost");
    expect(url.searchParams.get("sourceId")).toBe("original");
    expect(url.searchParams.get("returnTo")).toContain("ownerPersonId=person");
    fireEvent.click(screen.getByRole("button", { name: /Fix deduction for Repair/ }));
    expect(screen.getByRole("button", { name: "Confirm Repair" }).getAttribute("data-rent-date")).toBeNull();
    expect(screen.queryByRole("button", { name: /Fix deduction for Cleaning/ })).toBeNull();
    expect(screen.queryByText("Cleaning")).toBeNull();
    expect(screen.queryByText("Hide owner funds and deductions")).toBeNull();
    expect(screen.getByText("Current deduction 02 Oct 2026")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Repair" }));
    expect(await screen.findByText(/\$93.00 short/)).toBeTruthy();
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByText("Repair")).toBeNull();
  });
  it("routes a misclassified existing receipt to review without offering another payment", async () => {
    mocks.read.mockResolvedValue({ ...facts, charges: [{ ...bill, canCorrect: false }],
      receipts: [{ invoiceId: "already-paid", date: "2026-10-01", amount: 50000, kind: "other", assigned: false }] });
    render(<PaymentTimingReview {...scope} />);
    open();
    expect(await screen.findByText("Review as monthly rent")).toBeTruthy();
    expect(screen.getByRole("link", { name: /500.00 received/ }).getAttribute("href")).toContain("invoiceId=already-paid");
    expect(screen.queryByRole("button", { name: /Fix deduction|Record payment/ })).toBeNull();
  });
  it("explains an earlier bill without offering a second deduction", async () => {
    mocks.read.mockResolvedValue({ ...facts, charges: [{ ...bill, expenseDate: "2026-09-26", canCorrect: false }] });
    render(<PaymentTimingReview {...scope} />);
    open();
    expect(await screen.findByText(/Carried over from an earlier month/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Repair" }).getAttribute("href")).toContain("sourceId=original");
    expect(screen.queryByRole("button", { name: /Fix deduction/ })).toBeNull();
  });
  it.each([true, false])("shows both rent months for matching amounts even with a pending prior month (%s)", async earlierMonthPending => {
    mocks.read.mockResolvedValue({
      charges: [{ ...bill, date: "2026-11-02", expenseDate: "2026-11-02" }],
      cashByDate: { "2026-11-02": 0 },
      receipts: ["10", "11"].map(month => ({
      invoiceId: month, date: "2026-11-19", amount: 42500, billingMonth: "2026-" + month + "-01",
      kind: "rent", assigned: true,
    })) });
    render(<PaymentTimingReview {...scope} monthStart="2026-11-01" earlierMonthPending={earlierMonthPending} />);
    open();
    expect(await screen.findByRole("link", { name: /October 2026.*425.00/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /November 2026.*425.00/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /425.00 received/ })).toHaveLength(2);
    if (earlierMonthPending) expect(screen.queryByText(/short|funds cover|Rent arrived later/)).toBeNull();
  });
  it("labels parts of one expense by bill line, never by the description or amount", async () => {
    mocks.read.mockResolvedValue({ ...facts, charges: [
      { ...bill, amount: 4419 }, { ...bill, id: "b", amount: 11581 },
      { ...bill, id: "c", amount: 4419, lineId: "other" },
    ] });
    render(<PaymentTimingReview {...scope} />);
    open();
    expect(await screen.findAllByText("2 parts of one bill · $160.00 pending this month")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Fix deduction for Repair, \$115.81/ }));
    expect(screen.getByText("2 parts of one bill · $160.00 pending this month")).toBeTruthy();
    expect(screen.getByText("$115.81")).toBeTruthy();
    expect(screen.queryByText("$44.19")).toBeNull();
  });
  it("removes finished deductions when a refreshed draft has no pending items", async () => {
    mocks.read.mockResolvedValue(facts);
    const page = render(<PaymentTimingReview {...scope} />);
    open();
    await screen.findByRole("button", { name: /Fix deduction for Repair/ });
    page.rerender(<PaymentTimingReview {...scope} available={false} />);
    expect(screen.queryByRole("button", { name: /Fix deduction/ })).toBeNull();
    expect(screen.queryByText("Repair")).toBeNull();
  });
  it("keeps the selected line during account refresh", async () => {
    mocks.read.mockResolvedValue(facts);
    const page = render(<PaymentTimingReview {...scope} />);
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Fix deduction for Repair/ }));
    page.rerender(<PaymentTimingReview {...scope} available={false} />);
    expect(screen.getByRole("button", { name: "Confirm Repair" })).toBeTruthy();
    expect(mocks.read).toHaveBeenCalledOnce();
  });
  it("drops old records on navigation and offers no action if the new check fails", async () => {
    mocks.read.mockResolvedValueOnce(facts).mockRejectedValueOnce(new Error("changed"));
    const page = render(<PaymentTimingReview {...scope} />);
    open();
    await screen.findByText("Repair");
    page.rerender(<PaymentTimingReview {...scope} ownerPersonId="different" />);
    expect(screen.queryByText("Repair")).toBeNull();
    open();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(blocked).toHaveBeenCalledWith({ operation: "owner_timing", stage: "open", reason: "unavailable" });
    expect(within(screen.getByRole("region")).queryByRole("link")).toBeNull();
  });
});

it("does not report a review cancelled by navigating away", async () => {
  let reject!: (reason: Error) => void;
  mocks.read.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  const page = render(<PaymentTimingReview {...scope} />);
  open();
  page.unmount();
  await act(async () => reject(new Error("cancelled review")));
  expect(blocked).not.toHaveBeenCalled();
});
