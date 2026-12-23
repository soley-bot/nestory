/* @vitest-environment jsdom */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), save: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/features/leases/monthly-extras-actions", () => ({ saveLeaseMonthlyExtrasAction: mocks.save }));

import { LeaseMonthlyExtras } from "./lease-monthly-extras";

const leaseId = "00000000-0000-4000-8000-000000000001";
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("shows the amounts and saves a change", async () => {
  mocks.save.mockResolvedValue({ status: "success", message: "Saved. The next monthly bill will use these amounts." });
  const user = userEvent.setup();
  render(<LeaseMonthlyExtras canChange extras={{ minimumManagementFee: 50, monthlyParkingAmount: null }} leaseId={leaseId} />);
  expect(screen.getByText("None")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Change parking or lowest fee" }));
  await user.type(screen.getByRole("textbox", { name: /Parking each month/ }), "25");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  const form = mocks.save.mock.calls[0]![1] as FormData;
  expect(Object.fromEntries(form)).toMatchObject({ leaseId, minimumManagementFee: "50.00", monthlyParkingAmount: "25" });
  expect(await screen.findByText("Saved. The next monthly bill will use these amounts.")).toBeTruthy();
});

it("is read only without permission", () => {
  render(<LeaseMonthlyExtras canChange={false} extras={{ minimumManagementFee: null, monthlyParkingAmount: 25 }} leaseId={leaseId} />);
  expect(screen.queryByRole("button")).toBeNull();
});
