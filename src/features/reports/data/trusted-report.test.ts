import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";

import type { OwnerProfitLossEvent } from "@/features/reports/data/owner-profit-loss-events.types";
import { buildTrustedReportPdf } from "./pdf";
import { buildTrustedReportXlsx } from "./excel";
import {
  buildTrustedReport,
  getTrustedReportSourceRequirements,
} from "@/features/reports/data/trusted-report";

type TrustedReportInput = Parameters<typeof buildTrustedReport>[0];

describe("Monthly Unit Profit & Loss", () => {
  it("includes a retained key credit once in property and unit income, with a credit detail and source link", () => {
    const input = reportInput();
    input.ownerProfitLossEvents!.push(event("key", {
      sourceType: "retained_deposit_owner_credit", sourceParentType: "lease_deposit",
      sourceParentId: "key-deposit", leaseId: "key-lease", signedAmountCents: BigInt(10000),
      categoryCode: "key_deposit_retained", categoryLabel: "Key deposit retained",
      categoryReportingGroup: "other", description: "Key deposit retained for owner",
      recognitionBasis: "retained_deposit_owner_credit",
    }));
    const all = buildTrustedReport(input);
    expect(all.summary.find(row => row.label === "Income")?.value).toBe("USD 500.00");
    expect(all.unitProfitLossLines?.filter(line => line.sourceType === "retained_deposit_owner_credit")).toEqual([
      expect.objectContaining({ type: "Credit", amountCents: BigInt(10000), reportingGroup: "other",
        sourceHref: "/leases/key-lease?section=rent", unitId: "unit-1" }),
    ]);
    input.viewQuery.unitId = "unit-1";
    const unit = buildTrustedReport(input);
    expect(unit.summary.find(row => row.label === "Income")?.value).toBe("USD 500.00");
    expect(unit.unitProfitLossLines?.filter(line => line.sourceType === "retained_deposit_owner_credit")).toHaveLength(1);
    input.pilotMonthlyProfitLoss = true;
    const pilot = buildTrustedReport(input);
    expect(pilot.summary.find(row => row.label === "Income")?.value).toBe("USD 500.00");
    expect(pilot.unitProfitLossLines?.filter(line => line.sourceType === "retained_deposit_owner_credit")).toHaveLength(1);
    const sheet = strFromU8(unzipSync(buildTrustedReportXlsx(pilot))["xl/worksheets/sheet1.xml"]!);
    const pdf = Buffer.from(buildTrustedReportPdf({ organizationName: "Example", report: pilot })).toString("latin1");
    for (const exported of [sheet, pdf]) {
      expect(exported).toContain("Key deposit retained");
      expect(exported).toContain("Credit");
      expect(exported).toContain("100.00");
      expect(exported).toContain("500.00");
    }
    input.ownerProfitLossEvents![5].unitId = null;
    const otherScope = buildTrustedReport(input);
    expect(otherScope.summary.find(row => row.label === "Income")?.value).toBe("USD 400.00");
    expect(otherScope.unitProfitLossLines?.some(line => line.sourceType === "retained_deposit_owner_credit")).toBe(false);
  });
  it("shows effective Pilot expenses on screen and in both exports", () => {
    const input = reportInput();
    input.viewQuery.unitId = "unit-1";
    const cost: Partial<OwnerProfitLossEvent> = {
      categoryCode: "cleaning", categoryLabel: "Cleaning", categoryReportingGroup: "maintenance",
      sourceType: "owner_invoice_line", economicClass: "owner_expense", signedAmountCents: BigInt(4000),
    };
    const original = event("original", { ...cost, description: "Reversed cleaning" });
    const reversal = event("reversal", { ...cost, sourceType: "expense_customer_adjustment",
      description: "Cancelled vendor", reversalOfId: original.sourceId, reversalSourceType: original.sourceType,
      isReversal: true, signedAmountCents: BigInt(-4000) });
    input.ownerProfitLossEvents = [
      event("rent", { signedAmountCents: BigInt(70000) }),
      event("fee", { ...cost, sourceType: "management_fee_occurrence", categoryCode: "management_fee",
        categoryLabel: "Management fee", description: "Management fee", signedAmountCents: BigInt(7000) }),
      original, reversal, event("replacement", { ...cost, description: "Confirmed cleaning" }),
      event("other", { ...cost, description: "AC cleaning", signedAmountCents: BigInt(4500) }),
    ];
    expect(buildTrustedReport(input).unitProfitLossLines).toHaveLength(6);
    input.pilotMonthlyProfitLoss = true;
    const report = buildTrustedReport(input);
    expect(report.summary.slice(0, 3).map(metric => metric.value)).toEqual(["USD 700.00", "USD 155.00", "USD 545.00"]);
    expect(report.unitProfitLossLines?.map(line => line.id).sort()).toEqual([
      "management_fee_occurrence:fee", "owner_invoice_line:other", "owner_invoice_line:replacement", "tenant_invoice_line:rent",
    ]);
    const sheet = strFromU8(unzipSync(buildTrustedReportXlsx(report))["xl/worksheets/sheet1.xml"]!);
    const pdf = Buffer.from(buildTrustedReportPdf({ organizationName: "Example", report })).toString("latin1");
    for (const exported of [sheet, pdf]) {
      expect(exported).toContain("rental month");
      for (const amount of ["40.00", "45.00", "155.00", "545.00"]) expect(exported).toContain(amount);
      expect(exported).toContain("Confirmed cleaning");
      expect(exported).toContain("AC cleaning");
      expect(exported).not.toContain("Reversed cleaning");
      expect(exported).not.toContain("Cancelled vendor");
    }
    const partial = buildTrustedReport({ ...input, ownerProfitLossEvents: [original, { ...reversal, signedAmountCents: BigInt(-2000) }] });
    expect(partial.unitProfitLossLines?.map(line => [line.id, line.amountCents])).toEqual([[original.eventKey, BigInt(2000)]]);
    expect(partial.rows.flatMap(row => row.sourceLinks).map(source => source.id)).not.toContain(reversal.sourceId);
    const credit = buildTrustedReport({ ...input, ownerProfitLossEvents: [reversal] });
    expect(credit.unitProfitLossLines?.[0]).toMatchObject({ type: "Credit", description: "Cleaning", amountCents: BigInt(-4000) });
    for (const changes of [{ reversalOfId: "missing" },
      { unitId: null }, { periodStart: "2026-06-01" }, { categoryCode: "repairs" }]) {
      const exceptions = buildTrustedReport({ ...input, ownerProfitLossEvents: [original, { ...reversal, ...changes }] });
      expect(exceptions.unitProfitLossLines?.map(line => line.id)).toContain(original.eventKey);
    }
  });
  it("uses linked owner names and property names for the export heading", () => {
    const input = reportInput();
    input.owners = [{ id: "ownership-1", property_id: "property-1", person_id: "owner-1", ownership_label: null, ownership_percent: 100 }];
    input.people = [{ id: "owner-1", display_name: "Example Owner" }];
    expect(buildTrustedReport(input).unitProfitLossOwnerProperties).toContainEqual({ ownerName: "Example Owner", propertyName: "Property One" });
  });
  it("loads owner identities alongside units and the recognized owner P&L authority", () => {
    const requirements = getTrustedReportSourceRequirements("unit-profit-loss");

    expect(
      Object.entries(requirements)
        .filter(([, enabled]) => enabled)
        .map(([key]) => key)
        .toSorted(),
    ).toEqual(["ownerProfitLossEvents", "owners", "people", "units"]);
  });

  it("shows signed recognition by unit and explicit property-level scope", () => {
    const report = buildTrustedReport(reportInput());

    expect(report).toMatchObject({
      exportFilenameBase: "unit-profit-loss",
      kind: "unit-profit-loss",
      title: "Monthly Unit Profit & Loss",
    });
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({
      cells: {
        expenses: "USD 40.00",
        income: "USD 400.00",
        netIncome: "USD 360.00",
        property: "P1 - Property One",
        unit: "Unit A1",
      },
      href: "/units/unit-1",
      id: "unit-1",
      tone: "success",
    });
    expect(report.rows[1]).toMatchObject({
      cells: {
        expenses: "USD 120.00",
        income: "USD 0.00",
        netIncome: "-USD 120.00",
        property: "P1 - Property One",
        unit: "Property-level",
      },
      href: "/properties/property-1",
      id: "property-level:property-1",
      tone: "danger",
    });
    expect(report.summary.map(({ label, value }) => [label, value])).toEqual([
      ["Income", "USD 400.00"],
      ["Expenses", "USD 160.00"],
      ["Net income", "USD 240.00"],
      ["Scopes", "2"],
    ]);
    expect(report.totalsTraceLabel).toContain("5 recognized owner event");
    expect(report.totalsTraceLabel).toContain("1 property-level event");
  });

  it("keeps reversal signs and immutable source identities in detail", () => {
    const report = buildTrustedReport(reportInput());

    expect(report.unitProfitLossLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          amountCents: BigInt(-10_000),
          direction: "income",
          id: "tenant_invoice_line:rent-reversal",
        }),
        expect.objectContaining({
          amountCents: BigInt(-1_000),
          direction: "expense",
          id: "management_fee_occurrence:fee-reversal",
        }),
        expect.objectContaining({
          amountCents: BigInt(12_000),
          direction: "expense",
          id: "owner_invoice_line:owner-expense",
          unit: "Property-level",
        }),
      ]),
    );
    expect(
      report.rows.flatMap((row) => row.sourceLinks).map(({ recordType }) => recordType),
    ).toEqual(
      expect.arrayContaining(["income-obligation", "expense-obligation"]),
    );
  });

  it("shows the configured category label while retaining stable report identity", () => {
    const input = reportInput();
    const customExpense = input.ownerProfitLossEvents?.find(
      ({ sourceId }) => sourceId === "owner-expense",
    );
    Object.assign(customExpense ?? {}, {
      categoryCode: "custom_grounds_authority",
      categoryId: "category-grounds",
      categoryLabel: "Grounds care",
      categoryReportingGroup: "maintenance",
    });

    const report = buildTrustedReport(input);

    expect(report.unitProfitLossLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "Grounds care",
          categoryCode: "custom_grounds_authority",
          id: "owner_invoice_line:owner-expense",
          reportingGroup: "maintenance",
        }),
      ]),
    );
    expect(report.rows.flatMap((row) => row.sourceLinks)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "owner-expense",
          label: "Maintenance · Grounds care owner bill line",
        }),
      ]),
    );
  });

  it("excludes shared property costs from a separate unit report and identifies the omission", () => {
    const input = reportInput();
    input.viewQuery.unitId = "unit-1";
    input.properties.push({
      code: "P2",
      id: "property-2",
      name: "Property Two",
      owner: null,
      property_type: "Apartment",
      status: "active",
    });
    input.ownerProfitLossEvents?.push(
      event("other-property-expense", {
        economicClass: "owner_expense",
        propertyId: "property-2",
        signedAmountCents: BigInt(99_900),
        sourceType: "owner_invoice_line",
        unitId: null,
      }),
    );

    const report = buildTrustedReport(input);

    expect(report.rows.map(({ id }) => id)).toEqual(["unit-1"]);
    expect(report.summary.find(({ label }) => label === "Expenses")?.value).toBe(
      "USD 40.00",
    );
    expect(report.unitProfitLossLines).toHaveLength(4);
    expect(report.unitProfitLossScopeNote).toContain("1 unassigned property transaction");
    expect(report.unitProfitLossOwnerProperties?.map(row => row.propertyName)).toEqual(["Property One"]);
  });

  it("generates independent reports for two units without duplicating shared costs", () => {
    const input = reportInput();
    input.units.push({ ...input.units[0], id: "unit-2", unit_number: "A2" });
    input.ownerProfitLossEvents?.push(
      event("unit-two-rent", { unitId: "unit-2", signedAmountCents: BigInt(70_000) }),
      event("unit-two-cost", { unitId: "unit-2", economicClass: "owner_expense", signedAmountCents: BigInt(7_000), sourceType: "owner_invoice_line" }),
    );
    const combined = buildTrustedReport(input);
    const separate = ["unit-1", "unit-2"].map(unitId => buildTrustedReport({ ...input, viewQuery: { ...input.viewQuery, unitId } }));
    expect(separate.map(report => report.summary.slice(0, 3).map(metric => metric.value))).toEqual([
      ["USD 400.00", "USD 40.00", "USD 360.00"],
      ["USD 700.00", "USD 70.00", "USD 630.00"],
    ]);
    expect(separate.map(report => report.unitProfitLossLines?.map(line => line.unitId))).toEqual([
      ["unit-1", "unit-1", "unit-1", "unit-1"], ["unit-2", "unit-2"],
    ]);
    expect(separate[0].scopeLabel).toContain("Unit A1");
    expect(separate[1].scopeLabel).toContain("Unit A2");
    const separateCents = separate.flatMap(report => report.unitProfitLossLines ?? []).reduce((sum, line) => sum + line.amountCents, BigInt(0));
    const combinedCents = combined.unitProfitLossLines!.reduce((sum, line) => sum + line.amountCents, BigInt(0));
    expect(combinedCents - separateCents).toBe(BigInt(12_000));
  });

  it("formats exact bigint cents beyond Number.MAX_SAFE_INTEGER", () => {
    const input = reportInput();
    input.ownerProfitLossEvents = [
      event("large-income", {
        signedAmountCents: BigInt("900719925474099300"),
      }),
      event("large-expense", {
        economicClass: "owner_expense",
        signedAmountCents: BigInt("900719925474099101"),
        sourceType: "owner_invoice_line",
      }),
    ];

    const report = buildTrustedReport(input);

    expect(report.rows[0]?.cells).toMatchObject({
      expenses: "USD 9,007,199,254,740,991.01",
      income: "USD 9,007,199,254,740,993.00",
      netIncome: "USD 1.99",
    });
  });

  it("includes combined transaction detail for all-unit scope", () => {
    const input = reportInput();
    input.viewQuery.unitId = "all";

    const report = buildTrustedReport(input);

    expect(report.unitProfitLossDetailScope).toBeUndefined();
    expect(report.unitProfitLossLines).toHaveLength(5);
    expect(report.unitProfitLossLines?.some((line) => line.unit === "Property-level")).toBe(true);
  });
});

