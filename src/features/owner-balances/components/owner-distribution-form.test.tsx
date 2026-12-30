/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ answer: vi.fn(), load: vi.fn(), record: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/ledger/actions", () => ({ setLedgerPeriodLockAction: vi.fn() }));
vi.mock("@/features/owner-balances/lifecycle-form-actions", () => ({ recordOwnerDistributionFormAction: mocks.record }));
vi.mock("@/features/owner-balances/earlier-payment-actions", () => ({
  answerEarlierOwnerPaymentAction: mocks.answer, loadUnpaidOwnerMonthsAction: mocks.load,
}));
import { OwnerDistributionForm } from "./owner-distribution-form";

const two = { months: [{ month: "2026-10", answer: null }, { month: "2026-11", answer: null }] };
const question = /Was the owner already paid\?/;
function show(details = false) {
  const form = <OwnerDistributionForm defaultDate="2026-10-01" idempotencyKey="owner-distribution-1" ownerPersonId="owner" propertyId="property">
    <input name="propertyId" type="hidden" value="property" />
  </OwnerDistributionForm>;
  return render(details ? <details><summary>Balance operations</summary>{form}</details> : form);
}
const save = () => screen.getByRole("button", { name: "Record owner distribution" });

describe("OwnerDistributionForm", () => {
  beforeEach(() => { mocks.answer.mockResolvedValue({}); mocks.load.mockResolvedValue(two); mocks.record.mockResolvedValue({ status: "success" }); });
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it("asks even when the page filled in an old date, and one No answers every month", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("No payment to this owner is recorded for October 2026 and November 2026. Was the owner already paid?")).toBeTruthy();
    expect(save().hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "No, not paid yet" }));
    await waitFor(() => expect(save().hasAttribute("disabled")).toBe(false));
    expect(mocks.answer).toHaveBeenCalledExactlyOnceWith({ answer: "not_paid_yet", months: ["2026-10", "2026-11"], ownerPersonId: "owner", propertyId: "property" });
    expect(screen.queryByText(question)).toBeNull();
    // Staff can still change the answer.
    await user.click(screen.getByRole("button", { name: "November 2026 was paid" }));
    expect(await screen.findByText(/recording the old payment for November 2026/)).toBeTruthy();
  });

  it("records the old payment for the chosen month, then asks about the next one", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Yes, October 2026 was paid" }));
    const date = await waitFor(() => {
      const input = screen.getByLabelText("Date") as HTMLInputElement;
      expect(input.min).toBe("2026-10-01");
      return input;
    });
    expect([date.value, date.max]).toEqual(["", "2026-10-31"]);
    fireEvent.change(date, { target: { value: "2026-10-20" } });
    await user.type(screen.getByLabelText("Amount"), "360");
    await user.type(screen.getByLabelText("Reference"), "Old payment");
    mocks.load.mockResolvedValue({ months: [two.months[1]] });
    await user.click(save());
    await waitFor(() => expect(mocks.record).toHaveBeenCalledOnce());
    expect((mocks.record.mock.calls[0][0] as FormData).get("distributionDate")).toBe("2026-10-20");
    expect(await screen.findByText(/recorded for November 2026\. Was the owner already paid/)).toBeTruthy();
  });

  it("keeps asking when the answer was not saved", async () => {
    const user = userEvent.setup();
    mocks.answer.mockResolvedValue({ error: "Try again." });
    show();
    await user.click(await screen.findByRole("button", { name: "No, not paid yet" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Try again.");
    expect(screen.getByText(question)).toBeTruthy();
  });

  it("does not stop a payment when the check fails", async () => {
    mocks.load.mockRejectedValue(new Error("offline"));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not check earlier months");
    expect(save().hasAttribute("disabled")).toBe(false);
  });

  it("checks only after the section is opened", async () => {
    const { container } = show(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.load).not.toHaveBeenCalled();
    const details = container.querySelector("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
  });
});
