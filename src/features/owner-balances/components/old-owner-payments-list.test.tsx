/* @vitest-environment jsdom */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ answer: vi.fn(), load: vi.fn(), record: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/features/finance-operations/actions", () => ({ recordWithdrawalAction: mocks.record }));
vi.mock("@/features/owner-balances/earlier-payment-actions", () => ({
  answerEarlierOwnerPaymentAction: mocks.answer, loadUnpaidOwnerMonthsAction: mocks.load,
}));
import { OldOwnerPaymentsList } from "./old-owner-payments-list";

const row = { alreadyPaid: false, month: "2026-10", ownerLabel: "Synthetic owner", ownerPersonId: "owner", propertyId: "property", propertyLabel: "HOME-1", unitLabels: ["A1", "A2"] };
const second = { ...row, month: "2026-11", propertyId: "property-2", propertyLabel: "HOME-2", unitLabels: ["B1"] };
const first = () => screen.getByRole("listitem", { name: "Units A1 and A2, Synthetic owner, October 2026" });

describe("OldOwnerPaymentsList", () => {
  beforeEach(() => {
    mocks.answer.mockResolvedValue({});
    mocks.load.mockResolvedValue({ months: [{ month: "2026-10", answer: "already_paid" }] });
    mocks.record.mockResolvedValue({ status: "success", message: "Payment to owner recorded." });
  });
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it("is hidden when nothing is left to check, but says when the check failed", () => {
    const { container, rerender } = render(<OldOwnerPaymentsList rows={[]} />);
    expect(container.innerHTML).toBe("");
    rerender(<OldOwnerPaymentsList rows={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Could not check old payments to owners");
  });

  it("removes a month answered not paid yet and keeps the others", async () => {
    const user = userEvent.setup();
    render(<OldOwnerPaymentsList rows={[row, second]} />);
    await user.click(within(first()).getByRole("button", { name: "No, not paid yet" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(mocks.answer).toHaveBeenCalledExactlyOnceWith({ answer: "not_paid_yet", months: ["2026-10"], ownerPersonId: "owner", propertyId: "property" });
    expect(screen.getByRole("status").textContent).toBe("Units A1 and A2, October 2026: marked as not paid yet.");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("opens the payment form on the old month and removes the row once it is recorded", async () => {
    const user = userEvent.setup();
    render(<OldOwnerPaymentsList rows={[row, second]} />);
    await user.click(within(first()).getByRole("button", { name: "Yes, already paid" }));
    const dialog = await screen.findByRole("dialog", { name: "Record old payment" });
    expect(await within(dialog).findByText(/recording the old payment for October 2026/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Pay for today instead" })).toBeNull();
    expect(within(dialog).queryByText("Most you can pay now")).toBeNull();
    const save = within(dialog).getByRole("button", { name: "Record old payment" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox", { name: "I don't know the day" }));
    await user.type(within(dialog).getByLabelText("Amount"), "360.00");
    await user.type(within(dialog).getByLabelText("Reference"), "Old payment");
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = mocks.record.mock.calls[0][1] as FormData;
    expect([sent.get("propertyId"), sent.get("ownerPersonId"), sent.get("withdrawalDate"), sent.get("dayUnknown")]).toEqual(["property", "owner", "2026-10-01", "1"]);
    expect(mocks.record).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("does not record the payment again when someone else already recorded it", async () => {
    const user = userEvent.setup();
    mocks.load.mockResolvedValue({ months: [{ month: "2026-11", answer: null }] });
    render(<OldOwnerPaymentsList rows={[row]} />);
    await user.click(within(first()).getByRole("button", { name: "Yes, already paid" }));
    const dialog = await screen.findByRole("dialog", { name: "Record old payment" });
    expect((await within(dialog).findByRole("alert")).textContent).toContain("already recorded for October 2026");
    expect(within(dialog).queryByRole("group", { name: "Was the owner already paid?" })).toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "I don't know the day" }));
    expect(within(dialog).getByRole("button", { name: "Record old payment" }).hasAttribute("disabled")).toBe(true);
  });

  it("only accepts a date in the month of the row", async () => {
    const user = userEvent.setup();
    mocks.load.mockResolvedValue({ months: [{ month: "2026-10", answer: "already_paid" }, { month: "2026-11", answer: null }] });
    render(<OldOwnerPaymentsList rows={[row]} />);
    await user.click(within(first()).getByRole("button", { name: "Yes, already paid" }));
    const dialog = await screen.findByRole("dialog", { name: "Record old payment" });
    await within(dialog).findByText(/recording the old payment for October 2026/);
    const save = within(dialog).getByRole("button", { name: "Record old payment" });
    const pick = async (month?: string) => {
      await user.click(within(dialog).getByRole("combobox", { name: "Payment date" }));
      if (month) await user.click(screen.getByRole("button", { name: month }));
      await user.click(screen.getByRole("button", { name: /15th/ }));
    };
    await pick("Next month");
    expect(within(dialog).getByRole("alert").textContent).toBe("Choose a Payment date in October 2026.");
    expect(save.hasAttribute("disabled")).toBe(true);
    await pick("Previous month");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(new FormData(dialog.querySelector("form")!).get("oldPaymentMonth")).toBe("2026-10");
  });

  it("keeps the row when the answer was not saved, or the server still lists the month", async () => {
    const user = userEvent.setup();
    mocks.answer.mockResolvedValueOnce({ error: "Not saved" });
    const { rerender } = render(<OldOwnerPaymentsList rows={[{ ...row, alreadyPaid: true }]} />);
    expect(screen.getByRole("button", { name: "Record the payment" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "No, not paid yet" }));
    expect((await within(first()).findByRole("alert")).textContent).toBe("Not saved");
    await user.click(screen.getByRole("button", { name: "No, not paid yet" }));
    await waitFor(() => expect(screen.queryByRole("listitem")).toBeNull());
    rerender(<OldOwnerPaymentsList rows={[row]} />);
    expect(first()).toBeTruthy();
  });
});