function event(
  sourceId: string,
  overrides: Partial<OwnerProfitLossEvent> = {},
): OwnerProfitLossEvent {
  const sourceType = overrides.sourceType ?? "tenant_invoice_line";

  return {
    categoryCode: "rent",
    categoryId: null,
    categoryLabel: "Rent",
    categoryReportingGroup: "rent",
    contractVersion: "owner_profit_loss_events.v2",
    currency: "USD",
    description: "Tenant - Rent",
    economicClass: "owner_income",
    eventKey: `${sourceType}:${sourceId}`,
    isReversal: false,
    leaseId: null,
    organizationId: "organization-1",
    periodStart: "2026-07-01",
    propertyId: "property-1",
    recognitionBasis: "tenant_invoice_issued",
    recognizedOn: "2026-07-15",
    reversalOfId: null,
    reversalSourceType: null,
    signedAmountCents: BigInt(50_000),
    sourceId,
    sourceParentId: null,
    sourceParentType: null,
    sourceType,
    unitId: "unit-1",
    ...overrides,
  };
}

function reportInput(): TrustedReportInput {
  return {
    documents: [],
    generatedAt: "2026-08-01T00:00:00.000Z",
    ledgerEntries: [],
    leases: [],
    maintenanceTasks: [],
    ownerProfitLossEvents: [
      event("rent-original"),
      event("rent-reversal", {
        isReversal: true,
        reversalOfId: "rent-original",
        reversalSourceType: "tenant_invoice_line",
        signedAmountCents: BigInt(-10_000),
      }),
      event("fee-original", {
        categoryCode: "management_fee",
        description: "Management fee",
        economicClass: "owner_expense",
        recognitionBasis: "management_fee_earned_at_invoice_issuance",
        signedAmountCents: BigInt(5_000),
        sourceType: "management_fee_occurrence",
      }),
      event("fee-reversal", {
        categoryCode: "management_fee",
        description: "Management fee",
        economicClass: "owner_expense",
        isReversal: true,
        recognitionBasis: "management_fee_earned_at_invoice_issuance",
        reversalOfId: "fee-original",
        reversalSourceType: "management_fee_occurrence",
        signedAmountCents: BigInt(-1_000),
        sourceType: "management_fee_occurrence",
      }),
      event("owner-expense", {
        categoryCode: "repairs_maintenance",
        description: "Company-advanced roof repair",
        economicClass: "owner_expense",
        recognitionBasis: "owner_responsibility_obligation",
        signedAmountCents: BigInt(12_000),
        sourceType: "owner_invoice_line",
        unitId: null,
      }),
    ],
    owners: [],
    people: [],
    periodEnd: "2026-07-31",
    periodStart: "2026-07-01",
    properties: [
      {
        code: "P1",
        id: "property-1",
        name: "Property One",
        owner: null,
        property_type: "Apartment",
        status: "active",
      },
    ],
    propertyCashEvents: [],
    timelineEvents: [],
    units: [
      {
        current_rent_amount: null,
        current_rent_currency: null,
        floor: "1",
        id: "unit-1",
        property_id: "property-1",
        size_sqm: 50,
        status: "occupied",
        unit_number: "A1",
      },
    ],
    viewQuery: {
      month: "2026-07",
      ownerPersonId: "all",
      peopleArchiveState: "active",
      peopleView: "relationship",
      propertyId: "all",
      report: "unit-profit-loss",
      status: "all",
      unitId: "all",
    },
  };
}
