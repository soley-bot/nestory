import { describe, expect, it } from "vitest";
import { costLinesTotal, groupCostExpenses, planCostImport, readCostSheet, type CostImportOptions } from "./cost-sheet";

const header = ["No.", "Code", "Owner Name/Property Name", "Unit ID", "Type of expense", "Supplier", "Detail of the monthly expense", "Amount"];
const sheet = {
  name: "Monthly expense",
  rows: [
    [null, null, null, null, null, null, null, 1990.63],
    header,
    [1, "PM-0001", "Owner A", "House St. 65", "Montly expense-Petty cash", "Campu", "Paying insurance_House St. 65", 65.05],
    [2, "PM-0001", "Owner A", "House St. 65", "Montly expense-Petty cash", "Pat Puthea", "Salary cleaning in Oct_House St. 65", 40],
    [3, "PM-0001", "Owner A", "House St. 65", "Montly expense", null, "owner request 2nd withdrawal for $1,400", 1400],
    [4, "pm-0002", "Owner B", "Tower #1303", "Management fee", "JT2", "Management fee to buidling", 198.8],
    [5, "PM-0002", "Owner B", "Tower #1303", "Remaining balance last month", null, "Settle remaining expense from last month", 142],
    [6, "PM-0099", "Owner C", "Flat 2", "Commission fee", "IPS", "Pay commission fee", 140],
    [7, "PM-0002", "Owner B", "Tower #9", "Montly expense-Petty cash", "EDC", "Pay for eletricity bill", 4.78],
    ["Total", null, null, null, null, null, null, 1990.63],
  ],
};

const options: CostImportOptions = {
  categories: [
    { accountClass: "expense", accountSubtype: "operating", displayName: "Cleaning", id: "cat-clean", propertyId: null },
    { accountClass: "expense", accountSubtype: "operating", displayName: "Management fees", id: "cat-mgmt", propertyId: null },
    { accountClass: "expense", accountSubtype: "operating", displayName: "Other expenses", id: "cat-other", propertyId: null },
    { accountClass: "expense", accountSubtype: "operating", displayName: "Utilities", id: "cat-util", propertyId: null },
  ] as CostImportOptions["categories"],
  existing: [],
  properties: [{ id: "p1", label: "Owner A — PM-0001" }, { id: "p2", label: "Owner B — PM-0002" }],
  units: [
    { id: "u1", label: "Unit House St. 65 — PM-0001", propertyId: "p1" },
    { id: "u2", label: "Unit House E0 — PM-0001", propertyId: "p1" },
    { id: "u3", label: "Unit Tower #1303 — PM-0002", propertyId: "p2" },
    { id: "u4", label: "Unit Tower #2806 — PM-0002", propertyId: "p2" },
  ],
  vendors: [
    { id: "v-general", label: "General Supplier" },
    { id: "v-pat", label: "PAT PUTHEA" },
    { id: "v-edc", label: "EDC" },
  ],
};

