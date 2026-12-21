// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/owner-balances/owner-balance-adjustment-actions", () => ({
  recordOwnerBalanceAdjustmentAction: vi.fn(), correctOwnerBalanceAdjustmentAction: vi.fn(), removeOwnerBalanceAdjustmentAction: vi.fn(),
}));
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { OwnerBalanceAdjustmentControl, OwnerBalanceAdjustmentRowActions } from "./owner-balance-adjustment-controls";

const existing = { adjustmentId: "adjustment-1", date: "2026-10-01", amount: "-500.00", reason: "Excel balance end of October" };

describe("owner balance adjustment controls", () => {
  afterEach(cleanup);
  it("prefills a negative balance and previews only the difference for zero or a different negative", () => {
    render(<BusinessDateProvider businessDate="2026-12-21" timeZone="Asia/Phnom_Penh">
      <OwnerBalanceAdjustmentControl canAdjust propertyId="property" ownerPersonId="owner" ownerLabel="Owner" selectedMonth="2026-12" balance="-47.84" />
    </BusinessDateProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Adjust balance" }));
    const target = screen.getByLabelText("New balance (USD)") as HTMLInputElement;
    expect(target.value).toBe("-47.84");
    const save = screen.getByRole("button", { name: "Save adjustment" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(target, { target: { value: "-50.00" } });
    expect(screen.getByText(/Take USD 2.16/)).toBeTruthy();
    expect(save.disabled).toBe(false);
    fireEvent.change(target, { target: { value: "0" } });
    expect(screen.getByText(/Add USD 47.84/)).toBeTruthy();
    expect(new FormData(target.form!).get("direction")).toBe("balance");
    expect(new FormData(target.form!).get("expectedBalance")).toBe("-47.84");
    fireEvent.change(target, { target: { value: "1.005" } });
    expect(save.disabled).toBe(true);
  });
  it("is hidden for anyone who is not a Super Admin", () => {
    render(<><OwnerBalanceAdjustmentControl canAdjust={false} propertyId="property" ownerPersonId="owner" ownerLabel="Owner" selectedMonth="2026-10" />
      <OwnerBalanceAdjustmentRowActions canAdjust={false} propertyId="property" existing={existing} /></>);
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("asks for add or take, amount, date and a reason the owner will see", () => {
    render(<BusinessDateProvider businessDate="2026-12-21" timeZone="Asia/Phnom_Penh">
      <OwnerBalanceAdjustmentControl canAdjust propertyId="property" ownerPersonId="owner" ownerLabel="Alex Owner" selectedMonth="2026-10" />
    </BusinessDateProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Adjust balance" }));
    expect(screen.getByText("Alex Owner")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Change" })).toBeTruthy();
    expect(screen.getByLabelText("Amount (USD)")).toBeTruthy();
    expect((document.querySelector('input[name="adjustmentDate"]') as HTMLInputElement).value).toBe("2026-10-01");
    expect(screen.getByLabelText("Reason")).toBeTruthy();
    expect(screen.getByText("The owner sees this reason on the statement.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save adjustment" })).toBeTruthy();
  });
  it("fills the edit form and explains removal", () => {
    render(<BusinessDateProvider businessDate="2026-12-21" timeZone="Asia/Phnom_Penh">
      <OwnerBalanceAdjustmentRowActions canAdjust propertyId="property" existing={existing} />
    </BusinessDateProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Amount (USD)") as HTMLInputElement).value).toBe("500.00");
    expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe(existing.reason);
    expect((document.querySelector('input[name="adjustmentId"]') as HTMLInputElement).value).toBe("adjustment-1");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Take USD 500.00")).toBeTruthy();
    expect(screen.getByText("Excel balance end of October")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove adjustment" })).toBeTruthy();
  });
});
