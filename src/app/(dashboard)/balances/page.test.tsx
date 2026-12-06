/* @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

afterEach(cleanup);

const mocks = vi.hoisted(() => ({
  balanceData: vi.fn(),
  closeData: vi.fn(),
  openingData: vi.fn(),
  requireFinanceContext: vi.fn(),
  financialContext: vi.fn(),
}));

vi.mock("@/lib/auth/context", () => ({
  requireFinanceContext: mocks.requireFinanceContext,
}));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ getFinancialWriteContext: mocks.financialContext }));
vi.mock("@/features/owner-balances/data/owner-balances", () => ({
  getOwnerBalanceData: mocks.balanceData,
}));
vi.mock("@/features/owner-balances/data/opening-balances", () => ({
  getOpeningBalanceAuthorityData: mocks.openingData,
}));
vi.mock("@/features/owner-close/data/owner-close", () => ({
  getOwnerCloseData: mocks.closeData,
}));
vi.mock("@/features/owner-close/components/owner-close-screen", () => ({
  OwnerCloseScreen: (props: Record<string, unknown>) => (
    <div
      data-pending-starting-balance={String(props.hasPendingStartingBalanceRequest)}
      data-period-stale={String(props.periodIsStale)}
      data-can-close={String(props.canClose)}
      data-can-reopen={String(props.canReopen)}
      data-presentation={String(props.presentation)}
      data-has-source-authority={String(Boolean(props.sourceAuthority))}
      data-testid="owner-close-authority"
    >
      Close owner month
    </div>
  ),
}));
vi.mock("@/features/owner-balances/components/opening-balance-screen", () => ({
  OpeningBalanceScreen: (props: Record<string, unknown>) => (
    <div data-can-review={String(props.canReview)} data-carryovers={JSON.stringify(props.carryovers)} data-testid="opening-authority">
      Opening balance
    </div>
  ),
}));
vi.mock("@/features/owner-balances/components/owner-balance-ledger", () => ({
  OwnerSourceResolution: () => <div>Resolve owner sources</div>,
  OwnerBalanceLedger: (props: {
    canAllocate?: boolean;
    canCorrect?: boolean;
    canTransfer?: boolean;
    canResolveOwnership?: boolean;
    canViewPropertyRecords?: boolean;
    closingAuthority?: React.ReactNode;
    openingAuthority?: React.ReactNode;
    openOpeningBalance?: boolean;
    selectedView?: string;
    selectedSourceLineId?: string;
  }) => (
    <main
      data-can-allocate={String(props.canAllocate)}
      data-can-correct={String(props.canCorrect)}
      data-can-transfer={String(props.canTransfer)}
      data-can-resolve-ownership={String(props.canResolveOwnership)}
      data-can-view-property-records={String(props.canViewPropertyRecords)}
      data-open-opening-balance={String(props.openOpeningBalance)}
      data-testid="authoritative-ledger"
      data-selected-view={props.selectedView}
      data-selected-source-line-id={props.selectedSourceLineId}
    >
      <h1>Authoritative owner balance</h1>
      {props.openingAuthority}
      {props.closingAuthority}
    </main>
  ),
}));

import BalancesPage from "./page";

vi.mock("@/features/owner-balances/components/owner-statements-report", () => ({
  OwnerStatementsReport: (props: { workflow?: React.ReactNode; selectedUnitId?: string; selectedPropertyId?: string; enableUnitFilter?: boolean }) =>
    <div data-testid="statement-report" data-unit={props.selectedUnitId} data-property={props.selectedPropertyId}
      data-unit-filter={String(props.enableUnitFilter)}>Owner statement report{props.workflow}</div>,
}));

const organizationId = "00000000-0000-4000-8000-000000000001";
const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";

describe("BalancesPage opening balance integration", () => {
  it("offers the exact unreversed unit contribution at the Pilot financial start", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationId: PILOT_ORGANIZATION_ID });
    mocks.financialContext.mockResolvedValue({ financial_start_date: "2026-10-01" });
    const source = { sourceType: "owner_contribution", sourceLineId: "fund", eventDate: "2026-10-01", unitId: "unit",
      unitLabel: "Unit E1", allocationSetId: "fund-set", allocatedGrossSignedAmount: "615.38",
      grossSignedAmount: "615.38", sourceFingerprint: "a".repeat(64) };
    const data = await mocks.balanceData();
    mocks.balanceData.mockResolvedValue({ ...data, sources: [source, { ...source, allocationSetId: "voided" },
      { ...source, sourceType: "reversal", reversalOfAllocationSetId: "voided" }, { ...source, allocatedGrossSignedAmount: "307.69" },
      { ...source, eventDate: "2026-10-14" }] });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "summary", action: "opening-balance", propertyId, ownerPersonId: ownerId, month: "2026-10" }) }));
    expect(JSON.parse(screen.getByTestId("opening-authority").getAttribute("data-carryovers")!)).toEqual([
      { id: "fund", label: "Unit E1", amount: "615.38", fingerprint: source.sourceFingerprint },
    ]);
  });
  it.each([
    [propertyId, ownerId, "2026-10", true],
    [propertyId, undefined, "2026-10", false],
    ["00000000-0000-4000-8000-000000000099", ownerId, "2026-10", false],
    [propertyId, ownerId, "invalid", false],
  ] as const)("opens the carry-over shortcut only for its exact property, owner and month", async (property, owner, month, expected) => {
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "summary", action: "opening-balance", propertyId: property, ownerPersonId: owner, month }) }));
    expect(screen.getByTestId("authoritative-ledger").getAttribute("data-open-opening-balance")).toBe(String(expected));
  });
  it("shows the new statement report for Pilot without loading management controls", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationSlug: "pilot" });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements" }) }));
    expect(screen.getByTestId("statement-report")).toBeTruthy();
    expect(mocks.closeData).not.toHaveBeenCalled();
    expect(mocks.openingData).not.toHaveBeenCalled();
  });

  it("uses a historical unit's property from the authorized catalog", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
    const data = await mocks.balanceData();
    const unit = { id: "00000000-0000-4000-8000-000000000009", propertyId, label: "E1" };
    mocks.balanceData.mockResolvedValue({ ...data, unitOptions: [unit] });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements", month: "2026-10", unitId: unit.id }) }));
    const report = screen.getByTestId("statement-report");
    expect(report.dataset.unit).toBe(unit.id);
    expect(report.dataset.property).toBe(propertyId);
    expect(mocks.balanceData).toHaveBeenLastCalledWith(expect.objectContaining({ propertyId, includeArchivedUnits: true }));
  });

  it("keeps an unavailable unit from falling back to a property statement", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements", month: "2026-10", propertyId, unitId: ownerId }) }));
    expect(screen.getByRole("status").textContent).toContain("unit is unavailable");
    expect(screen.queryByTestId("statement-report")).toBeNull();
    expect(screen.getByRole("link", { name: "Choose another unit" }).getAttribute("href")).toContain(propertyId);
  });

  it("preserves the existing statement screen outside Pilot", async () => {
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements" }) }));
    expect(screen.getByTestId("authoritative-ledger")).toBeTruthy();
    expect(screen.queryByTestId("statement-report")).toBeNull();
  });

  it("passes the selected ledger month's freshness to preparation inside the property report", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
    mocks.financialContext.mockResolvedValue({ financial_start_date: "2026-08-01" });
    const data = await mocks.balanceData();
    mocks.balanceData.mockResolvedValue({ ...data, periods: [{ monthStart: "2026-08-01", status: "stale" }] });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements", month: "2026-08", propertyId, ownerPersonId: ownerId }) }));
    const workflow = screen.getByTestId("owner-close-authority");
    expect(screen.getByTestId("statement-report").contains(workflow)).toBe(true);
    expect(workflow.getAttribute("data-period-stale")).toBe("true");
    expect(workflow.getAttribute("data-presentation")).toBe("embedded");
  });

  it.each(["approved", "submitted"])("uses the selected account's %s starting balance requests", async status => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
    mocks.financialContext.mockResolvedValue({ financial_start_date: "2026-08-01" });
    const components = (status: string) => [{ requests: [{ status }] }];
    mocks.openingData.mockResolvedValue({ groups: [
      { propertyId, ownerPersonId: ownerId, components: components(status) },
      { propertyId: "other-property", ownerPersonId: ownerId, components: components("submitted") },
      { propertyId, ownerPersonId: "other-owner", components: components("submitted") },
    ] });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements", month: "2026-08", propertyId, ownerPersonId: ownerId }) }));
    expect(screen.getByTestId("owner-close-authority").getAttribute("data-pending-starting-balance")).toBe(String(status === "submitted"));
  });

  it("keeps Pilot remediation links on the management screen", async () => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, organizationSlug: "pilot" });
    render(await BalancesPage({ searchParams: Promise.resolve({ view: "statements", returnTo: "/balances?month=2026-09&view=statements&manage=1" }) }));
    expect(screen.getByTestId("authoritative-ledger")).toBeTruthy();
    expect(screen.queryByTestId("statement-report")).toBeNull();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireFinanceContext.mockResolvedValue({
      capabilities: {
        canCloseOwnerMonth: true,
        canConfigureLeases: true,
        canCorrectFinance: false,
        canOperateFinance: true,
        canReadFinanceReports: true,
        canReopenOwnerMonth: true,
        canRequestOwnerOpeningBalanceCorrection: true,
        canReviewExpense: true,
        canReviewOwnerOpeningBalance: true,
        canReverseExpense: true,
        canRetryCurrentRent: true,
        canSubmitExpense: false,
        canSubmitOwnerOpeningBalance: true,
      },
      organizationId,
      organizationName: "IPS",
      isSuperAdmin: true,
      permissionKeys: new Set(["properties.view", "properties.write", "finance.view"]),
      role: "super_admin",
      userId: "00000000-0000-4000-8000-000000000004",
    });
    mocks.balanceData.mockResolvedValue({
      sources: [],
      ownerOptions: [{ id: ownerId, label: "Nora Owner", propertyIds: [propertyId] }],
      periods: [],
      propertyOptions: [{ id: propertyId, label: "Riverside / RS-01" }],
      queue: [],
    });
    mocks.openingData.mockResolvedValue({
      effectiveDate: "2026-08-01",
      groups: [],
      readiness: [],
    });
    mocks.closeData.mockResolvedValue({
      corrections: [],
      readiness: null,
      revisions: [],
      series: null,
    });
  });

  it.each([
    ["00000000-0000-4000-8000-000000000005", "00000000-0000-4000-8000-000000000005"],
    [["00000000-0000-4000-8000-000000000005", "invalid"], "00000000-0000-4000-8000-000000000005"],
    [undefined, null],
    ["not-a-source", null],
    ["00000000-0000-4000-8000-000000000005/foreign", null],
  ])("uses source hint %j only for validated disclosure targeting", async (sourceLineId, expected) => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, role: "custom",
      capabilities: { ...context.capabilities, canOperateFinance: false } });
    render(await BalancesPage({ searchParams: Promise.resolve({
      month: "2025-12", propertyId, ownerPersonId: ownerId, sourceLineId,
    }) }));
    const ledger = screen.getByTestId("authoritative-ledger");
    expect(ledger.getAttribute("data-selected-source-line-id")).toBe(expected);
    expect(ledger.getAttribute("data-can-allocate")).toBe("false");
    expect(mocks.balanceData).toHaveBeenCalledExactlyOnceWith({
      currency: "USD", ownerPersonId: ownerId, propertyId, periodStart: "2025-12-01",
      periodEnd: "2025-12-01", registerPage: 1,
    });
    expect(mocks.openingData).toHaveBeenCalledExactlyOnceWith({
      currency: "USD", ownerPersonId: ownerId, propertyId, effectiveDate: "2025-12-01",
    });
    expect(mocks.closeData).toHaveBeenCalledExactlyOnceWith({
      currency: "USD", ownerPersonId: ownerId, propertyId, monthStart: "2025-12-01",
    });
  });

  it.each([
    ["finance reader", ["finance.view", "leases.view"], false, false],
    ["property reader", ["finance.view", "properties.view"], true, false],
    ["write without destination read", ["finance.view", "properties.write"], false, false],
    ["property editor", ["finance.view", "properties.view", "properties.write"], true, true],
  ])("delegates only usable ownership repair links to %s", async (_label, keys, canView, canResolve) => {
    const context = await mocks.requireFinanceContext();
    mocks.requireFinanceContext.mockResolvedValue({ ...context, role: "custom", isSuperAdmin: false, permissionKeys: new Set(keys as string[]) });
    render(await BalancesPage({ searchParams: Promise.resolve({ month: "2026-08" }) }));
    const ledger = screen.getByTestId("authoritative-ledger");
    expect(ledger.getAttribute("data-can-view-property-records")).toBe(String(canView));
    expect(ledger.getAttribute("data-can-resolve-ownership")).toBe(String(canResolve));
  });

  it("loads exact authoritative scope and retires the current-primary projection", async () => {
    render(
      await BalancesPage({
        searchParams: Promise.resolve({
          month: "2026-08",
          ownerPersonId: ownerId,
          propertyId,
          view: "statements",
          manage: "1",
        }),
      }),
    );

    expect(mocks.openingData).toHaveBeenCalledWith({
      currency: "USD",
      effectiveDate: "2026-08-01",
      ownerPersonId: ownerId,
      propertyId,
    });
    expect(mocks.balanceData).toHaveBeenCalledWith({
      currency: "USD",
      ownerPersonId: ownerId,
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
      propertyId,
      registerPage: 1,
    });
    expect(mocks.closeData).toHaveBeenCalledWith({
      currency: "USD",
      monthStart: "2026-08-01",
      ownerPersonId: ownerId,
      propertyId,
    });
    expect(screen.getByTestId("opening-authority").getAttribute("data-can-review"))
      .toBe("true");
    expect(screen.getByTestId("authoritative-ledger").getAttribute("data-selected-view"))
      .toBe("statements");
    expect(screen.getByTestId("owner-close-authority").getAttribute("data-presentation"))
      .toBe("statements");
    expect(screen.getByTestId("owner-close-authority").getAttribute("data-has-source-authority"))
      .toBe("true");
    expect(screen.getByRole("heading", { name: "Authoritative owner balance" }))
      .toBeTruthy();
    expect(screen.queryByText(/current balance projection/i)).toBeNull();
    expect(screen.getByTestId("authoritative-ledger").getAttribute("data-can-allocate"))
      .toBe("true");
    expect(screen.getByTestId("authoritative-ledger").getAttribute("data-can-transfer"))
      .toBe("true");
    expect(screen.getByTestId("owner-close-authority").getAttribute("data-can-close"))
      .toBe("true");
    expect(screen.getByTestId("owner-close-authority").getAttribute("data-can-reopen"))
      .toBe("true");
  });

  it("drops stale archived scopes before loading owner close readiness", async () => {
    const archivedPropertyId = "00000000-0000-4000-8000-000000000099";

    render(
      await BalancesPage({
        searchParams: Promise.resolve({
          month: "2026-08",
          ownerPersonId: ownerId,
          propertyId: archivedPropertyId,
          view: "close",
        }),
      }),
    );

    expect(mocks.balanceData).toHaveBeenNthCalledWith(1, {
      currency: "USD",
      ownerPersonId: ownerId,
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
      propertyId: archivedPropertyId,
      registerPage: 1,
    });
    expect(mocks.balanceData).toHaveBeenNthCalledWith(2, {
      currency: "USD",
      ownerPersonId: undefined,
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
      propertyId: undefined,
      registerPage: 1,
    });
    expect(mocks.openingData).toHaveBeenCalledExactlyOnceWith({
      currency: "USD",
      effectiveDate: "2026-08-01",
      ownerPersonId: undefined,
      propertyId: undefined,
    });
    expect(mocks.closeData).toHaveBeenCalledExactlyOnceWith({
      currency: "USD",
      monthStart: "2026-08-01",
      ownerPersonId: undefined,
      propertyId: undefined,
    });
  });

  it("fails closed on invalid filters instead of passing guessed identifiers", async () => {
    render(
      await BalancesPage({
        searchParams: Promise.resolve({
          month: "2026-13",
          ownerPersonId: "guessed-owner",
          propertyId: "guessed-property",
        }),
      }),
    );

    const scope = mocks.balanceData.mock.calls[0]?.[0];
    expect(scope.propertyId).toBeUndefined();
    expect(scope.ownerPersonId).toBeUndefined();
    expect(scope.periodStart).toMatch(/^\d{4}-\d{2}-01$/);
    expect(scope.periodEnd).toBe(scope.periodStart);
    expect(scope.registerPage).toBe(1);
  });
});
