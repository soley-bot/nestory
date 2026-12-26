/* @vitest-environment jsdom */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LeaseSummary } from "@/features/leases/lease.types";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), save: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/features/leases/lease-price-action", () => ({ changeLeasePriceAction: mocks.save }));

import { LeasePriceModal } from "./lease-price-form";

const lease = {
  id: "00000000-0000-4000-8000-000000000001",
  propertyName: "Sample Tower",
  tenantName: "Sample Tenant",
  terms: [
    { endDate: "2027-01-31", rentAmount: 800, startDate: "2026-11-01", status: "active" },
    { endDate: "2028-01-31", rentAmount: 700, startDate: "2027-02-01", status: "upcoming" },
  ],
  unitLabel: "Unit 2512",
} as unknown as LeaseSummary;

function renderForm() {
  const handlers = { onClose: vi.fn(), onOtherChange: vi.fn(), onSuccess: vi.fn() };
  render(
    <LeasePriceModal
      {...handlers}
      businessDate="2026-12-26"
      extras={{ bills: [{ month: "2026-12-01", total: 800 }, { month: "2026-11-01", total: 825 }], minimumManagementFee: null, monthlyParkingAmount: null }}
      lease={lease}
    />,
  );
  return handlers;
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("shows what changes and saves one total with the parking inside it", async () => {
  mocks.save.mockResolvedValue({ message: "New price saved.", status: "success" });
  const user = userEvent.setup();
  const { onSuccess } = renderForm();
  expect(screen.getByText(/December 2026, now/)).toBeTruthy();
  expect(screen.queryByText(/November 2026, now/)).toBeNull();

  const total = screen.getByRole("textbox", { name: /Total the tenant pays/ });
  await user.clear(total);
  await user.type(total, "700");
  await user.type(screen.getByRole("textbox", { name: /Parking inside that total/ }), "25");
  expect(screen.getByText("Rent USD 675.00 + parking USD 25.00 = USD 700.00 each month")).toBeTruthy();
  // Left alone, the renewal keeps its own rent and the parking comes on top.
  expect(screen.getByText(/USD 725.00 each month/)).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "Use this price for the renewal too" }));
  expect(screen.queryByText(/USD 725.00 each month/)).toBeNull();

  await user.click(screen.getByRole("button", { name: "Save new price" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("New price saved."));
  expect(Object.fromEntries(mocks.save.mock.calls[0]![1] as FormData)).toMatchObject({
    changeRenewal: "on", fromMonth: "2026-12-01", leaseId: lease.id, parking: "25", total: "700",
  });
});

it("warns when the parking is not less than the total, and leads to the other form", async () => {
  const user = userEvent.setup();
  const { onOtherChange } = renderForm();
  await user.type(screen.getByRole("textbox", { name: /Parking inside that total/ }), "900");
  expect(screen.getByText("The parking must be less than the total.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Change the due day/ }));
  expect(onOtherChange).toHaveBeenCalled();
});
