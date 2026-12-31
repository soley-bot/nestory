import { describe, expect, it, vi } from "vitest";
import type { OwnerStatementEntry } from "./data";
import { statementCash } from "./export";
import type { OwnerStatementMonth } from "./owner-statement-months";

vi.mock("./data", () => ({ getOwnerStatementEntries: vi.fn(), getOwnerStatementMonths: vi.fn() }));

const row = { closingBalance: 495.1, openingBalance: 100 } as OwnerStatementMonth;
const entry = (change: Partial<OwnerStatementEntry>): OwnerStatementEntry => ({
  amount: 0, balanceEffect: 0, carriedForward: false, date: "2026-11-05", id: "a", kind: "cost", label: "Cost",
  notClear: false, note: null, payee: null, printedLabel: change.label ?? "Cleaning", unitLabel: "A1", ...change,
});
const entries = [
  entry({ balanceEffect: 100, kind: "starting_balance", label: "Starting balance" }),
  entry({ balanceEffect: -10, carriedForward: true, date: "2026-10-02", payee: "Cleaner" }),
  entry({ kind: "rent_paid_to_owner", label: "Rent paid straight to the owner" }),
  entry({ balanceEffect: 450, kind: "rent_received", label: "Rent received", unitLabel: null }),
  entry({ balanceEffect: -44.9, kind: "management_fee", label: "Management fee" }),
];

describe("printed owner statement", () => {
  it("runs from the opening to the closing balance, once per entry that changes it", () => {
    const { cash, details } = statementCash(row, entries);
    expect(cash).toMatchObject({ cashInCents: 45000, cashOutCents: 5490, closingCents: 49510, openingCents: 10000 });
    expect(cash.transactions.map((line) => line.balanceCents)).toEqual([9000, 54000, 49510]);
    expect(details[1]).toEqual({ category: "Cleaning, from October 2026", name: "Cleaner", unit: "A1" });
    expect(details[2].unit).toBe("All units");
  });

  it("is refused when the lines do not add up", () => {
    expect(() => statementCash({ ...row, closingBalance: 495 }, entries)).toThrow(/do not add up/);
  });
});
