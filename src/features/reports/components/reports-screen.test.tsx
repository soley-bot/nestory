/* @vitest-environment jsdom */

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ReportBuilderScreen } from "@/features/reports/components/reports-screen";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { prepareTrustedReportForScreen } from "@/features/reports/data/reports";
import type {
  ReportsScreenData,
  ReportsViewQuery,
  TrustedReport,
} from "@/features/reports/reports.types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/reports/unit-profit-loss" }));

afterEach(cleanup);

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

class ResizeObserverStub {
  disconnect() {}
  observe() {}
  unobserve() {}
}

describe("Reports screen", () => {
  it("starts with separate unit reports instead of a combined property table", () => {
    renderReport({ viewQuery: query({ unitId: "all" }) });
    expect(screen.getByRole("heading", { name: "One P&L for each unit" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "P1 / Unit A1" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download PDFs" }).getAttribute("href")).toContain("unitIds=unit-1");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
  });
  it.each([[1, 2], [2, 1]])("hides generation %i report data inside a generation %i workspace before polling", (reportGeneration, sessionGeneration) => {
    const fetchStatus = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    try {
      renderReport({ report: { ...unitProfitLossReport(), financialGeneration: reportGeneration }, sessionGeneration });
      expect(screen.getByRole("alert").textContent).toContain("Reload");
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
    } finally { fetchStatus.mockRestore(); }
  });
  it("keeps all six collection totals, scope and exports visible in the denser layout", async () => {
    const report = ownerActivityReport();
    report.kind = "rent-collections";
    report.summary = ["Charges", "Received", "Deposit applied", "Outstanding", "Credit", "Invoices"].map((label, index) => ({ label, value: String(index + 1), detail: "Fixture total", sourceCount: 1 }));
    renderReport({ report, viewQuery: query({ report: "rent-collections", propertyId: "property-1", dateFrom: "2026-07-01", dateTo: "2026-07-31" }) });
    const totals = screen.getByRole("region", { name: "Report totals" });
    for (const metric of report.summary) {
      expect(within(totals).getByText(metric.label)).toBeTruthy();
      expect(within(totals).getByText(metric.value)).toBeTruthy();
    }
    expect(screen.getByText(/All properties.*01 Jul 2026/)).toBeTruthy();
    expect(screen.getByText("Rent invoices issued in this period, with payments and balances as of now.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Report filters" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("menuitem", { name: "PDF report" }).getAttribute("href")).toContain("propertyId=property-1");
  });

  it("opens directly in the reference account table with compact controls", async () => {
    const user = userEvent.setup();
    const report = unitProfitLossReport();
    report.unitProfitLossLines = [{ amountCents: BigInt(6500), category: "Repairs", categoryCode: "repairs", categoryId: null, currency: "USD", date: "2026-07-09", description: "Roof repair", direction: "expense", id: "event-1", property: "Property One", reportingGroup: "expenses", unit: "Property-level" }];
    renderReport({ report });
    expect(screen.getByRole("heading", { name: "Profit & loss detail", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("region", { name: "Report totals" })).toBeNull();
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Account", "Date", "Type", "Name", "Unit", "Memo", "Amount"]);
    expect(screen.getByRole("link", { name: "All reports" }).getAttribute("href")).toBe("/reports");
    expect(screen.getByRole("button", { name: "Report month" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter report by property" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter report by unit" })).toBeTruthy();
    expect(screen.queryByText("Roof repair")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Operating expenses: Repairs" }));
    expect(screen.getByText("Roof repair")).toBeTruthy();
  });

  it("keeps unavailable owner balances visible below operating profit", () => {
    const report = unitProfitLossReport();
    report.unitProfitLossLines = [];
    report.unitProfitLossFunding = { contributionCents: BigInt(68200), remainingBalanceCents: null, unavailableReason: "Unit allocation is unresolved." };
    renderReport({ report });
    expect(screen.getByRole("status").textContent).toBe("Unit allocation is unresolved.");
    expect(screen.getByRole("row", { name: "Opening account activity Unavailable" })).toBeTruthy();
    expect(screen.queryByRole("row", { name: "Net income Unavailable" })).toBeNull();
    expect(screen.getByText("Accrual basis")).toBeTruthy();
  });

  it("opens current accrual guidance from the custom header without losing report warnings or filters", async () => {
    const user = userEvent.setup();
    const report = unitProfitLossReport();
    report.unitProfitLossLines = [];
    report.unitProfitLossFunding = { contributionCents: BigInt(68200), remainingBalanceCents: null, unavailableReason: "Unit allocation is unresolved." };
    renderReport({ report, viewQuery: query({ propertyId: "property-1", unitId: "unit-1" }) });
    const help = screen.getByRole("button", { name: "Help with this page" });
    help.focus();
    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Profit & loss detail" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);
    await user.click(within(dialog).getByText("Can I switch to Cash?"));
    expect(within(dialog).getByText(/Cash selection is not available/).closest("details")?.open).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(help);
    expect(screen.getByRole("status").textContent).toBe("Unit allocation is unresolved.");
    expect(screen.getByRole("row", { name: "Opening account activity Unavailable" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter report by unit" }).textContent).toContain("Unit A1");
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("menuitem", { name: "PDF report" }).getAttribute("href")).toContain("propertyId=property-1&unitId=unit-1");
  });

  it("hides the report and exports when scope validation fails", () => {
    const report = unitProfitLossReport();
    report.scopeValidation = { code: "invalid", message: "Choose a valid unit." };
    renderReport({ report });
    expect(screen.getByRole("alert").textContent).toContain("Choose a valid unit.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
  });

  it("shows the totals and export with a warning that links a missing rent bill to its lease", () => {
    const report = unitProfitLossReport();
    report.billingWarning = "Rent bill missing. Totals may be incomplete.";
    report.billingGaps = [{ ...report.rows[0], title: "Example Tenant", cells: { issue: "Monthly rent invoice is missing." }, href: "/leases/lease-1?section=rent" }];
    renderReport({ report });
    expect(screen.getByRole("link", { name: "Review billing for Example Tenant" }).getAttribute("href")).toContain("/leases/lease-1?section=rent");
    expect(screen.getByRole("status").textContent).toContain("Rent bill missing. Totals may be incomplete.");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
  });

  it("offers clearly named PDF and Excel exports through one menu", async () => {
    const user = userEvent.setup();
    renderReport();

    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(
      screen.getByRole("menuitem", { name: "PDF report" }).getAttribute("href"),
    ).toBe("/api/reports/pdf?report=unit-profit-loss&month=2026-07&unitId=unit-1");
    expect(
      screen.getByRole("menuitem", { name: "Excel workbook" }).getAttribute("href"),
    ).toBe("/api/reports/excel?report=unit-profit-loss&month=2026-07&unitId=unit-1");
    expect(screen.queryByText("Export CSV")).toBeNull();
    expect(screen.queryByText("Print / PDF")).toBeNull();
  });

  it("keeps the selected owner in Owner activity exports", async () => {
    const user = userEvent.setup();
    const report = ownerActivityReport();
    renderReport({
      report,
      viewQuery: query({
        ownerPersonId: "owner-1",
        report: "monthly-owner-activity",
      }),
    });

    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(
      screen.getByRole("menuitem", { name: "PDF report" }).getAttribute("href"),
    ).toBe(
      "/api/reports/pdf?report=monthly-owner-activity&month=2026-07&ownerPersonId=owner-1",
    );
    expect(
      screen
        .getByRole("menuitem", { name: "Excel workbook" })
        .getAttribute("href"),
    ).toBe(
      "/api/reports/excel?report=monthly-owner-activity&month=2026-07&ownerPersonId=owner-1",
    );
  });

  it("shows every Owner activity source and an explicit reconciliation formula", async () => {
    const user = userEvent.setup();
    const report = ownerActivityReport();
    report.rows[0]!.sourceLinks = Array.from({ length: 9 }, (_, index) => ({
      detail: `0${index + 1} Jul 2026 · USD 100.00 increase`,
      href: `/properties/property-1/account?source=${index + 1}`,
      id: `source-${index + 1}`,
      label: `Source ${index + 1}`,
      recordType: "property-account-entry" as const,
    }));
    report.rows[0]!.sourceCount = 9;
    report.rows[0]!.sourceSummary = "9 source records";

    renderReport({
      report: prepareTrustedReportForScreen(report),
      viewQuery: query({ report: "monthly-owner-activity" }),
    });

    await user.click(
      screen.getByRole("button", {
        name: "View details for Central Residence — CTR-RES",
      }),
    );
    expect(screen.getAllByRole("link", { name: /Source \d/ })).toHaveLength(9);
    expect(screen.getByText("09 Jul 2026 · USD 100.00 increase")).toBeTruthy();
    expect(screen.queryByText(/\+\d+ more/)).toBeNull();
    expect(
      screen.getByText(
        "USD 1,725.00 − USD 145.00 − USD 25.00 − USD 350.00 = USD 1,205.00",
      ),
    ).toBeTruthy();
  });


});
function renderReport({
  report = unitProfitLossReport(),
  viewQuery = query({ unitId: "unit-1" }),
  sessionGeneration,
}: {
  report?: TrustedReport;
  viewQuery?: ReportsViewQuery;
  sessionGeneration?: number;
} = {}) {
  const data: ReportsScreenData = {
    ownerOptions: report.ownerOptions ?? [],
    propertyOptions: [{ id: "property-1", label: "P1 - Property One" }],
    trustedReport: report,
    unitOptions: [
      {
        id: "unit-1",
        label: "P1 / Unit A1",
        propertyId: "property-1",
      },
    ],
    viewQuery,
  };

  const content = <ReportBuilderScreen {...data} organizationName="Demo Organization" />;
  return render(sessionGeneration === undefined ? content : <FinancialWriteProvider
    context={{ generation: sessionGeneration, status: "open", financial_start_date: "2026-10-01", enforced: true }} organizationId="org"
  >{content}</FinancialWriteProvider>);
}

function ownerActivityReport(): TrustedReport {
  return {
    columns: [
      { key: "property", label: "Property" },
      { key: "owner", label: "Owner" },
      { align: "right", key: "rent", label: "Rent" },
      { align: "right", key: "managementFees", label: "Management fee" },
      { align: "right", key: "propertyCosts", label: "Property costs" },
      { align: "right", key: "withdrawals", label: "Owner distributions" },
      { align: "right", key: "netChange", label: "Net change" },
    ],
    description: "Recorded owner activity.",
    emptyDescription: "No rows.",
    emptyTitle: "No owner activity",
    exportFilenameBase: "monthly-owner-activity",
    generatedAt: "2026-08-01T00:00:00.000Z",
    kind: "monthly-owner-activity",
    ownerOptions: [{ id: "owner-1", label: "Sokha Vannak" }],
    periodLabel: "01 Jul 2026 - 31 Jul 2026",
    rows: [
      {
        cells: {
          managementFees: "USD 145.00",
          netChange: "USD 1,205.00",
          owner: "Sokha Vannak",
          property: "Central Residence — CTR-RES",
          propertyCosts: "USD 25.00",
          rent: "USD 1,725.00",
          withdrawals: "USD 350.00",
        },
        href: "/properties/property-1/account",
        id: "property-1",
        ownerPersonId: "owner-1",
        propertyId: "property-1",
        sourceCount: 0,
        sourceLinks: [],
        sourceSummary: "No source records",
        title: "Central Residence — CTR-RES",
      },
    ],
    scopeLabel: "All properties",
    summary: [],
    title: "Owner activity",
    totalsTraceLabel: "Totals trace to owner activity.",
  };
}
function query(overrides: Partial<ReportsViewQuery> = {}): ReportsViewQuery {
  return {
    month: "2026-07",
    ownerPersonId: "all",
    peopleArchiveState: "active",
    peopleView: "relationship",
    propertyId: "all",
    report: "unit-profit-loss",
    status: "all",
    unitId: "all",
    ...overrides,
  };
}

function unitProfitLossReport(): TrustedReport {
  return {
    columns: [
      { key: "property", label: "Property" },
      { key: "unit", label: "Unit" },
      { align: "right", key: "income", label: "Income" },
      { align: "right", key: "expenses", label: "Expenses" },
      { align: "right", key: "netIncome", label: "Net income" },
    ],
    description: "Income, expenses, and net income by unit.",
    emptyDescription: "No rows.",
    emptyTitle: "No unit rows",
    exportFilenameBase: "unit-profit-loss",
    generatedAt: "2026-08-01T00:00:00.000Z",
    kind: "unit-profit-loss",
    periodLabel: "01 Jul 2026 - 31 Jul 2026",
    rows: [
      {
        cells: {
          expenses: "USD 120.00",
          income: "USD 500.00",
          netIncome: "USD 380.00",
          property: "P1 - Property One",
          unit: "Unit A1",
        },
        href: "/units/unit-1",
        id: "unit-1",
        sourceCount: 2,
        sourceLinks: [
          {
            href: "/ledger?archiveState=all&entryId=ledger-income",
            id: "ledger-income",
            label: "Rent ledger",
            recordType: "ledger",
          },
        ],
        sourceSummary: "1 source row",
        title: "P1 / Unit A1",
      },
    ],
    scopeLabel: "All properties",
    summary: [
      {
        detail: "Unit-linked income",
        label: "Income",
        sourceCount: 1,
        value: "USD 500.00",
      },
      {
        detail: "Unit-linked expenses",
        label: "Expenses",
        sourceCount: 1,
        value: "USD 120.00",
      },
      {
        detail: "Income less expenses",
        label: "Net income",
        sourceCount: 2,
        value: "USD 380.00",
      },
      {
        detail: "Units in scope",
        label: "Units",
        sourceCount: 1,
        value: "1",
      },
    ],
    title: "Monthly Unit Profit & Loss",
    totalsTraceLabel: "Totals trace to 2 unit-linked ledger rows.",
  };
}
