import { describe, expect, it } from "vitest";
import { canonicalizeSignedOwnerOpeningAmount as money } from "@/features/owner-balances/owner-balance.money";
import type { OwnerBalanceComponent } from "@/features/owner-balances/owner-balance.types";
import { ownerStatementCash } from "./owner-statement-cash";
import { statementSourceKey } from "./owner-statement-corrections";
import type { OwnerStatementLine } from "./owner-statement-report";

const CASH = "ips_held_owner_cash";
const OWED = "owner_due_to_ips";

// One side of an event. Both sides of one event share the same source.
function side(lineNumber: number, source: number, type: string, component: OwnerBalanceComponent, amount: string, date = "2026-10-02"): OwnerStatementLine {
  const id = String(source);
  return { id: String(lineNumber), component, lineKind: "movement", lineNumber, signedAmount: money(amount), businessDate: date,
    description: "", sourceCount: 1, sources: [{ id, sourceId: id, sourceLineId: id, sourceFingerprint: id.padStart(64, "0"), sourceType: type }] };
}

function balances(cash: [string, string], owed: [string, string]) {
  return [{ component: CASH, openingAmount: money(cash[0]), closingAmount: money(cash[1]) },
    { component: OWED, openingAmount: money(owed[0]), closingAmount: money(owed[1]) }] as const;
}

describe("IPS owner statement shows the owner's whole balance", () => {
  it("lists a deduction split between cash and debt once, with its reason", () => {
    const parts = [side(1, 1, "owner_balance_adjustment", CASH, "-300.00"),
      side(2, 1, "owner_balance_adjustment", OWED, "200.00")];
    parts[0]!.description = "Balance adjustment: October correction";
    const result = ownerStatementCash({ components: [...balances(["300.00","0.00"],["0.00","200.00"])],
      lines: parts }, new Map());
    expect(result.transactions).toEqual([expect.objectContaining({ cashOutCents: 50000,
      balanceCents: -20000, type: "Balance adjustment", details: "Balance adjustment: October correction" })]);
  });
  // Rent 700. Fee 70 and costs of 290.81 and 841.58. The owner's cash paid the fee
  // and 239.51 of the first cost; the rest waits as money the owner owes IPS.
  const lines = [
    side(1, 1, "tenant_rent_receipt", CASH, "700.00", "2026-10-01"),
    side(2, 2, "management_fee_occurrence", OWED, "70.00", "2026-10-01"),
    side(3, 3, "owner_invoice_payment", CASH, "-70.00", "2026-10-01"),
    side(4, 3, "owner_invoice_payment", OWED, "-70.00", "2026-10-01"),
    side(5, 4, "owner_paid_cost", OWED, "290.81"),
    side(6, 5, "owner_invoice_payment", CASH, "-239.51"),
    side(7, 5, "owner_invoice_payment", OWED, "-239.51"),
    side(8, 6, "owner_paid_cost", OWED, "841.58", "2026-10-05"),
  ];
  const components = [...balances(["0.00", "390.49"], ["0.00", "892.88"])];

  it("lists every cost and fee on its own date, paid from the owner's cash or not", () => {
    const statement = ownerStatementCash({ components, lines }, new Map());
    expect(statement.transactions.map(row => [row.lineNumber, row.type, row.cashInCents, row.cashOutCents, row.balanceCents])).toEqual([
      [1, "Rent received", 70000, 0, 70000],
      [2, "Management fee", 0, 7000, 63000],
      [5, "Property expense", 0, 29081, 33919],
      [8, "Property expense", 0, 84158, -50239],
    ]);
    expect(statement).toMatchObject({ openingCents: 0, closingCents: -50239, cashInCents: 70000, cashOutCents: 120239 });
  });

  it("starts the month with what the owner already owed", () => {
    const statement = ownerStatementCash({ components: [...balances(["100.00", "100.00"], ["350.00", "360.00"])],
      lines: [side(1, 1, "owner_paid_cost", OWED, "10.00")] }, new Map());
    expect(statement).toMatchObject({ openingCents: -25000, closingCents: -26000, cashOutCents: 1000 });
  });

  it("removes a cost that was reversed in the same month", () => {
    const cost = side(1, 1, "owner_paid_cost", OWED, "25.00");
    const reversal = side(2, 2, "reversal", OWED, "-25.00");
    const links = new Map([[statementSourceKey(reversal.sources[0]), cost.sources[0]]]);
    const statement = ownerStatementCash({ components: [...balances(["0.00", "0.00"], ["0.00", "0.00"])], lines: [cost, reversal] }, links);
    expect(statement).toMatchObject({ transactions: [], closingCents: 0 });
  });

  it("keeps the cash-only statement where it is not an IPS statement", () => {
    const statement = ownerStatementCash({ components, lines });
    expect(statement.transactions.map(row => row.lineNumber)).toEqual([1, 3, 6]);
    expect(statement).toMatchObject({ openingCents: 0, closingCents: 39049 });
  });
});
