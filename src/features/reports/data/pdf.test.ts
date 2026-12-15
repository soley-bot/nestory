import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildLegacyOwnerStatementPdf,
  buildOwnerStatementPdf,
  buildTrustedReportPdf,
} from "@/features/reports/data/pdf";
import { mapOwnerStatementPublicationPayload } from "@/features/reports/data/owner-statement-report";
import { ownerStatementPublicationPayload } from "@/features/reports/data/owner-statement-report.test-fixture";
import type { TrustedReport } from "@/features/reports/reports.types";
import { isContainedPdf } from "@/lib/uploads/pdf-containment";
import { unicodeTextCommands } from "./pdf-unicode-font";
import { canonicalizeSignedOwnerOpeningAmount as money } from "@/features/owner-balances/owner-balance.money";

describe("trusted report PDF export", () => {
  it("shapes Khmer consistently after a Latin label", () => {
    const glyphs = (text: string) => [...unicodeTextCommands(text, 0, 0, 9).join("\n")
      .matchAll(/<([0-9a-f]{4})> Tj/g)].map(match => match[1]);
    const khmer = glyphs("ភ្នំពេញ");
    expect(glyphs("Café ភ្នំពេញ").slice(-khmer.length)).toEqual(khmer);
  });
  it("preserves Khmer and accented identities in the downloadable report", () => {
    const report = monthlyOwnerActivityReport();
    report.rows[0]!.cells.owner = "សុខា";
    report.rows[0]!.cells.property = "ផ្ទះ";
    const bytes = buildTrustedReportPdf({ organizationName: "Café ភ្នំពេញ", report });
    const text = unicodePdfText(bytes);
    expect(text).toContain("Café ភ្នំពេញ");
    expect(text).toContain("សុខា");
    expect(text).toContain("ផ្ទះ");
    expect(isContainedPdf(bytes)).toBe(true);
  });
  it("rejects unsupported glyphs instead of silently removing an identity", () => {
    expect(() => buildTrustedReportPdf({ organizationName: "漢字", report: monthlyOwnerActivityReport() }))
      .toThrow("Download Excel to preserve the original names");
  });
  it("keeps P&L summary text clear of the repeated table header after a page break", () => {
    const report = monthlyOwnerActivityReport();
    report.kind = "unit-profit-loss";
    report.unitProfitLossLines = Array.from({ length: 16 }, (_, index) => ({
      id: `rent-${index}`, amountCents: BigInt(10000), category: "Rent", categoryCode: "rent", categoryId: null,
      currency: "USD", date: "2026-10-01", description: "October rent", direction: "income", property: "House", reportingGroup: "rent", unit: "A1",
    }));
    report.unitProfitLossFunding = { contributionCents: BigInt(30000), remainingBalanceCents: BigInt(0) };
    const bytes = buildTrustedReportPdf({ organizationName: "Sample Operations", report });
    const pdf = Buffer.from(bytes).toString("latin1");
    const pages = [...pdf.matchAll(/\nstream\n([\s\S]*?)\nendstream/g)].map(match => match[1]!);
    expect(pages.length).toBeGreaterThan(1);
    const summaryPage = pages.at(-1)!;
    const text = [...summaryPage.matchAll(/BT \/F[12] ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm \((.*)\) Tj ET/g)]
      .map(match => ({ size: Number(match[1]), y: Number(match[3]), text: match[4]! }));
    const header = text.find(item => item.text === "Account")!;
    const total = text.find(item => item.text === "Net operating income")!;
    expect(total.y + total.size).toBeLessThan(header.y - header.size - 4);
    expect(summaryPage).toContain("USD 1,600.00");
    expect(summaryPage).toContain("USD 300.00");
    expect(isContainedPdf(bytes)).toBe(true);
  });
  it("preserves every owner activity amount and all six summary totals in readable panels", () => {
    const report = monthlyOwnerActivityReport();
    const metrics = [
      { key: "rent", label: "Rent", value: "USD 100,000.01" },
      { key: "managementFees", label: "Management fee", value: "-USD 123,456.78" },
      { key: "propertyCosts", label: "Property costs", value: "USD 1,234,567.89" },
      { key: "withdrawals", label: "Owner distributions", value: "-USD 9,876,543.21" },
      { key: "ownerFunding", label: "Owner funding", value: "USD 123,456,789,012.34" },
      { key: "netChange", label: "Net change", value: "-USD 987,654,321,098.76" },
    ];
    report.columns = [
      { key: "property", label: "Property" },
      { key: "owner", label: "Owner" },
      ...metrics.map(({ key, label }) => ({ key, label, align: "right" as const })),
    ];
    report.rows[0]!.cells = { ...report.rows[0]!.cells, ...Object.fromEntries(metrics.map(({ key, value }) => [key, value])) };
    report.summary = metrics.map(({ label, value }) => ({ label, value, detail: label, sourceCount: 1 }));
    const bytes = buildTrustedReportPdf({ organizationName: "Nestory", report });
    const pdf = Buffer.from(bytes).toString("latin1");
    const texts = [...pdf.matchAll(/BT \/F[12] ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm \((.*)\) Tj ET/g)]
      .map((match) => ({ size: Number(match[1]), x: Number(match[2]), y: Number(match[3]), text: match[4]! }));
    expect(isContainedPdf(bytes)).toBe(true);
    expect(pdf).toContain("columns 1-4");
    expect(pdf).toContain("columns 5-8");
    expect(pdf).toContain("/Count 2");
    for (const { label, value } of metrics) {
      expect(texts.filter((text) => text.y === 423 && text.text === label.toUpperCase())).toHaveLength(2);
      expect(texts.filter((text) => text.y === 410 && text.text === value)).toHaveLength(2);
      expect(texts.filter((text) => text.y < 350 && text.text === value)).toHaveLength(1);
    }
    expect(texts.filter((text) => text.text.includes("USD") && text.text.includes("..."))).toHaveLength(0);
    const tableLabels = texts.filter((text) => text.y < 350 && report.columns.some((column) => column.label === text.text));
    expect(tableLabels.map((text) => text.text)).toEqual(report.columns.map((column) => column.label));
  });
  it("keeps wide report columns readable across repeated record panels", () => {
    const report = monthlyOwnerActivityReport();
    report.kind = "transactions";
    report.columns = Array.from({ length: 11 }, (_, index) => ({ key: `field${index}`, label: `Field ${index}` }));
    report.rows = [{ ...report.rows[0]!, title: "Receipt A", sourceLinks: [], cells: Object.fromEntries(report.columns.map((column, index) => [column.key, `value${index}`])) }];
    const bytes = buildTrustedReportPdf({ organizationName: "Nestory", report });
    expect(isContainedPdf(bytes)).toBe(true);
    const pdf = Buffer.from(bytes).toString("latin1");
    expect(pdf).toContain("columns 1-5");
    expect(pdf).toContain("columns 11-11");
    expect(pdf).toContain("value10");
  });
  it("keeps wrapped metadata and purpose readable without technical source pages", () => {
    const report = monthlyOwnerActivityReport();
    report.periodLabel = "01 October 2026 through 31 October 2026 (business date, inclusive)";
    report.description = "Purpose text " + "explaining charges and receipts for the selected reporting period. ".repeat(4);
    report.totalsTraceLabel = "Trace evidence " + "links each total to the scoped invoice and receipt records. ".repeat(4);
    report.summary = [{ label: "Total charges", value: "USD 850.00", detail: "Charges", sourceCount: 1 }];
    report.rows[0]!.sourceLinks = [{ id: "40000000-0000-0000-0000-000000000077", label: "Invoice 1", recordType: "income-obligation", href: "/rent-income?invoiceId=invoice-1" }];
    const pdf = Buffer.from(buildTrustedReportPdf({ organizationName: "IPS", report })).toString("latin1");
    const texts = [...pdf.matchAll(/BT \/F[12] ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm \((.*)\) Tj ET/g)]
      .map((match) => ({ size: Number(match[1]), x: Number(match[2]), y: Number(match[3]), text: match[4]! }));
    const purpose = texts.filter((text) => text.size === 8.6);
    expect(purpose.length).toBe(2);
    expect(Math.min(...purpose.map((text) => text.y))).toBeGreaterThan(438);
    const period = texts.filter((text) => text.size === 8.5 && text.x === 306);
    expect(period.length).toBe(2);
    expect(period.every((text) => text.y >= 491 && text.y <= 501)).toBe(true);
    expect(pdf).toContain("/Count 1");
    expect(pdf).toContain("USD 850.00");
    for (const hidden of ["SOURCE TRACE", "SOURCE ROWS", "source rows", "TRACEABLE", "Trace evidence", "40000000-0000-0000-0000-000000000077", "income-obligation", "/rent-income?invoiceId", "Nestory"]) {
      expect(pdf).not.toContain(hidden);
    }
    expect(texts.some((text) => text.text === "IPS")).toBe(true);
    expect(isContainedPdf(Buffer.from(pdf, "latin1"))).toBe(true);
  });
  it("renders Owner activity metadata and rows", () => {
    const bytes = buildTrustedReportPdf({
      organizationName: "Sokha Property Services",
      report: monthlyOwnerActivityReport(),
    });
    const pdf = Buffer.from(bytes).toString("latin1");

    expect(isContainedPdf(bytes)).toBe(true);
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("Owner activity - Sokha Property Services");
    expect(pdf).toContain("RIV / Riverside Apartments");
    expect(pdf).toContain("USD 200.00");
    expect(pdf).toContain("xref");
  });

  it("omits a source appendix when rows have no source links", () => {
    const pdf = Buffer.from(
      buildTrustedReportPdf({
        organizationName: "Sokha Property Services",
        report: monthlyOwnerActivityReport(),
      }),
    ).toString("latin1");

    expect(pdf).toContain("/Count 1");
    expect(pdf).not.toContain("SOURCE TRACE");
  });
});

