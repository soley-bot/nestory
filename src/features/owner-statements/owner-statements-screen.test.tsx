// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { ownerStatementStatus, type OwnerStatementMonth } from "./owner-statement-months";
import { OwnerStatementsScreen } from "./owner-statements-screen";

vi.mock("next/navigation", () => ({ usePathname: () => "/owner-statements", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ publishOwnerMonthAction: vi.fn() }));
vi.mock("@/features/finance-operations/actions", () => ({ recordWithdrawalAction: vi.fn() }));

const row: OwnerStatementMonth = {
  carriedForwardCount: 0, closingBalance: 317.55, costs: 60.1, earlierOpenMonth: null, entryCount: 6, managementFee: 45,
  notClearCount: 0, openingBalance: 100, otherChanges: 72.65, ownerName: "Dara", ownerPersonId: "owner-1", paidLater: 0, paidToOwner: 200,
  propertyId: "property-1", propertyLabel: "Riverside", published: false, rentCollected: 450, rentPaidToOwner: 0, unitLabel: "A1",
};

afterEach(cleanup);

describe("owner statement status", () => {
  const status = (change: Partial<OwnerStatementMonth>, month = "2026-10") =>
    ownerStatementStatus({ ...row, ...change }, month, "2026-12").label;
  it("tells staff what is next", () => {
    expect(status({})).toBe("Ready to check");
    expect(status({ notClearCount: 1 })).toBe("Not ready");
    expect(status({}, "2026-12")).toBe("Not ready");
    expect(status({ earlierOpenMonth: "2026-09" })).toBe("Not ready");
    expect(ownerStatementStatus({ ...row, earlierOpenMonth: "2026-09" }, "2026-10", "2026-12").reason).toBe("Publish September 2026 first.");
    expect(status({ published: true })).toBe("Ready to pay");
    expect(status({ published: true, paidLater: 100 })).toBe("Ready to pay");
    expect(status({ published: true, paidLater: 317.55, paidToOwner: 0 })).toBe("Paid");
    expect(status({ published: true, closingBalance: 0 })).toBe("Paid");
    expect(status({ published: true, closingBalance: -20, paidToOwner: 0 })).toBe("Nothing to pay");
  });
});

describe("owner statements page", () => {
  it("lists every owner with the unit first", () => {
    render(<OwnerStatementsScreen canPayOwner canPublish canReadReports currentMonth="2026-12" month="2026-10" rows={[row]} />);
    expect(screen.getAllByRole("columnheader")[0].textContent).toBe("Unit");
    expect(screen.getByRole("link", { name: "A1" }).getAttribute("href"))
      .toBe("/owner-statements?month=2026-10&propertyId=property-1&ownerPersonId=owner-1");
    expect(screen.getByText("Ready to check")).toBeTruthy();
  });

  it("names a larger building by its name", () => {
    render(<OwnerStatementsScreen canPayOwner canPublish canReadReports currentMonth="2026-12" month="2026-10" rows={[{ ...row, unitLabel: "A1, A2, A3, A4" }]} />);
    expect(screen.getByRole("link", { name: "Riverside" })).toBeTruthy();
  });

  it("says so when a month has no owners", () => {
    render(<OwnerStatementsScreen canPayOwner canPublish canReadReports currentMonth="2026-12" month="2026-10" rows={[]} />);
    expect(screen.getByText("No owners this month")).toBeTruthy();
  });

  it("shows late corrections apart from the month's own entries", () => {
    const entry = { amount: 450, balanceEffect: 450, carriedForward: false, date: "2026-10-03", id: "a", kind: "rent_received", payee: null, printedLabel: "Rent received", unitLabel: "A1", label: "Rent received", notClear: false, note: null };
    render(<OwnerStatementsScreen canPayOwner canPublish canReadReports={false} currentMonth="2026-12" month="2026-10" rows={[row]}
      detail={{ row, more: false, payLimit: 0, entries: [entry, { ...entry, amount: 10, balanceEffect: -10, carriedForward: true, date: "2026-09-02", id: "b", label: "Cost" }] }} />);
    expect(within(screen.getByRole("table", { name: "Entries this month" })).queryByText("Cost")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Corrections from earlier months" })).getByText("Cost")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Profit & loss" })).toBeNull();
  });

  describe("next step", () => {
    const show = (change: Partial<OwnerStatementMonth>, can = true) => render(
      <BusinessDateProvider businessDate="2026-12-24" timeZone="Asia/Phnom_Penh">
        <OwnerStatementsScreen canPayOwner={can} canPublish={can} canReadReports currentMonth="2026-12" month="2026-10" rows={[row]}
          detail={{ entries: [], more: false, payLimit: 250, row: { ...row, ...change } }} />
      </BusinessDateProvider>);
    const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);

    it("is Publish while the month is open, then Pay owner", () => {
      show({});
      expect(buttons()).toEqual(["Publish statement"]);
      cleanup();
      show({ published: true });
      expect(buttons()).toEqual(["Pay owner"]);
      cleanup();
      show({ published: true, paidLater: 317.55 });
      expect(buttons()).toEqual([]);
      expect(screen.getByText(/Nothing is left to pay/)).toBeTruthy();
    });

    it("is hidden from staff who cannot do it, and while an entry is Not clear", () => {
      show({}, false);
      expect(buttons()).toEqual([]);
      cleanup();
      show({ notClearCount: 1 });
      expect(buttons()).toEqual([]);
    });

    it("shows the balance that will be published", () => {
      show({});
      fireEvent.click(screen.getByRole("button", { name: "Publish statement" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText(/will not change after you publish it/)).toBeTruthy();
      expect(dialog.querySelector<HTMLInputElement>('input[name="closingBalance"]')?.value).toBe("317.55");
    });

    it("suggests no more than can be paid now", () => {
      show({ published: true });
      fireEvent.click(screen.getByRole("button", { name: "Pay owner" }));
      expect(within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>("Amount (USD)").value).toBe("250.00");
    });
  });
});
