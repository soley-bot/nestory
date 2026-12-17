// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaymentTimingReview } from "./payment-timing-review";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), read: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("../payment-timing-action", () => ({ readPaymentTiming: mocks.read }));
vi.mock("@/lib/finance/financial-write-provider", () => ({
  useFinancialWriteContext: () => ({ context: { generation: 3, status: "open" } }),
}));
vi.mock("./expense-deduction-form", () => ({
  ExpenseDeductionForm: ({ charge, onSaved }: { charge: { label: string }; onSaved: (s: string) => void }) =>
    <button onClick={() => onSaved("Saved once")}>Confirm {charge.label}</button>,
}));

const scope = { monthStart: "2026-10-01", propertyId: "building", ownerPersonId: "person" };
const bill = { id: "a", lineId: "original", date: "2026-10-02", amount: 8000, kind: "expense",
  label: "Repair", unit: "Unit 3", expenseDate: "2026-10-02", canCorrect: true };
const facts = { charges: [bill, { ...bill, label: "Cleaning", id: "b", lineId: "second", amount: 9300 }],
  receipts: [{ invoiceId: "later", amount: 60000, kind: "rent", assigned: true, date: "2026-10-06" }],
  cashByDate: { "2026-10-02": 0 } };
const open = () => fireEvent.click(screen.getByRole("button", { name: "Review payment timing" }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe("Review payment timing", () => {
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
    expect(screen.queryByRole("button", { name: /Fix deduction for Cleaning/ })).toBeNull();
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
  it("shows both rent months when two matching amounts arrived together", async () => {
    mocks.read.mockResolvedValue({
      charges: [{ ...bill, date: "2026-11-02", expenseDate: "2026-11-02" }],
      cashByDate: { "2026-11-02": 0 },
      receipts: ["10", "11"].map(month => ({
      invoiceId: month, date: "2026-11-19", amount: 42500, billingMonth: "2026-" + month + "-01",
      kind: "rent", assigned: true,
    })) });
    render(<PaymentTimingReview {...scope} monthStart="2026-11-01" />);
    open();
    expect(await screen.findByRole("link", { name: /October 2026.*425.00/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /November 2026.*425.00/ })).toBeTruthy();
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
    expect(within(screen.getByRole("region")).queryByRole("link")).toBeNull();
  });
});