describe("official owner statement PDF", () => {
  it("reproduces pre-Unicode statement bytes for interrupted uploads", () => {
    const model = mapOwnerStatementPublicationPayload(structuredClone(ownerStatementPublicationPayload));
    const cases = [
      [{ organizationName: "Independent Property Service", ownerName: "XIA YIXUAN", propertyLabel: "The PEAK #2807" }, "1a727b6047290160fb9bc9c8dbb7e9c016a381797e43aec636213cf516aa32e3"],
      [{ organizationName: "Café ភ្នំពេញ", ownerName: "សុខា", propertyLabel: "ផ្ទះ" }, "edcb549342e3b9c3fd90ee8863ae7b3c6ecb748f27553115e1250b3a74ba179f"],
      [{ organizationName: "Café — D’Amour", ownerName: "Renée “Sokha”", propertyLabel: "Crème-Brûlée / Central Residence" }, "7c5ce8d03088116f7e7256c4c9cb990218a1498d61517897a3ed9074ce6af8c5"],
      [{ organizationName: "A very long company name with Café and Khmer ភ្នំពេញ that should truncate at the page margin", ownerName: "A very long owner name with punctuation and Khmer សុខា that should be ellipsized", propertyLabel: "A very long property label / building name / unit number / with repeated details and Café ភ្នំពេញ that should wrap or ellipsize" }, "ffe4b4af504d731be19e8c20bf0d8266adb691d2f7eb3df563e59684e60f5c94"],
      [{ organizationName: "Building /F3 unit", ownerName: "Owner", propertyLabel: "Property" }, "380c6479499a181c2720b02caced2fa945629017ac088fc92f68504a548dce57"],
    ] as const;
    for (const [presentation, expectedHash] of cases) {
      expect(createHash("sha256").update(buildLegacyOwnerStatementPdf(model, presentation)).digest("hex"))
        .toBe(expectedHash);
    }
    const asciiMarkerPdf = buildOwnerStatementPdf(model, cases[4][0]);
    expect(createHash("sha256").update(asciiMarkerPdf).digest("hex")).toBe(cases[4][1]);
    expect(Buffer.from(asciiMarkerPdf).toString("latin1")).not.toContain("/FontFile2");

    const transactionModel = structuredClone(model);
    transactionModel.lines = [{ ...transactionModel.lines[0]!, lineKind: "movement", signedAmount: money("-40.00") }];
    transactionModel.components[0]!.movementAmount = money("-40.00");
    transactionModel.components[0]!.closingAmount = money("1210.00");
    const transactionPresentation = {
      organizationName: "Café ភ្នំពេញ", ownerName: "សុខា", propertyLabel: "Crème-Brûlée / Central Residence",
      transactionDetails: { 1: {
        unit: "A long unit name with punctuation — and Khmer ភ្នំពេញ plus more words to wrap",
        name: "Renée សុខា with a very long name that should wrap across several table rows",
        category: "Maintenance — repairs and inspection with Café and Khmer ផ្ទះ over many words",
      } },
    };
    expect(createHash("sha256").update(buildLegacyOwnerStatementPdf(transactionModel, transactionPresentation)).digest("hex"))
      .toBe("e636dd09248765c8f36b0e2c5f9967eac78d948dbe8ca366da5210f2f01d160a");
    expect(unicodePdfText(buildOwnerStatementPdf(model, cases[1][0]))).toContain("Café ភ្នំពេញ");
  });
  it("preserves Khmer owner and property names in the published statement", () => {
    const model = mapOwnerStatementPublicationPayload(structuredClone(ownerStatementPublicationPayload));
    const bytes = buildOwnerStatementPdf(model, {
      organizationName: "Café ភ្នំពេញ",
      ownerName: "សុខា",
      propertyLabel: "ផ្ទះ",
    });
    const text = unicodePdfText(bytes);
    expect(text).toContain("Café ភ្នំពេញ");
    expect(text).toContain("សុខា");
    expect(text).toContain("ផ្ទះ");
    expect(isContainedPdf(bytes)).toBe(true);
  });
  it("renders a branded cash register with human-readable scope and no internal trace", () => {
    const model = mapOwnerStatementPublicationPayload(
      structuredClone(ownerStatementPublicationPayload),
    );
    const presentation = {
      organizationName: "Independent Property Service",
      ownerName: "XIA YIXUAN",
      propertyLabel: "The PEAK #2807",
    };
    const first = buildOwnerStatementPdf(model, presentation);
    const second = buildOwnerStatementPdf(model, presentation);
    const text = Buffer.from(first).toString("latin1");

    expect(first).toEqual(second);
    expect(isContainedPdf(first)).toBe(true);
    expect(text).toContain("Owner Statement");
    expect(text).toContain("Independent Property Service");
    expect(text).toContain("XIA YIXUAN");
    expect(text).toContain("The PEAK #2807");
    expect(text).not.toContain(model.statementNumber);
    expect(text).not.toContain(model.generatedAt);
    expect(text).toContain("Cash Out");
    expect(text).toContain("Cash In");
    expect(text).toContain("Balance");
    expect(text).not.toContain(model.organizationId);
    expect(text).not.toContain(model.ownerPersonId);
    expect(text).not.toContain(model.propertyId);
    expect(text).not.toContain("SOURCE TRACE");
    expect(text).toContain("Page 1 of 1");
    expect(text).toContain("Category");
  });

  it("embeds the uploaded company logo as an image in the statement header", () => {
    const model = mapOwnerStatementPublicationPayload(
      structuredClone(ownerStatementPublicationPayload),
    );
    const pdf = buildOwnerStatementPdf(model, {
      logo: {
        bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
        height: 120,
        width: 240,
      },
      organizationName: "Independent Property Service",
      ownerName: "XIA YIXUAN",
      propertyLabel: "The PEAK #2807",
    });
    const text = Buffer.from(pdf).toString("latin1");

    expect(text).toContain("/Subtype /Image");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("/Logo Do");
  });
});

