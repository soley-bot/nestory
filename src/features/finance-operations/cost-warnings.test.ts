import { describe, expect, it, vi } from "vitest";

import { findCostWarning, isCarriedBalance, monthRange, readMonthCosts } from "./cost-warnings";

type Row = Record<string, unknown>;

function client(posted: Row[], waiting: Row[] = [], failed = false) {
  const query = (data: Row[]) => {
    const chain: Record<string, unknown> = {};
    for (const step of ["select", "eq", "gte", "lte", "is", "in"]) chain[step] = vi.fn(() => chain);
    chain.limit = async () => failed ? { data: null, error: { message: "timeout" } } : { data, error: null };
    return chain;
  };
  return { from: (table: string) => query(table === "finance_expense_items" ? posted : waiting) } as never;
}

const line = { amount: "413.00", description: "Aircon repair", propertyId: "p1", unitId: "u1" };
const saved = { amount: 413, paid_date: "2026-10-02", property_id: "p1", unit_id: "u1" };

describe("cost warnings", () => {
  it("knows the words staff use for last month's balance", () => {
    for (const text of ["Remaining balance from last month", "Settle remaining expense from last month", "Owner Balance end of Sep 2026", "Balance from Oct"]) {
      expect(isCarriedBalance(text), text).toBe(true);
    }
    for (const text of ["Aircon repair", "Pay electricity for last month", "Balance wheel for door", "Commission fee"]) {
      expect(isCarriedBalance(text), text).toBe(false);
    }
  });

  it("covers the whole month, also in a leap year", () => {
    expect(monthRange("2026-10-15")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(monthRange("2028-02-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("warns when the same unit and amount is saved on another day of the month", async () => {
    await expect(findCostWarning(client([saved]), "org", "2026-10-15", [line])).resolves.toContain("already in Nestory on");
    await expect(findCostWarning(client([], [{ ...saved, expense_date: "2026-10-03", internal_cost_amount: 413 }]), "org", "2026-10-15", [line]))
      .resolves.toContain("already in Nestory");
  });

  it("stays quiet for another unit or amount, and when the check fails", async () => {
    await expect(findCostWarning(client([{ ...saved, unit_id: "u2" }, { ...saved, amount: 413.01 }]), "org", "2026-10-15", [line])).resolves.toBeNull();
    await expect(findCostWarning(client([], [], true), "org", "2026-10-15", [line])).resolves.toBeNull();
    await expect(readMonthCosts(client([], [], true), "org", "2026-10-15")).resolves.toBeNull();
  });

  it("warns about last month's balance before anything else", async () => {
    await expect(findCostWarning(client([saved]), "org", "2026-11-02", [{ ...line, description: "Remaining balance from last month" }]))
      .resolves.toContain("count it twice");
  });
});
