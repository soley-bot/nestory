/* @vitest-environment jsdom */

import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { AuditDetails, AuditDetailsProvider } from "@/components/ui/audit-details";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/reports/remediation-actions", () => ({
  prepareReportDraftAction: vi.fn(), closeReportMonthAction: vi.fn(), reopenReportMonthAction: vi.fn(), correctReportMonthAction: vi.fn(), publishReportStatementAction: vi.fn(), resumeReportStatementAction: vi.fn(), calculateReportMonthAction: vi.fn(), assignReportSourceAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock("@/features/owner-close/actions", () => ({
  closeOwnerMonthAction: vi.fn(),
  publishOwnerStatementAction: vi.fn(),
  recordOwnerCloseCorrectionAction: vi.fn(),
  reopenOwnerMonthAction: vi.fn(),
  resumeOwnerStatementPublicationAction: vi.fn(),
}));

import { OwnerCloseScreen } from "@/features/owner-close/components/owner-close-screen";
import { calculateReportMonthAction } from "@/features/reports/remediation-actions";
import type { OwnerCloseData } from "@/features/owner-close/owner-close.types";
import { canonicalizeSignedOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";
const seriesId = "00000000-0000-4000-8000-000000000004";
const revisionOneId = "00000000-0000-4000-8000-000000000005";
const revisionTwoId = "00000000-0000-4000-8000-000000000006";
const publicationId = "00000000-0000-4000-8000-000000000019";
const amount = canonicalizeSignedOwnerOpeningAmount;

describe("OwnerCloseScreen", () => {
  it("does not open an expense editor on a closed statement with an earlier publication check", () => {
    const data = closedData();
    data.publicationReadiness = { revisionId: revisionOneId, existingPublicationId: null, isReady: false,
      blockers: [{ code: "prior_period_not_ready" }] };
    render(<OwnerCloseScreen data={data} monthStart="2026-11-01" canClose canReopen={false}
      ownerPersonId={ownerId} propertyId={propertyId} draftPreparation hasPendingDeductions />);
    expect(screen.getByRole("link", { name: "Review earlier month" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Review owner funds and deductions|Prepare draft/ })).toBeNull();
  });
  it("lets staff inspect November deductions before finishing October", () => {
    const data = closedData();
    data.series = null;
    data.publications = [];
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [
      { code: "prior_period_not_ready", expected_month_start: "2026-10-01" },
      { code: "source_allocation_incomplete" },
    ] };
    render(<OwnerCloseScreen data={data} monthStart="2026-11-01" canClose canReopen={false}
      ownerPersonId={ownerId} propertyId={propertyId} draftPreparation hasPendingDeductions />);
    const card = within(screen.getByTestId("owner-close-readiness"));
    expect(card.getByRole("link", { name: "Review earlier month" }).getAttribute("href")).toContain("month=2026-10");
    expect(card.getByRole("button", { name: "Review owner funds and deductions" })).toBeTruthy();
    expect(card.queryByRole("button", { name: /Prepare draft|Calculate month|Close month/ })).toBeNull();
  });

  it("names each affected unit and opens its lease rent with the report filters intact", () => {
    const data = closedData();
    data.series = null;
    const blockers = [
      { code: "monthly_rent_invoice_missing", unit_id: "eight", lease_id: "lease-eight" },
      { code: "monthly_rent_invoice_missing", unit_id: "seven", lease_id: "lease-seven" },
    ];
    data.readiness = { ...data.readiness!, seriesState: null, blockers };
    const back = "/balances?view=statements&month=2026-10&unitId=seven";
    render(<OwnerCloseScreen data={data} monthStart="2026-10-01" canClose canReopen={false}
      ownerPersonId={ownerId} propertyId={propertyId} returnTo={back}
      unitOptions={[{ id: "eight", label: "BELLAVITA #8F-D2" }, { id: "seven", label: "BELLAVITA #7F-D2" }]} />);
    const card = within(screen.getByTestId("owner-close-readiness"));
    expect(card.getByRole("heading", { name: "Review missing rent" })).toBeTruthy();
    expect(card.queryByText(/Ask Finance/i)).toBeNull();
    expect(card.getAllByRole("listitem")).toHaveLength(2);
    for (const [unit, lease] of [["8", "lease-eight"], ["7", "lease-seven"]]) {
      const row = within(card.getByText(`BELLAVITA #${unit}F-D2`).closest("li")!);
      expect(row.getByText("October rent for this unit is missing.")).toBeTruthy();
      const url = new URL(row.getByRole("link", { name: "Review lease rent" }).getAttribute("href")!, "http://localhost");
      expect(url.pathname).toBe(`/leases/${lease}`);
      expect(Object.fromEntries(url.searchParams)).toEqual({ section: "rent", returnTo: back });
    }
  });

  it("keeps the named unit and its records available for an unfamiliar check", () => {
    const data = closedData();
    data.series = null;
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [{ code: "future_check", unit_id: "eight" }] };
    render(<OwnerCloseScreen data={data} monthStart="2026-10-01" canClose canReopen={false}
      ownerPersonId={ownerId} propertyId={propertyId} unitOptions={[{ id: "eight", label: "BELLAVITA #8F-D2" }]} />);
    const card = within(screen.getByTestId("owner-close-readiness"));
    expect(card.getByText("BELLAVITA #8F-D2")).toBeTruthy();
    expect(card.getByRole("link", { name: "Review transactions" }).getAttribute("href")).toBe("/units/eight/finance");
  });

  it("offers one scoped calculation after starting balances are approved", async () => {
    const data = closedData();
    data.series = null;
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [{ code: "opening_component_unknown" }] };
    const monthStart = "2026-08-01";
    const workflow = (canClose: boolean, approved: boolean) => (
      <OwnerCloseScreen data={data} monthStart={monthStart} ownerPersonId={ownerId} propertyId={propertyId}
        startingBalancesApproved={approved} openingAuthority={<p>Opening requests</p>}
        presentation="embedded" canClose={canClose} canReopen={false} />
    );
    const { rerender } = render(workflow(true, true));
    const card = within(screen.getByTestId("owner-close-readiness"));
    expect(card.getByText("Starting balances are approved. Calculate the month again.")).toBeTruthy();
    expect(card.getAllByRole("button")).toEqual([card.getByRole("button", { name: "Calculate month again" })]);
    vi.mocked(calculateReportMonthAction).mockResolvedValue({ status: "success" });
    fireEvent.click(card.getByRole("button", { name: "Calculate month again" }));
    await waitFor(() => expect(calculateReportMonthAction).toHaveBeenCalledOnce());
    expect(Object.fromEntries(vi.mocked(calculateReportMonthAction).mock.calls[0][0])).toMatchObject({
      propertyId, ownerPersonId: ownerId, monthStart,
    });
    rerender(workflow(false, true));
    expect(card.getByText("Ask a finance admin to calculate this month.")).toBeTruthy();
    expect(card.queryAllByRole("button")).toHaveLength(0);
    rerender(workflow(true, false));
    expect(card.getAllByRole("button")).toEqual([card.getByRole("button", { name: "Review starting balances" })]);
    data.readiness.blockers.push({ code: "pending_owner_opening_or_correction" });
    rerender(workflow(true, true));
    expect(card.getAllByRole("button")).toEqual([card.getByRole("button", { name: "Review starting balances" })]);
  });

  it("shows only the permitted next step for the selected owner month", () => {
    const data = closedData();
    data.series = null;
    data.revisions = [];
    data.readiness = { ...data.readiness!, seriesState: null, periodId: null, isReady: false,
      blockers: [{ code: "owner_balance_period_missing" }] };
    const view = (allowed: boolean, stale = false) =>
      <AuditDetailsProvider visible={false}><OwnerCloseScreen data={data} organizationName="IPS" presentation="embedded"
        canClose={allowed} draftPreparation={allowed} canPublish={allowed} canReopen={false} periodIsStale={stale}
        monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId} /></AuditDetailsProvider>;
    const { rerender } = render(view(true));
    const buttons = () => within(screen.getByTestId("owner-close-readiness")).queryAllByRole("button");
    expect(buttons().map(button => button.textContent)).toEqual(["Prepare draft"]);
    data.readiness = { ...data.readiness, periodId: "period", blockers: [{ code: "owner_balance_period_not_ready" }] };
    rerender(view(true));
    expect(buttons().map(button => button.textContent)).toEqual(["Prepare draft"]);
    data.readiness = { ...data.readiness, blockers: [{ code: "source_allocation_incomplete", sources: [{ state: "pending" }] }, { code: "financial_month_not_locked" }] };
    rerender(view(true));
    expect(buttons().map(button => button.textContent)).toEqual(["Prepare draft"]);
    data.readiness = { ...data.readiness, blockers: [{ code: "source_allocation_incomplete", sources: [{ state: "needs_review" }] }] };
    rerender(view(true));
    expect(screen.getAllByText("Review unassigned transactions").length).toBeGreaterThan(0);
    data.readiness = { ...data.readiness, blockers: [{ code: "monthly_rent_invoice_missing", lease_id: "lease" }, { code: "source_allocation_incomplete" }] };
    rerender(view(true));
    expect(screen.getAllByText("Review missing rent").length).toBeGreaterThan(0);
    data.readiness = { ...data.readiness, blockers: [{ code: "financial_month_not_locked" }] };
    rerender(view(true));
    expect(screen.getAllByText("Lock the company month").length).toBeGreaterThan(0);
    data.readiness = { ...data.readiness, isReady: true, blockers: [] };
    data.publicationReadiness = { revisionId: revisionOneId, isReady: true, existingPublicationId: null, blockers: [] };
    rerender(view(true, true));
    expect(buttons().map(button => button.textContent)).toEqual(["Prepare draft"]);
    expect(screen.queryByText(/ready/i)).toBeNull();
    const fields = new FormData(buttons()[0].closest("form")!);
    expect(Object.fromEntries(fields)).toMatchObject({ monthStart: "2026-08-01", propertyId, ownerPersonId: ownerId });
    rerender(view(false, true));
    expect(buttons()).toHaveLength(0);
    expect(screen.getByText("Ask a finance admin to prepare this draft.")).toBeTruthy();
    rerender(view(false));
    expect(screen.getByText("Ask a finance admin to close this month.")).toBeTruthy();
    rerender(view(true));
    expect(buttons().map(button => button.textContent)).toEqual(["Close month"]);
    expect(screen.getByRole("columnheader", { name: "Starting balance" })).toBeTruthy();
    expect(screen.getByText("Owner owes IPS")).toBeTruthy();
    data.series = closedData().series;
    data.readiness = closedData().readiness;
    rerender(view(true));
    expect(buttons().map(button => button.textContent)).toEqual(["Publish"]);
    rerender(view(false));
    expect(screen.getByText("Ask a finance admin to publish this month.")).toBeTruthy();
    rerender(view(true, true));
    expect(buttons()).toHaveLength(0);
    expect(screen.getByText("Ask a finance admin to reopen this month.")).toBeTruthy();
    expect(screen.queryByText(/ready/i)).toBeNull();
  });

  it("hides cached close readiness and revision amounts after the session changes", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const context = { generation: 1, status: "open" as const, financial_start_date: "2026-08-01", enforced: true };
    const view = (generation: number) => <FinancialWriteProvider organizationId="org" context={{ ...context, generation }}>
      <OwnerCloseScreen canClose canReopen data={closedData()} monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId} />
    </FinancialWriteProvider>;
    const { rerender } = render(view(1));
    expect(screen.getByTestId("owner-close-readiness")).toBeTruthy();
    expect(screen.getAllByText("USD 900,719,925,474.09").length).toBeGreaterThan(0);
    rerender(view(2));
    expect(screen.queryByTestId("owner-close-readiness")).toBeNull();
    expect(screen.queryByText("USD 900,719,925,474.09")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reopen month" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Close owner month" })).toBeTruthy();
    expect(screen.getByText(/Reload the page to verify the financial session/)).toBeTruthy();
  });

  it("daily workflow exposes scoped close and publication to Finance permissions without reopening", () => {
    const open = closedData();
    open.series = null; open.revisions = []; open.publications = []; open.publicationReadiness = null;
    open.readiness = { ...open.readiness!, isReady: true, blockers: [], seriesState: null };
    const props = { canClose: true, canPublish: true, canReopen: false, canLockMonth: true, monthStart: "2026-08-01", ownerPersonId: ownerId, propertyId };
    const { rerender } = render(<OwnerCloseScreen {...props} data={open} />);
    const close = screen.getByRole("button", { name: "Close month" }).closest("form")!;
    fireEvent.change(screen.getByLabelText("Close reason", { exact: true }), { target: { value: "Synthetic daily workflow statement proof" } });
    const payload = new FormData(close);
    expect(payload.get("propertyId")).toBe(propertyId);
    expect(payload.get("ownerPersonId")).toBe(ownerId);
    expect(payload.get("monthStart")).toBe("2026-08-01");
    expect(payload.get("closeReason")).toBe("Synthetic daily workflow statement proof");
    const closed = closedData();
    closed.publications = [];
    closed.publicationReadiness = { blockers: [], existingPublicationId: null, isReady: true, revisionId: revisionOneId };
    rerender(<OwnerCloseScreen {...props} data={closed} />);
    expect(screen.getByText("Publish statement", { exact: true })).toBeTruthy();
    const publish = screen.getByRole("button", { name: "Publish" }).closest("form")!;
    expect(new FormData(publish).get("revisionId")).toBe(revisionOneId);
    expect(screen.queryByRole("button", { name: "Reopen month" })).toBeNull();
    expect(screen.queryByLabelText("Reopen reason")).toBeNull();
  });

  it.each([true, false])("offers scoped calculation and locking only with close authority (%s)", (allowed) => {
    const data = closedData(); data.series = null; data.revisions = [];
    data.readiness = { ...data.readiness!, blockers: [{ code: "owner_balance_period_missing" }, { code: "financial_month_not_locked" }], seriesState: null };
    const { container } = render(<OwnerCloseScreen canClose={allowed} canLockMonth={allowed} canReopen={false} data={data} monthStart="2026-08-01" ownerPersonId={ownerId} propertyId={propertyId} />);
    expect(Boolean(screen.queryByRole("button", { name: "Calculate month" }))).toBe(allowed);
    expect(screen.queryByRole("button", { name: "Lock financial month" })).toBeNull();
    if (allowed) {
      const form = screen.getByRole("button", { name: "Calculate month" }).closest("form")!;
      expect(new FormData(form).get("propertyId")).toBe(propertyId);
      expect(new FormData(form).get("ownerPersonId")).toBe(ownerId);
      expect(new FormData(form).get("monthStart")).toBe("2026-08-01");
    } else {
      expect(container.textContent).toContain("Ask a finance admin to calculate this month.");
    }
  });

  it("shows one current action and keeps later actions out of the preparation flow", () => {
    const data = closedData();
    data.series = null; data.revisions = [];
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [
      { code: "financial_month_not_locked" },
      { code: "source_allocation_incomplete", sources: ["transaction-1"] },
      { code: "source_allocation_incomplete", detail: "retained calculation check" },
      { code: "owner_balance_component_count_invalid" },
    ] };
    Object.freeze(data.readiness.blockers);
    render(<AuditDetailsProvider visible={false}><OwnerCloseScreen canClose canLockMonth canReopen={false} data={data}
      monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId}
      sourceAuthority={<><button type="button">Assign reviewed transaction</button><AuditDetails entries={[{ label: "Source fingerprint", value: "synthetic-transaction-fingerprint" }]} /></>} /></AuditDetailsProvider>);

    const preparation = within(screen.getByTestId("owner-close-readiness"));
    expect(preparation.getAllByRole("button").map(button => button.textContent)).toEqual(["Review unassigned transactions"]);
    expect(preparation.getByRole("heading", { name: "Review unassigned transactions" })).toBeTruthy();
    expect(preparation.queryByRole("list", { name: "Statement preparation steps" })).toBeNull();
    expect(preparation.queryByText(/Step \d of \d|Waiting/)).toBeNull();
    expect(preparation.queryByText("Technical details")).toBeNull();
    expect(preparation.queryByText("Series state")).toBeNull();
    expect(preparation.getByText("View balance breakdown").closest("details")?.open).toBe(false);

    fireEvent.click(preparation.getByRole("button", { name: "Review unassigned transactions" }));
    expect(preparation.getByRole("button", { name: "Assign reviewed transaction" })).toBeTruthy();
    expect(preparation.queryByRole("button", { name: "Calculate month" })).toBeNull();
    expect(preparation.queryByText("Audit details")).toBeNull();
    expect(preparation.queryByText("synthetic-transaction-fingerprint")).toBeNull();
    expect(preparation.queryByRole("button", { name: "Lock financial month" })).toBeNull();
    expect(preparation.queryByRole("button", { name: "Close month" })).toBeNull();
    expect(data.readiness.blockers[0].code).toBe("financial_month_not_locked");
  });

  it("advances from missing balance components to locking and closing only as server checks clear", () => {
    const data = closedData();
    data.series = null; data.revisions = [];
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [
      { code: "financial_month_not_locked" }, { code: "owner_balance_component_count_invalid" },
    ] };
    const view = () => <OwnerCloseScreen canClose canLockMonth canReopen={false} data={data}
      monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId} />;
    const { rerender } = render(view());
    expect(screen.getByRole("heading", { name: "Calculate month" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Calculate month" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lock financial month" })).toBeNull();

    data.readiness = { ...data.readiness, blockers: [{ code: "financial_month_not_locked" }] };
    rerender(view());
    expect(screen.getByRole("heading", { name: "Lock the company month" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Calculate month" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lock financial month" }));
    const lockForm = screen.getByRole("button", { name: "Lock 2026-08" }).closest("form")!;
    expect(new FormData(lockForm).get("periodStart")).toBe("2026-08");
    expect(screen.getByText(/whole company/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close month" })).toBeNull();

    data.readiness = { ...data.readiness, blockers: [], isReady: true };
    rerender(view());
    expect(screen.getByRole("heading", { name: "Close month" })).toBeTruthy();
    const closeForm = screen.getByRole("button", { name: "Close month" }).closest("form")!;
    expect(new FormData(closeForm).get("propertyId")).toBe(propertyId);
    expect(new FormData(closeForm).get("ownerPersonId")).toBe(ownerId);
    expect(screen.queryByRole("button", { name: "Lock financial month" })).toBeNull();
    expect(screen.getByText("View balance breakdown").closest("details")?.open).toBe(true);
  });

  it.each(["unknown_finance_check", "owner_balance_component_reconciliation_failed"])("keeps %s ahead of calculation and locking", (code) => {
    const data = closedData(); data.series = null; data.revisions = [];
    data.readiness = { ...data.readiness!, seriesState: null, blockers: [
      { code: "financial_month_not_locked" }, { code: "owner_balance_period_stale" }, { code },
    ] };
    render(<AuditDetailsProvider visible={false}><OwnerCloseScreen canClose canLockMonth canReopen={false} data={data}
      monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId} /></AuditDetailsProvider>);
    expect(within(screen.getByTestId("owner-close-readiness")).getByRole("button", { name: "Recheck" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Calculate month" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lock financial month" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close month" })).toBeNull();
    expect(screen.queryByText(code)).toBeNull();
    expect(screen.queryByText(/Technical details/)).toBeNull();
  });

  it("asks for a recheck when readiness is false without claiming any step is complete", () => {
    const data = closedData(); data.series = null; data.revisions = [];
    data.readiness = { ...data.readiness!, seriesState: null, isReady: false, blockers: [] };
    render(<OwnerCloseScreen canClose canLockMonth canReopen={false} data={data}
      monthStart="2026-08-01" propertyId={propertyId} ownerPersonId={ownerId} />);
    const preparation = within(screen.getByTestId("owner-close-readiness"));
    expect(preparation.getByText("Recheck this owner month")).toBeTruthy();
    expect(preparation.getByRole("button", { name: "Recheck" })).toBeTruthy();
    expect(preparation.queryByText("Complete")).toBeNull();
    expect(preparation.queryByRole("button", { name: "Close month" })).toBeNull();
  });

  it("keeps an already published current statement quiet without another publish or reopen prompt", () => {
    const data = closedData();
    data.publicationReadiness = { blockers: [{ code: "owner_statement_already_published" }], isReady: false, revisionId: revisionOneId, existingPublicationId: publicationId };
    render(<OwnerCloseScreen canClose canPublish canReopen data={data} monthStart="2026-08-01" ownerPersonId={ownerId} propertyId={propertyId} presentation="statements" />);
    expect(screen.queryByText("Publication blocked")).toBeNull();
    expect(screen.queryByText("Close readiness blocked")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reopen month" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("summarizes identical publication blockers once without changing authority or source blockers", () => {
    const data = closedData();
    data.publicationReadiness = {
      blockers: [
        { code: "owner_close_series_stale" },
        { code: "owner_close_input_changed" },
      ],
      existingPublicationId: null,
      isReady: false,
      revisionId: revisionOneId,
    };
    Object.freeze(data.publicationReadiness.blockers);
    render(<OwnerCloseScreen canClose={false} canReopen={false} canPublish
      data={data} monthStart="2026-08-01" ownerPersonId={ownerId}
      propertyId={propertyId} presentation="statements" />);

    expect(screen.getAllByRole("heading", { name: "Calculate month again" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume owner statement" })).toBeNull();
    expect(data.publicationReadiness.blockers).toEqual([
      { code: "owner_close_series_stale" },
      { code: "owner_close_input_changed" },
    ]);
  });

  it.each([
    { state: "closed", latestRevision: revisionOneId, complete: true, status: "Current" },
    { state: "closed", latestRevision: revisionOneId, complete: false, status: "Files incomplete" },
    { state: "preparing", latestRevision: revisionOneId, complete: true, status: "Needs review" },
    { state: "closed", latestRevision: revisionTwoId, complete: true, status: "Needs review" },
  ] as const)("labels saved revision one $status for $state with latest close $latestRevision", ({ state, latestRevision, complete, status }) => {
    const data = closedData();
    data.series = { ...data.series!, state, currentClosedRevisionId: latestRevision };
    data.publications = [{
      artifacts: complete
        ? [{ format: "pdf", id: "saved-pdf" }, { format: "xlsx", id: "saved-excel" }]
        : [{ format: "pdf", id: "saved-pdf" }],
      contentHash: "f".repeat(64), generatedAt: "2026-09-01T05:00:00Z",
      id: publicationId, revisionId: revisionOneId, revisionNumber: 1,
      statementNumber: "OS-202608-000000000000", supersededByPublicationId: null,
      supersedesPublicationId: null,
    }];
    const { container } = render(<OwnerCloseScreen canClose={false} canReopen={false}
      canPublish={false} data={data} monthStart="2026-08-01" ownerPersonId={ownerId}
      propertyId={propertyId} presentation="statements" />);

    expect(screen.getByText(status)).toBeTruthy();
    expect(screen.queryByText("Download a saved statement for the selected owner and month.")).toBeNull();
    const generatedDate = container.querySelector('time[datetime="2026-09-01T05:00:00Z"]');
    expect(generatedDate?.textContent).toBe("01 Sept 2026");
    const exactTimestamp = screen.getByText("2026-09-01T05:00:00Z");
    expect(exactTimestamp.closest("details")?.open).toBe(false);
    expect(exactTimestamp.closest("details")?.textContent).toContain("Content hash");
    expect(exactTimestamp.closest("details")?.textContent).toContain("f".repeat(64));
    expect(screen.getByRole("link", { name: "Download PDF" }).getAttribute("href"))
      .toBe("/api/reports/pdf?artifactId=saved-pdf");
    if (complete) {
      expect(screen.getByRole("link", { name: "Download Excel" }).getAttribute("href"))
        .toBe("/api/reports/excel?artifactId=saved-excel");
    } else {
      expect(screen.queryByRole("link", { name: "Download Excel" })).toBeNull();
    }
    expect(container.querySelector('button[type="submit"]')).toBeNull();
  });

  it("puts saved downloads before preparation and keeps a stale statement clearly marked", () => {
    const data = closedData();
    data.series!.state = "stale";
    data.publications = [{
      artifacts: [{ format: "pdf", id: "saved-pdf" }, { format: "xlsx", id: "saved-excel" }],
      contentHash: "f".repeat(64), generatedAt: "2026-09-01T05:00:00Z",
      id: publicationId, revisionId: revisionOneId, revisionNumber: 1,
      statementNumber: "OS-202608-000000000000", supersededByPublicationId: null,
      supersedesPublicationId: null,
    }];
    const { container } = render(<OwnerCloseScreen canClose={false} canReopen={false}
      canPublish={false} data={data} monthStart="2026-08-01" ownerPersonId={ownerId}
      propertyId={propertyId} presentation="statements" />);
    const download = screen.getByRole("link", { name: "Download PDF" });
    expect(download.getAttribute("href")).toBe("/api/reports/pdf?artifactId=saved-pdf");
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByText(/Review it before sharing/)).toBeTruthy();
    const preparation = screen.getByTestId("owner-close-readiness");
    expect(within(preparation).getByText("Ask a finance admin to reopen this month.")).toBeTruthy();
    expect(download.compareDocumentPosition(preparation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Past versions and details").closest("details")?.open).toBe(false);
    expect(container.querySelector('button[type="submit"]')).toBeNull();
  });

  it("shows preparation when there is no saved statement without offering a blocked close", () => {
    render(<OwnerCloseScreen canClose canReopen={false} canPublish={false}
      data={closedData()} monthStart="2026-08-01" ownerPersonId={ownerId}
      propertyId={propertyId} presentation="statements" />);
    expect(screen.queryByText("Prepare or correct a statement")).toBeNull();
    expect(screen.getByTestId("owner-close-readiness").closest("details")).toBeNull();
    expect(screen.queryByText("No official Owner Statement has been published for this owner month.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close month" })).toBeNull();
  });

  it("gives Finance typed readiness and frozen source drill-through without mutation controls", () => {
    render(<OwnerCloseScreen
      canClose={false}
      canReopen={false}
      data={closedData()}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByRole("heading", { name: "Close owner month" })).toBeTruthy();
    expect(screen.getByText("Close the selected owner month only after every balance and source check passes.")).toBeTruthy();
    expect(screen.getByText("Owner month closed")).toBeTruthy();
    expect(screen.getByText("owner_close_reopen_required").closest("details")?.open).toBe(false);
    expect(screen.getByText("Revision 1 - Closed")).toBeTruthy();
    expect(screen.getByText("Content hash")).toBeTruthy();
    expect(screen.getByText("e".repeat(64))).toBeTruthy();
    expect(screen.getByText(/Tenant rent receipt - IPS-held owner cash/)).toBeTruthy();
    expect(screen.getByText("Source line")).toBeTruthy();
    expect(screen.getByText(/000000000009$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reopen month" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^close month$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record correction" })).toBeNull();
  });

  it("gives Super Admin the reasoned reopen control while preserving revision one", () => {
    render(<OwnerCloseScreen
      canClose
      canReopen
      data={closedData()}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    fireEvent.click(screen.getByRole("button", { name: "Prepare a corrected statement" }));
    expect(screen.getByRole("button", { name: "Reopen month" })).toBeTruthy();
    expect(screen.getByLabelText("Reopen reason")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^close month$/i })).toBeNull();
    expect(screen.getByText("Revision 1 - Closed")).toBeTruthy();
  });

  it("shows checked correction and revision two close only when the rerolled scope is ready", () => {
    const data = closedData();
    data.series = {
      ...data.series!,
      activeRevisionId: revisionTwoId,
      state: "preparing",
    };
    data.readiness = {
      ...data.readiness!,
      blockers: [],
      inputHash: "f".repeat(64),
      isReady: true,
      seriesState: "preparing",
    };
    data.revisions.unshift({
      closeReason: null,
      closedAt: null,
      closedBy: null,
      contentHash: null,
      id: revisionTwoId,
      inputHash: null,
      inputWatermark: null,
      lines: [],
      preparedAt: "2026-09-02T04:00:00Z",
      preparedBy: "00000000-0000-4000-8000-000000000012",
      reopenReason: "Late paid cost belongs to August",
      revisionNumber: 2,
      status: "preparing",
      supersedesRevisionId: revisionOneId,
    });

    render(<OwnerCloseScreen
      canClose
      canReopen
      data={data}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByRole("heading", { name: "Close month" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close month" })).toBeTruthy();
    expect(screen.getByLabelText("Close reason")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Record a correction" }));
    expect(screen.getByRole("button", { name: "Record correction" })).toBeTruthy();
    expect(screen.getByLabelText("Signed correction amount")).toBeTruthy();
    expect(screen.getByLabelText("Evidence file").closest("details:not([open])"))
      .toBeNull();
    expect(screen.getByText("Revision 1 - Closed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reopen month" })).toBeNull();
  });

  it("does not label a stale series ready when the financial inputs have rerolled", () => {
    const data = closedData();
    data.series = {
      ...data.series!,
      state: "stale",
    };
    data.readiness = {
      ...data.readiness!,
      blockers: [],
      isReady: true,
      seriesState: "stale",
    };

    render(<OwnerCloseScreen
      canClose
      canReopen
      data={data}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByRole("heading", { name: "Calculate month again" })).toBeTruthy();
    expect(screen.queryByText(/Ready to close owner month/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^close month$/i })).toBeNull();
  });

  it("gives Super Admin publication and retained artifact controls for the current close", () => {
    const data = closedData();
    data.publicationReadiness = {
      blockers: [],
      existingPublicationId: null,
      isReady: true,
      revisionId: revisionOneId,
    };
    data.publications = [];

    render(<OwnerCloseScreen
      canClose
      canPublish
      canReopen
      data={data}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByText("Publish statement")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("keeps superseded publications and downloads visible to read-only Finance", () => {
    const data = closedData();
    data.publicationReadiness = null;
    data.publications = [{
      artifacts: [
        { format: "pdf", id: "00000000-0000-4000-8000-000000000020" },
        { format: "xlsx", id: "00000000-0000-4000-8000-000000000021" },
      ],
      contentHash: "f".repeat(64),
      generatedAt: "2026-09-01T05:00:00Z",
      id: publicationId,
      revisionId: revisionOneId,
      revisionNumber: 1,
      statementNumber: "OS-202608-000000000000",
      supersededByPublicationId: "00000000-0000-4000-8000-000000000022",
      supersedesPublicationId: null,
    }];

    render(<OwnerCloseScreen
      canClose={false}
      canPublish={false}
      canReopen={false}
      data={data}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByText("OS-202608-000000000000")).toBeTruthy();
    expect(screen.getByText("Superseded")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download PDF" }).getAttribute("href"))
      .toBe("/api/reports/pdf?artifactId=00000000-0000-4000-8000-000000000020");
    expect(screen.getByRole("link", { name: "Download Excel" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("offers Super Admin a fresh-key resume control for an incomplete publication", () => {
    const data = closedData();
    data.publicationReadiness = {
      blockers: [{ code: "owner_statement_artifacts_incomplete" }],
      existingPublicationId: publicationId,
      isReady: false,
      revisionId: revisionOneId,
    };
    data.publications = [{
      artifacts: [{ format: "pdf", id: "00000000-0000-4000-8000-000000000020" }],
      contentHash: "f".repeat(64),
      generatedAt: "2026-09-01T05:00:00Z",
      id: publicationId,
      revisionId: revisionOneId,
      revisionNumber: 1,
      statementNumber: "OS-202608-000000000000",
      supersededByPublicationId: null,
      supersedesPublicationId: null,
    }];

    render(<OwnerCloseScreen
      canClose
      canPublish
      canReopen
      data={data}
      monthStart="2026-08-01"
      ownerPersonId={ownerId}
      propertyId={propertyId}
    />);

    expect(screen.getByText("Finish saving statement files")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume owner statement" })).toBeTruthy();
  });
});

function closedData(): OwnerCloseData {
  return {
    corrections: [],
    publicationReadiness: null,
    publications: [],
    readiness: {
      blockers: [{ code: "owner_close_reopen_required", series_id: seriesId, state: "closed" }],
      components: [
        { closingAmount: amount("900719925474.09"), component: "ips_held_owner_cash", movementAmount: amount("0.09"), openingAmount: amount("900719925474.00") },
        { closingAmount: amount("5.00"), component: "owner_due_to_ips", movementAmount: amount("0.00"), openingAmount: amount("5.00") },
        { closingAmount: amount("7.00"), component: "ips_due_to_owner", movementAmount: amount("7.00"), openingAmount: amount("0.00") },
        { closingAmount: amount("50.00"), component: "security_deposit_custody", movementAmount: amount("50.00"), openingAmount: amount("0.00") },
      ],
      inputHash: "b".repeat(64),
      inputWatermark: "allocations=1|movements=1|openings=4|month=2026-08-01",
      isReady: false,
      periodId: "00000000-0000-4000-8000-000000000011",
      seriesId,
      seriesState: "closed",
    },
    revisions: [{
      closeReason: "Reviewed against bank reconciliation",
      closedAt: "2026-09-01T04:00:00Z",
      closedBy: "00000000-0000-4000-8000-000000000012",
      contentHash: "e".repeat(64),
      id: revisionOneId,
      inputHash: "b".repeat(64),
      inputWatermark: "allocations=1|movements=1|openings=4|month=2026-08-01",
      lines: [{
        businessDate: "2026-08-05",
        component: "ips_held_owner_cash",
        description: "Tenant rent receipt - IPS-held owner cash",
        id: "00000000-0000-4000-8000-000000000007",
        lineKind: "movement",
        lineNumber: 5,
        signedAmount: amount("900719925474.09"),
        sourceCount: 1,
        sources: [{
          id: "00000000-0000-4000-8000-000000000014",
          ownerBalancePeriodComponentId: null,
          ownerComponentMovementId: "00000000-0000-4000-8000-000000000010",
          ownerEventOwnerAllocationId: null,
          ownerOpeningBalanceEntryId: null,
          sourceFingerprint: "d".repeat(64),
          sourceId: "00000000-0000-4000-8000-000000000008",
          sourceLineId: "00000000-0000-4000-8000-000000000009",
          sourceType: "tenant_rent_receipt",
        }],
      }],
      preparedAt: "2026-09-01T03:59:00Z",
      preparedBy: "00000000-0000-4000-8000-000000000012",
      reopenReason: null,
      revisionNumber: 1,
      status: "closed",
      supersedesRevisionId: null,
    }],
    series: {
      activeRevisionId: revisionOneId,
      currentClosedRevisionId: revisionOneId,
      id: seriesId,
      state: "closed",
      stateChangedAt: "2026-09-01T04:00:00Z",
    },
  };
}