function monthlyOwnerActivityReport(): TrustedReport {
  return {
    columns: [
      { key: "property", label: "Property" },
      { key: "owner", label: "Owner" },
      { align: "right", key: "netChange", label: "Net change" },
    ],
    description: "Monthly owner activity.",
    emptyDescription: "No activity.",
    emptyTitle: "No owner activity",
    exportFilenameBase: "monthly-owner-activity",
    generatedAt: "2026-08-04T00:00:00.000Z",
    kind: "monthly-owner-activity",
    periodLabel: "01 Aug 2026 - 31 Aug 2026",
    rows: [
      {
        cells: {
          netChange: "USD 200.00",
          owner: "Maly Chen",
          property: "RIV / Riverside Apartments",
        },
        id: "property-1",
        sourceCount: 4,
        sourceLinks: [],
        sourceSummary: "4 account entries",
        title: "RIV / Riverside Apartments",
      },
    ],
    scopeLabel: "All properties",
    summary: [],
    title: "Owner activity",
    totalsTraceLabel: "Totals trace to property account entries.",
  };
}

// ActualText preserves logical text when complex-script glyphs are reordered.
function unicodePdfText(bytes: Uint8Array) {
  return [...Buffer.from(bytes).toString('latin1').matchAll(/\/ActualText <FEFF([0-9A-F]+)>/g)]
    .map((match) => Buffer.from(match[1]!, 'hex').swap16().toString('utf16le')).join('\n');
}
