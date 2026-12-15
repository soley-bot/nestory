import { describe, expect, it, vi } from "vitest";

import { closedMonthMessageFor, isOwnerCashOrderError } from "@/lib/finance/closed-month-check";
import { FINANCE_MONTH_CLOSED_MESSAGE } from "@/lib/finance/finance-error-catalog";

function readerWith(locks: { branch_id: string | null }[] | null, branchId: string | null = "b1", lockError: unknown = null) {
  const calls: string[] = [];
  const reader = {
    from: vi.fn((table: string) => {
      calls.push(table);
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq"]) query[method] = vi.fn(() => query);
      query.maybeSingle = vi.fn(async () => ({ data: { branch_id: branchId }, error: null }));
      query.then = (resolve: (value: unknown) => void) => resolve({ data: locks, error: lockError });
      return query;
    }),
  };
  return { calls, reader };
}

const scope = { date: "2026-11-20", organizationId: "org", propertyId: "prop" };

describe("closed month check for owner money errors", () => {
  it("only applies to owner money order errors", () => {
    expect(isOwnerCashOrderError({ code: "23514", message: "backdated_owner_cash_consumer" })).toBe(true);
    expect(isOwnerCashOrderError("insufficient_authoritative_held_cash")).toBe(true);
    expect(isOwnerCashOrderError({ code: "P0001", message: "financial_month_locked" })).toBe(false);
  });

  it("says the month is closed when the whole company month is locked", async () => {
    const { reader } = readerWith([{ branch_id: null }]);
    await expect(closedMonthMessageFor(reader, scope)).resolves.toBe(FINANCE_MONTH_CLOSED_MESSAGE);
  });

  it("says the month is closed when the property's branch month is locked", async () => {
    const { reader } = readerWith([{ branch_id: "b1" }]);
    await expect(closedMonthMessageFor(reader, scope)).resolves.toBe(FINANCE_MONTH_CLOSED_MESSAGE);
  });

  it("ignores a lock for another branch, no lock, or a failed read", async () => {
    await expect(closedMonthMessageFor(readerWith([{ branch_id: "other" }]).reader, scope)).resolves.toBeNull();
    await expect(closedMonthMessageFor(readerWith([]).reader, scope)).resolves.toBeNull();
    await expect(closedMonthMessageFor(readerWith(null, "b1", { message: "boom" }).reader, scope)).resolves.toBeNull();
  });
});