describe("cost sheet import", () => {
  const lines = readCostSheet([{ name: "Rent Collect", rows: [["No.", "Code", "Collect Payment"]] }, sheet])!;

  it("reads lines below the title row and skips totals", () => {
    expect(lines.map((line) => [line.rowNumber, line.code, line.amount])).toEqual([
      [3, "PM-0001", "65.05"], [4, "PM-0001", "40.00"], [5, "PM-0001", "1400.00"], [6, "PM-0002", "198.80"],
      [7, "PM-0002", "142.00"], [8, "PM-0099", "140.00"], [9, "PM-0002", "4.78"],
    ]);
    expect(costLinesTotal(lines)).toBe("1990.63");
    expect(readCostSheet([{ name: "Other", rows: [["Code", "Amount"]] }])).toBeNull();
  });

  it("matches property, unit, vendor and category, and leaves out lines that are not costs", () => {
    const planned = planCostImport(lines, options, "2026-11-02");
    expect(planned.map((line) => line.status)).toEqual(["ready", "ready", "not_cost", "ready", "not_cost", "review", "review"]);
    expect(planned[0]).toMatchObject({
      categoryAccountId: "cat-other", description: "Campu: Paying insurance", propertyId: "p1", unitId: "u1",
      payee: { mode: "person", personId: "v-general" },
    });
    expect(planned[1]).toMatchObject({ categoryAccountId: "cat-clean", description: "Salary cleaning in Oct", payee: { personId: "v-pat" } });
    expect(planned[2].note).toContain("Pay owner");
    expect(planned[3]).toMatchObject({ categoryAccountId: "cat-mgmt", description: "JT2: Management fee to buidling", unitId: "u3" });
    expect(planned[5].note).toBe("Property PM-0099 is not in Nestory yet.");
    expect(planned[6]).toMatchObject({ categoryAccountId: "cat-util", unitId: null });
    expect(planned[6].note).toContain("is not in property");
  });

  it("uses a one-time payee when no general supplier exists", () => {
    const planned = planCostImport(lines.slice(0, 1), { ...options, vendors: [] }, "2026-11-02");
    expect(planned[0]).toMatchObject({ description: "Paying insurance", payee: { label: "Campu", mode: "external" } });
  });

  it("marks a line already in Nestory once for each matching expense on that date", () => {
    const twice = [lines[1], { ...lines[1], rowNumber: 40 }];
    const existing = [
      { amount: 40, date: "2026-11-02", propertyId: "p1", unitId: "u1" },
      { amount: 40, date: "2026-10-02", propertyId: "p1", unitId: "u1" },
    ];
    expect(planCostImport(twice, { ...options, existing }, "2026-11-02").map((line) => line.status)).toEqual(["already", "ready"]);
  });

  it("leaves a line for staff to tick when the same cost is saved on another day", () => {
    const twice = [lines[1], { ...lines[1], rowNumber: 40 }];
    const existing = [{ amount: 40, date: "2026-11-15", propertyId: "p1", unitId: "u1" }];
    const planned = planCostImport(twice, { ...options, existing }, "2026-11-02");
    expect(planned.map((line) => [line.status, Boolean(line.possibleRepeat)])).toEqual([["ready", true], ["ready", false]]);
    expect(planned[0].note).toContain("Maybe already in Nestory on");
  });

  it("groups by payee, at most 10 lines each, with keys that repeat for the same lines", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ ...lines[1], rowNumber: 100 + index }));
    const ready = planCostImport([...many, lines[6]], options, "2026-11-02");
    const groups = groupCostExpenses(ready, "2026-11-02");
    expect(groups.map((group) => [group.payee.label, group.lines.length, group.total])).toEqual([
      ["PAT PUTHEA", 5, "200.00"], ["PAT PUTHEA", 5, "200.00"], ["PAT PUTHEA", 2, "80.00"], ["EDC", 1, "4.78"],
    ]);
    expect(new Set(groups.map((group) => group.idempotencyKey)).size).toBe(4);
    expect(groupCostExpenses(ready, "2026-11-02").map((group) => group.idempotencyKey)).toEqual(groups.map((group) => group.idempotencyKey));
    expect(groupCostExpenses(ready, "2026-11-03")[0].idempotencyKey).not.toBe(groups[0].idempotencyKey);
    expect(groups[0].idempotencyKey.length).toBeLessThanOrEqual(160);
  });

  it("leaves out repayments, withholdings and transfer corrections", () => {
    const notes = ["Settle repayment to TS7-45AP in Oct & Nov", "Withholding for Utilities & Cleaning", "Deduct for over transfer in Oct"]
      .map((detail) => planCostImport([{ ...lines[0], detail }], options, "2026-11-02")[0]);
    expect(notes.map((line) => line.status)).toEqual(["not_cost", "not_cost", "not_cost"]);
    expect(notes[0].note).toContain("Repayment");
  });

  it("uses the only unit for a spelling difference, but not for another unit number", () => {
    const single = { ...options, properties: [{ id: "p9", label: "Laurent — PM-0018" }], units: [{ id: "u9", label: "Unit Laurent #44E3 St.15 — PM-0018", propertyId: "p9" }] };
    const line = { ...lines[0], code: "PM-0018" };
    expect(planCostImport([{ ...line, unitName: "Laurent #44E3 St.130" }], single, "2026-11-02")[0]).toMatchObject({ status: "ready", unitId: "u9" });
    expect(planCostImport([{ ...line, unitName: "Anata Residence #2012" }], single, "2026-11-02")[0]).toMatchObject({ status: "review", unitId: null });
    expect(planCostImport([{ ...line, unitName: "" }], single, "2026-11-02")[0]).toMatchObject({ status: "ready", unitId: "u9" });
  });
});
