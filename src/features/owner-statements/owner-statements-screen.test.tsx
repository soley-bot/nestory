// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ownerStatementStatus, type OwnerStatementMonth } from "./owner-statement-months";
import { OwnerStatementsScreen } from "./owner-statements-screen";

const row: OwnerStatementMonth = {
  carriedForwardCount: 0, closingBalance: 317.55, costs: 60.1, entryCount: 6, finished: false, managementFee: 45,
  notClearCount: 0, openingBalance: 100, otherChanges: 72.65, ownerName: "Dara", ownerPersonId: "owner-1", paidToOwner: 200,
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
    expect(status({ published: true })).toBe("Ready to pay");
    expect(status({ published: true, closingBalance: 0 })).toBe("Paid");
    expect(status({ published: true, closingBalance: -20, paidToOwner: 0 })).toBe("Nothing to pay");
  });
});

describe("owner statements page", () => {
  it("lists every owner with the unit first", () => {
    render(<OwnerStatementsScreen canReadReports currentMonth="2026-12" month="2026-10" rows={[row]} />);
    expect(screen.getAllByRole("columnheader")[0].textContent).toBe("Unit");
    expect(screen.getByRole("link", { name: "A1" }).getAttribute("href"))
      .toBe("/owner-statements?month=2026-10&propertyId=property-1&ownerPersonId=owner-1");
    expect(screen.getByText("Ready to check")).toBeTruthy();
  });

  it("names a larger building by its name", () => {
    render(<OwnerStatementsScreen canReadReports currentMonth="2026-12" month="2026-10" rows={[{ ...row, unitLabel: "A1, A2, A3, A4" }]} />);
    expect(screen.getByRole("link", { name: "Riverside" })).toBeTruthy();
  });

  it("says so when a month has no owners", () => {
    render(<OwnerStatementsScreen canReadReports currentMonth="2026-12" month="2026-10" rows={[]} />);
    expect(screen.getByText("No owners this month")).toBeTruthy();
  });

  it("shows late corrections apart from the month's own entries", () => {
    const entry = { amount: 450, balanceEffect: 450, carriedForward: false, date: "2026-10-03", id: "a", label: "Rent received", notClear: false, note: null };
    render(<OwnerStatementsScreen canReadReports={false} currentMonth="2026-12" month="2026-10" rows={[row]}
      detail={{ row, more: false, entries: [entry, { ...entry, amount: 10, balanceEffect: -10, carriedForward: true, date: "2026-09-02", id: "b", label: "Cost" }] }} />);
    expect(within(screen.getByRole("table", { name: "Entries this month" })).queryByText("Cost")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Corrections from earlier months" })).getByText("Cost")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pay owner" }).getAttribute("href")).toContain("/balances?view=summary&month=2026-10");
    expect(screen.queryByRole("link", { name: "Profit & loss" })).toBeNull();
  });
});
