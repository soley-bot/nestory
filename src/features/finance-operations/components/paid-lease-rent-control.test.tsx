// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaidLeaseRentControl } from "./paid-lease-rent-control";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  confirm: vi.fn(),
  makeIntent: vi.fn(),
  session: vi.fn(),
}));

vi.mock("../actions", () => ({
  previewPaidLeaseRentAction: mocks.preview,
  confirmPaidLeaseRentAction: mocks.confirm,
}));
vi.mock("@/lib/finance/financial-write-provider", () => ({
  useFinancialWriteContext: mocks.session,
  useFinancialFormData: () => mocks.makeIntent,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function openReview(fee: number) {
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  mocks.session.mockReturnValue({ context: { status: "open" }, invalid: false });
  mocks.preview.mockResolvedValue({ data: {
    month: "2026-10-01", rent: 500, fee, currency: "USD",
    receipt: "PAY-EXAMPLE", receivedDate: "2026-10-04", token: "review-token",
  } });
  const view = render(<PaidLeaseRentControl invoiceId="invoice" onSuccess={onSuccess} />);
  await user.click(screen.getByRole("button", { name: "Review as monthly rent" }));
  const confirm = await screen.findByRole("button", { name: "Confirm monthly rent" });
  return { user, onSuccess, confirm, view };
}

describe("paid monthly rent review", () => {
  it("shows the existing receipt and warns about a duplicate manual fee before confirming", async () => {
    const { user } = await openReview(50);
    const review = screen.getByRole("region", { name: "Monthly rent correction" }).textContent;
    expect(review).toContain("October 2026 rent");
    expect(review).toContain("USD 500.00");
    expect(review).toContain("PAY-EXAMPLE");
    expect(review).toContain("04 Oct 2026");
    expect(review).toContain("counts this receipt once");
    expect(review).toContain("Do not enter another payment or deposit");
    expect(review).toContain("USD 50.00 due from the owner");
    expect(review).toContain("No cash is deducted");
    expect(review).toContain("If someone already entered this fee manually");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Confirm monthly rent" })).toBeNull();
    expect(mocks.makeIntent).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it("shows a zero fee without a duplicate warning and sends only the reviewed confirmation", async () => {
    const { user, confirm, onSuccess } = await openReview(0);
    expect(screen.getByText("No management fee will be added.")).toBeTruthy();
    expect(screen.queryByText(/entered this fee manually/)).toBeNull();
    const intent = new FormData();
    mocks.makeIntent.mockReturnValue(intent);
    mocks.confirm.mockResolvedValue({ data: true });
    await user.click(confirm);
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith("invoice", "review-token", intent);
    expect(onSuccess).toHaveBeenCalledWith(expect.stringContaining("PAY-EXAMPLE"));
  });

  it("blocks a reviewed change if the financial session becomes invalid", async () => {
    const { user, confirm, view, onSuccess } = await openReview(50);
    mocks.session.mockReturnValue({ context: { status: "open" }, invalid: true });
    view.rerender(<PaidLeaseRentControl invoiceId="invoice" onSuccess={onSuccess} />);
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await user.click(confirm);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});
