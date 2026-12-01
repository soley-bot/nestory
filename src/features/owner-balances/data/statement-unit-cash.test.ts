import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { ownerStatementCash } from "@/features/reports/data/owner-statement-cash";
import { buildOwnerCashStatementPdf } from "@/features/reports/data/pdf";
import { buildOwnerCashStatementXlsx } from "@/features/reports/data/excel";
import type { OwnerStatementLine } from "@/features/reports/data/owner-statement-report";
import type { StatementLineDetail } from "@/features/reports/data/owner-statement-transaction-details";
import { projectStatementUnit } from "./statement-unit-cash";
import { canonicalizeSignedOwnerOpeningAmount } from "../owner-balance.money";

function movement(lineNumber: number, signedAmount: string): OwnerStatementLine {
  return { id: String(lineNumber), lineNumber, lineKind: "movement", businessDate: "2026-10-14",
    signedAmount: canonicalizeSignedOwnerOpeningAmount(signedAmount), component: "ips_held_owner_cash", sources: [], description: "Account activity", sourceCount: 1 };
}

const opening = { entryCents: 0, assigned: [], lines: [] };
function cash(lines: OwnerStatementLine[], start: string, end: string) {
  return ownerStatementCash({ lines, components: [{ component: "ips_held_owner_cash",
    openingAmount: canonicalizeSignedOwnerOpeningAmount(start), closingAmount: canonicalizeSignedOwnerOpeningAmount(end) }] });
}
const detail = (unitIds: (string | null)[], name = ""): StatementLineDetail =>
  ({ unitIds, unit: "Unit 1", name, category: "Rent" });

describe("unit owner statements", () => {
  it("separates a property's two units, with its receipt, fees and contribution counted once", () => {
    const lines = ["615.38", "600.00", "-60.00", "-55.00", "700.00", "-40.00", "-45.00"].map((amount, i) => movement(i + 1, amount));
    const property = cash(lines, "0.00", "1715.38");
    const details = Object.fromEntries(lines.map(row => [row.lineNumber, detail([row.lineNumber <= 4 ? "a" : "b"])]));
    const a = projectStatementUnit(property, details, "a", opening);
    const b = projectStatementUnit(property, details, "b", opening);
    expect(a).toMatchObject({ closingCents: 110038, openingCents: 0, cashInCents: 121538, cashOutCents: 11500, depositCents: null });
    expect(a.transactions.map(row => row.balanceCents)).toEqual([61538, 121538, 115538, 110038]);
    expect(b).toMatchObject({ closingCents: 61500, cashInCents: 70000, cashOutCents: 8500 });
    expect(a.closingCents + b.closingCents).toBe(property.closingCents);
    const presentation = { unitLabel: "Unit A", unitSourceLabel: "Draft", organizationName: "IPS Cambodia", ownerName: "Owner",
      propertyLabel: "Property", transactionDetails: Object.fromEntries(a.transactions.map(row => [row.lineNumber, { unit: "Unit A", name: "Tenant A", category: "Rent" }])) };
    const period = { currency: "USD" as const, monthStart: "2026-10-01", generatedAt: "2026-11-01T00:00:00Z" };
    const pdf = Buffer.from(buildOwnerCashStatementPdf(period, presentation, a)).toString("latin1");
    const sheets = unzipSync(buildOwnerCashStatementXlsx(period, presentation, a));
    const sheet = strFromU8(sheets["xl/worksheets/sheet1.xml"]);
    for (const text of [pdf, sheet]) {
      expect(text).toContain("Unit A");
      expect(text).toContain("Draft");
      expect(text).not.toMatch(/Tenant deposits held separately|1,715\.38|1715\.38|700\.00/);
    }
    expect(pdf).toContain("1,100.38");
    expect(sheet).toContain("<v>1100.38</v>");
  });

  it("attributes carryover and prior net movements to the unit even in a quiet month", () => {
    const previous = { entryCents: 71538, assigned: [{ unitId: "a", cents: 61538 }, { unitId: null, cents: 10000 }],
      lines: [movement(-1, "600.00"), movement(-2, "-115.00"), movement(-3, "615.00")] };
    const property = cash([], "1815.38", "1815.38");
    const details = { [-1]: detail(["a"]), [-2]: detail(["a"]), [-3]: detail(["b"]) };
    expect(projectStatementUnit(property, details, "a", previous)).toMatchObject({
      openingCents: 110038, closingCents: 110038, cashInCents: 0, cashOutCents: 0, transactions: [] });
    expect(projectStatementUnit(property, details, "b", previous).openingCents).toBe(61500);
    expect(() => projectStatementUnit(property, details, "a", { ...previous, entryCents: 0 })).toThrow(/reconcile/);
  });

  it("keeps shared and unassigned cash at property level and refuses incomplete attribution", () => {
    const property = cash([movement(1, "10.00"), movement(2, "20.00"), movement(3, "30.00"), movement(4, "0.00")], "0.00", "60.00");
    const details = { 1: detail([null]), 2: detail(["a", "b"]), 3: detail(["b"]) };
    expect(projectStatementUnit(property, details, "a", opening).transactions).toEqual([]);
    expect(projectStatementUnit(property, details, "b", opening).closingCents).toBe(3000);
    expect(() => projectStatementUnit(property, { 1: details[1] }, "b", opening)).toThrow(/unavailable/);
  });
});
