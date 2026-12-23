// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({ clear: vi.fn() }));
vi.mock("@/features/finance-operations/not-clear-actions", () => ({ clearNotClearEntryAction: mocks.clear }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { NotClearList } from "./not-clear-list";
import type { NotClearEntry } from "@/features/finance-operations/data/not-clear-entries";

const dayMissing: NotClearEntry = {
  amount: 413,
  bookedDate: "2026-10-01",
  dayUnknown: true,
  entryLabel: "Expense · General Supplier",
  fixHref: "/bills-expenses?sourceType=expense_submission&sourceId=line-1",
  id: "00000000-0000-4000-8000-000000000001",
  note: null,
  propertyLabel: "PM-0005",
  sourceType: "expense_transaction",
  unitLabel: "A28",
};
const question: NotClearEntry = {
  ...dayMissing,
  dayUnknown: false,
  bookedDate: "2026-10-15",
  entryLabel: "Rent payment · INV-0042",
  fixHref: "/rent-income?invoiceId=invoice-1",
  id: "00000000-0000-4000-8000-000000000002",
  note: "Paid by owner or tenant?",
  sourceType: "tenant_invoice_payment",
  unitLabel: null,
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Not clear list", () => {
  it("offers correction only for an eligible move-out question with permission", () => {
    const entry: NotClearEntry = { ...question, sourceType: "lease_lifecycle_event", unitLabel: "Unit 12", canCorrectMoveOut: true };
    const view = render(<NotClearList entries={[entry]} />);
    expect(screen.queryByRole("button", { name: "Correct move-out" })).toBeNull();
    view.rerender(<NotClearList entries={[entry]} canCorrectMoveOut />);
    expect(screen.getByRole("button", { name: "Correct move-out" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as checked" })).toBeTruthy();
    view.rerender(<NotClearList entries={[{ ...entry, canCorrectMoveOut: false }]} canCorrectMoveOut />);
    expect(screen.queryByRole("button", { name: "Correct move-out" })).toBeNull();
  });
  it("shows nothing when every entry is clear", () => {
    const { container } = render(<NotClearList entries={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("leads each row with the unit and says what to check", () => {
    render(<NotClearList entries={[dayMissing, question]} />);
    const [, firstRow, secondRow] = screen.getAllByRole("row");
    expect(within(firstRow).getAllByRole("cell")[0].textContent).toBe("Unit A28PM-0005");
    expect(within(firstRow).getByText("Day not known")).toBeTruthy();
    expect(within(firstRow).getByText("Add the day")).toBeTruthy();
    expect(within(secondRow).getAllByRole("cell")[0].textContent).toBe("Whole propertyPM-0005");
    expect(within(secondRow).getByText("Paid by owner or tenant?")).toBeTruthy();
    expect(within(secondRow).getByText("Check payment history before entering anything.")).toBeTruthy();
    expect(within(secondRow).getByRole("link", { name: "Fix" }).getAttribute("href")).toBe("/rent-income?invoiceId=invoice-1");
    expect(screen.getByRole("heading", { name: "Not clear (2)" })).toBeTruthy();
  });

  it("gives short next steps for received deposits and old bills", () => {
    render(<NotClearList entries={[
      { ...question, id: "00000000-0000-4000-8000-000000000003", sourceType: "lease_deposit_event", entryLabel: "Deposit received" },
      { ...question, id: "00000000-0000-4000-8000-000000000004", sourceType: "tenant_invoice_line", entryLabel: "Old bill" },
    ]} />);
    expect(screen.getByText("Check the receipt date. Don’t enter the deposit again.")).toBeTruthy();
    expect(screen.getByText("Check the bill. If it’s wrong, fix it first.")).toBeTruthy();
  });

  it("keeps a clear-only choice beside the kept deposit action", () => {
    render(<NotClearList canApplyRetainedDeposit entries={[{
      ...question, amount: 500, sourceType: "lease_deposit_event", entryLabel: "Deposit kept", canApplyRetainedDeposit: true,
    }]} />);
    expect(screen.getByRole("button", { name: "Apply to owner statement" })).toBeTruthy();
    expect(screen.getByText("Already credited or nothing due? Mark as checked.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as checked" })).toBeTruthy();
  });

  it.each(["tenant_invoice_line", "tenant_invoice_correction", "lease_lifecycle_event"] as const)("shows %s as a review question without money or a Fix link", (sourceType) => {
    const review: NotClearEntry = {
      ...question,
      amount: null,
      entryLabel: "Historical entry to verify",
      fixHref: null,
      note: "Please verify the source record",
      sourceType,
    };
    render(<NotClearList entries={[review]} />);
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getAllByRole("cell")[2].textContent).toBe("—");
    expect(within(row).getByText("Please verify the source record")).toBeTruthy();
    expect(within(row).queryByRole("link", { name: "Fix" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Mark as checked" })).toBeTruthy();
  });

  it("keeps the day inside the booked month and saves it from the row", async () => {
    mocks.clear.mockResolvedValue({ status: "success", message: "Day saved." });
    const user = userEvent.setup();
    render(<NotClearList entries={[dayMissing]} />);
    const day = screen.getByLabelText("Day for Unit A28, Expense · General Supplier");
    expect(day.getAttribute("min")).toBe("2026-10-01");
    expect(day.getAttribute("max")).toBe("2026-10-31");
    expect(screen.getByRole("button", { name: "Mark as checked" })).toBeTruthy();
    await user.type(day, "2026-10-12");
    await user.click(screen.getByRole("button", { name: "Save day" }));
    const formData = mocks.clear.mock.calls[0][1] as FormData;
    expect(formData.get("flagId")).toBe(dayMissing.id);
    expect(formData.get("actualDate")).toBe("2026-10-12");
  });

  it("marks a note clear without a day and shows a plain error", async () => {
    mocks.clear.mockResolvedValue({ status: "error", message: "We could not save this. Try again." });
    const user = userEvent.setup();
    render(<NotClearList entries={[question]} />);
    await user.click(screen.getByRole("button", { name: "Mark as checked" }));
    const formData = mocks.clear.mock.calls[0][1] as FormData;
    expect(formData.get("actualDate")).toBe("");
    expect((await screen.findByRole("alert")).textContent).toBe("We could not save this. Try again.");
  });
});
