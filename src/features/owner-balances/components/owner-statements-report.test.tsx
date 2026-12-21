// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OwnerStatementsReport, StatementTables } from "./owner-statements-report";
import { OwnerCloseScreen } from "@/features/owner-close/components/owner-close-screen";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import type { OwnerBalanceData } from "../owner-balance.types";
const read = vi.hoisted(() => vi.fn());
const timing = vi.hoisted(() => vi.fn());
vi.mock("../payment-timing-action", () => ({ readPaymentTiming: timing }));
const prepareDraft = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/features/reports/remediation-actions", () => ({ prepareReportDraftAction: prepareDraft, reopenReportMonthAction: vi.fn() }));
vi.mock("@/features/ledger/actions", () => ({ setLedgerPeriodLockAction: vi.fn() }));
const financialSession = vi.hoisted(() => vi.fn((): { context: { generation: number; status: string }; invalid: boolean } | null => null));
vi.mock("@/lib/finance/financial-write-provider", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/finance/financial-write-provider")>(),
  useFinancialWriteContext: financialSession,
}));
vi.mock("../statement-report-action", () => ({ readStatementReports: read }));
afterEach(()=>{cleanup();vi.resetAllMocks();vi.restoreAllMocks();financialSession.mockReturnValue(null);});
const statement = { unitLabels:{1:"Unit 101"}, published:true, statementNumber:"OS-202609-123456789ABC",stale:false,artifacts:[{id:"pdf-one",format:"pdf" as const}],cash:{openingCents:10000,closingCents:12500,cashInCents:5000,cashOutCents:2500,depositCents:0,transactions:[{lineNumber:1,date:"2026-09-02",type:"Rent received",details:"September rent",cashInCents:5000,cashOutCents:0,balanceCents:15000},{lineNumber:2,date:"2026-09-03",type:"Property expense paid",details:"Repair",cashInCents:0,cashOutCents:2500,balanceCents:12500}]}};
const data = {accountTotal:1,accountPage:1,accountPageCount:1,accountPageSize:12,accounts:[{ownerPersonId:"owner",propertyId:"property",ownerLabel:"Owner One",propertyLabel:"Property One"}],ownerOptions:[{id:"owner",label:"Owner One",propertyIds:["property"]}],propertyOptions:[{id:"property",label:"Property One"}],periods:[],sources:[],queue:[],withdrawalCapacity:null} as unknown as OwnerBalanceData;
describe("owner statement report",()=>{
  it("also shows a provisional month in the statement list without a draft or a guessed balance", async () => {
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: null, failed: false,
      task: { title: "Finish the earlier owner month", changed: false, hasPendingDeductions: true, earlierMonthPending: true } })));
    timing.mockResolvedValue({ charges: [{ id: "one", lineId: "old", label: "Prior bill", amount: 4500,
      date: "2026-11-01", expenseDate: "2026-10-20", kind: "expense", canCorrect: false }],
      cashByDate: { "2026-11-01": 9000 }, receipts: [] });
    render(<OwnerStatementsReport data={data} month="2026-11" selectedPropertyId="property" selectedOwnerPersonId="owner" canPrepareDraft />);
    fireEvent.click(await screen.findByRole("button", { name: "Review payment timing" }));
    expect(await screen.findByRole("link", { name: "Prior bill" })).toBeTruthy();
    expect(screen.queryByText(/funds cover|short|available for/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Prepare draft|Fix deduction/ })).toBeNull();
    expect(prepareDraft).not.toHaveBeenCalled();
  });
  it("searches units across properties and clears a previous unit on a property change", async () => {
    const user = userEvent.setup();
    const choices = { ...data, propertyOptions: [...data.propertyOptions, { id: "second", label: "Other property" }],
      unitOptions: [{ id: "unit-a", label: "E1 Sothearos", propertyId: "property" }, { id: "unit-b", label: "E1 Sothearos", propertyId: "second" }] };
    const { container } = render(<OwnerStatementsReport data={choices} month="2026-10" enableUnitFilter />);
    const field = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;
    expect(screen.getByRole("button", { name: "Statement unit" }).textContent).toContain("All units");
    await user.click(screen.getByRole("button", { name: "Statement unit" }));
    await user.type(screen.getByRole("combobox", { name: /Search Statement unit/ }), "sothearos");
    await user.click(screen.getByRole("option", { name: /E1 Sothearos.*Property One/i }));
    expect(field("unitId")).toBe("unit-a");
    expect(field("propertyId")).toBe("property");
    await user.click(screen.getByRole("button", { name: "Statement property" }));
    await user.click(screen.getByRole("option", { name: "Other property" }));
    expect(field("unitId")).toBe("");
    expect(field("propertyId")).toBe("second");
  });
  it("loads and exports the selected unit and hides both downloads after changing the selection", async () => {
    const user = userEvent.setup();
    const choices = { ...data, unitOptions: [{ id: "unit-a", label: "E1", propertyId: "property" }] };
    const unit = { id: "unit-a", label: "E1", ownerName: "Owner One", propertyLabel: "Property One",
      details: { 1: { unit: "E1", name: "Tenant A", category: "Rent" } } };
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: { ...statement, unit }, failed: false })));
    render(<OwnerStatementsReport data={choices} month="2026-10" selectedPropertyId="property" selectedUnitId="unit-a" enableUnitFilter />);
    await screen.findByText(/Unit view · E1/);
    expect(read.mock.calls[0][0][0]).toMatchObject({ propertyId: "property", unitId: "unit-a", month: "2026-10" });
    const exportName = "Export " + statement.statementNumber;
    await user.click(screen.getByRole("button", { name: exportName }));
    for (const [label, format] of [["PDF", "pdf"], ["Excel", "xlsx"]]) {
      const url = new URL(screen.getByRole("menuitem", { name: label }).getAttribute("href")!, "http://localhost");
      expect(url.pathname).toBe("/api/reports/owner-statement-unit");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ month: "2026-10", ownerPersonId: "owner", propertyId: "property", unitId: "unit-a", format });
    }
    await user.keyboard("{Escape}");
    expect(screen.getByText("Tenant A")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Statement unit" }));
    await user.click(screen.getByRole("option", { name: "All units" }));
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: exportName })).toBeNull();
    expect(screen.queryByRole("link", { name: "Excel" })).toBeNull();
  });
  it("withholds a property-wide response when a unit was requested", async () => {
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false })));
    render(<OwnerStatementsReport data={data} month="2026-10" selectedPropertyId="property" selectedUnitId="unit-a" enableUnitFilter />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Statement summary" })).toBeNull();
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
  });
  it("prepares the selected owner, property and month from the empty report", async () => {
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: null, failed: false })));
    prepareDraft.mockResolvedValue({ status: "success" });
    const user = userEvent.setup();
    render(<OwnerStatementsReport data={data} month="2026-10" selectedPropertyId="property" selectedOwnerPersonId="owner" canPrepareDraft />);
    const prepare = await screen.findByRole("button", { name: "Prepare draft" });
    expect(screen.queryByRole("link", { name: "Manage statement" })).toBeNull();
    await user.click(prepare);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const fields = Object.fromEntries(prepareDraft.mock.calls[0][0] as FormData);
    expect(fields).toMatchObject({ propertyId: "property", ownerPersonId: "owner", monthStart: "2026-10-01", currency: "USD" });
  });
  it("routes a changed month to calculation and keeps the empty-draft action out of the report", async () => {
    const staleData = { ...data, accounts: data.accounts.map(account => ({ ...account, periodStatus: "stale" as const })) };
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: null, failed: false })));
    const props = { data: staleData, month: "2026-10", selectedPropertyId: "property", selectedOwnerPersonId: "owner", canPrepareDraft: true };
    const { rerender } = render(<OwnerStatementsReport {...props} />);
    const link = await screen.findByRole("link", { name: "Calculate month again" });
    expect(link.getAttribute("href")).toContain("manage=1&month=2026-10&ownerPersonId=owner&propertyId=property");
    expect(screen.queryByRole("button", { name: "Prepare draft" })).toBeNull();
    rerender(<OwnerStatementsReport {...props} workflow={<button>Calculate month again</button>} />);
    expect(screen.getByRole("button", { name: "Calculate month again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Calculate month again" })).toBeNull();
    expect(screen.getByText("This month is not ready yet")).toBeTruthy();
  });

  it("explains the missing unit statement and links to the first task with a return to All owners", async () => {
    const back = "/balances?view=statements&month=2026-10&propertyId=property&unitId=seven";
    read.mockImplementation(async scopes => scopes.map((scope: object) => ({ scope, statement: null, failed: false,
      task: { title: "Review unassigned transactions", changed: true } })));
    render(<OwnerStatementsReport data={data} month="2026-10" selectedPropertyId="property" selectedUnitId="seven" returnHref={back} />);
    expect(await screen.findByText("This month is not ready yet")).toBeTruthy();
    expect(screen.getByText("New transactions were added after this month was calculated.")).toBeTruthy();
    const row = within(screen.getByRole("region", { name: "Owner One statement" }));
    const [action] = row.getAllByRole("link");
    expect(action.textContent).toBe("Review unassigned transactions");
    expect(Object.fromEntries(new URL(action.getAttribute("href")!, "http://localhost").searchParams))
      .toMatchObject({ manage: "1", month: "2026-10", unitId: "seven", ownerPersonId: "owner", returnTo: back });
    expect(row.queryByText("Calculate month again")).toBeNull();
  });

  it("shows the old draft amounts with a warning and no download controls", async () => {
    const draft = { ...statement, published: false, stale: true, statementNumber: "Draft", property: { id: "property" } };
    read.mockImplementation(async scopes => scopes.map((scope: object) => ({ scope, statement: draft, failed: false })));
    render(<OwnerStatementsReport data={data} month="2026-09" selectedOwnerPersonId="owner" selectedPropertyId="property" />);
    expect(await screen.findByText("This month changed. The numbers below are old. Update the month to see new numbers.")).toBeTruthy();
    expect(screen.getAllByText("$125.00").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /PDF|Excel/ })).toBeNull();
  });

  it.each(["focus", "visibilitychange"])("preserves the Reopen reason through a %s refresh", async event => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    let finishRead!: () => void;
    let finishRefresh!: () => void;
    read.mockImplementation(async (scopes: unknown[]) => {
      await new Promise<void>(resolve => { finishRead = resolve; });
      return scopes.map(scope => ({ scope, statement: null, failed: false }));
    });
    refresh.mockImplementation(() => new Promise<void>(resolve => { finishRefresh = resolve; }));
    const workflow = <OwnerCloseScreen presentation="embedded" canClose canReopen
      monthStart="2026-10-01" ownerPersonId="owner" propertyId="property" data={{
        corrections: [], publications: [], revisions: [], publicationReadiness: null,
        readiness: { blockers: [], components: [], isReady: false, inputHash: null, inputWatermark: null,
          periodId: "period", seriesId: "series", seriesState: "stale" },
        series: { id: "series", state: "stale", activeRevisionId: null, currentClosedRevisionId: null, stateChangedAt: "2026-10-01" },
      }} />;
    render(<OwnerStatementsReport data={data} month="2026-10" selectedOwnerPersonId="owner" selectedPropertyId="property"
      initialStatements={{ "owner:property": null }} workflow={workflow} />);
    const reason = screen.getByRole("textbox", { name: "Reopen reason" });
    await userEvent.setup().type(reason, "Late payment");
    fireEvent(event === "focus" ? window : document, new Event(event));
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByDisplayValue("Late payment")).toBe(reason);
    await act(async () => finishRead());
    expect(screen.getByDisplayValue("Late payment")).toBe(reason);
    await act(async () => finishRefresh());
    expect(screen.getByDisplayValue("Late payment")).toBe(reason);
  });

  it("captures the original generation during a focus check and hides totals and files after invalidation", async () => {
    financialSession.mockReturnValue({ context: { generation: 4, status: "open" }, invalid: false });
    const context = { generation: 4, status: "open" as const, financial_start_date: "2026-09-01", enforced: true };
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) } as Response);
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false })));
    const user = userEvent.setup();
    const report = () => <FinancialWriteProvider organizationId="org" context={context}><OwnerStatementsReport data={data} month="2026-09" /></FinancialWriteProvider>;
    const { rerender } = render(report());
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    expect((await screen.findByRole("link", { name: "PDF" })).getAttribute("href")).toBe("/api/reports/pdf?artifactId=pdf-one&financialGeneration=4");
    fireEvent.focus(window);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read.mock.calls[1][0][0].expectedGeneration).toBe(4);
    financialSession.mockReturnValue({ context: { generation: 4, status: "open" }, invalid: true });
    rerender(report());
    expect(screen.getByRole("alert").textContent).toContain("Reload the page");
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Statement summary" })).toBeNull();
    fireEvent.focus(window);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("blocks a replacement generation even if the provider has not marked it invalid", () => {
    financialSession.mockReturnValue({ context: { generation: 4, status: "open" }, invalid: false });
    const { rerender } = render(<OwnerStatementsReport data={data} month="2026-09" initialStatements={{ "owner:property": statement }} />);
    financialSession.mockReturnValue({ context: { generation: 5, status: "open" }, invalid: false });
    rerender(<OwnerStatementsReport data={data} month="2026-09" />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });
  it("does not invent an owner account for an unmatched exact scope",()=>{
    render(<OwnerStatementsReport data={{...data,accountTotal:0,accounts:[]}} month="2026-09" selectedOwnerPersonId="owner" selectedPropertyId="property"/>);
    expect(screen.getByText("No owner accounts match these filters.")).toBeTruthy();
    expect(screen.queryByRole("button",{name:/Property One \| Owner One/})).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
  it("identifies missing frozen unit attribution without implying a property-level transaction",()=>{
    render(<StatementTables statement={{...statement,unitLabels:undefined}} property="Property One" month="2026-09" view="detail"/>);
    expect(screen.getAllByText("Not recorded")).toHaveLength(2);
  });
  it("loads visible accounts in small groups and retains report type in navigation",async()=>{
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false })));
    const user = userEvent.setup();
    const extra = ["second","third","fourth"].map(id => ({...data.accounts[0],ownerPersonId:id,ownerLabel:id}));
    render(<OwnerStatementsReport data={{...data,accountTotal:4,accountPageCount:2,accounts:[...data.accounts,...extra]}} month="2026-09" reportType="detail"/>);
    await user.click(screen.getByRole("button",{name:"Expand all"}));
    expect(await screen.findAllByRole("region",{name:"Transaction detail"})).toHaveLength(4);
    // One slow page of accounts must not fail every statement, so accounts load in groups of three.
    expect(read.mock.calls.map(([scopes]) => (scopes as unknown[]).length)).toEqual([3, 1]);
    expect(screen.queryByRole("region",{name:"Statement summary"})).toBeNull();
    expect(screen.getByRole("link",{name:"Next"}).getAttribute("href")).toContain("reportType=detail");
    expect(document.querySelector('input[name="reportType"]')?.getAttribute("value")).toBe("detail");
  });
  it("still shows the other statements when one account or one group fails after Expand all",async()=>{
    read.mockImplementation(async (scopes: Array<{ ownerPersonId: string }>) => {
      if (scopes.some(scope => scope.ownerPersonId === "fourth")) throw new Error("timeout");
      return scopes.map(scope => ({ scope, statement: scope.ownerPersonId === "second" ? null : statement, failed: scope.ownerPersonId === "second" }));
    });
    const user = userEvent.setup();
    const extra = ["second","third","fourth"].map(id => ({...data.accounts[0],ownerPersonId:id,ownerLabel:id}));
    render(<OwnerStatementsReport data={{...data,accountTotal:4,accountPageCount:1,accounts:[...data.accounts,...extra]}} month="2026-09" reportType="detail"/>);
    await user.click(screen.getByRole("button",{name:"Expand all"}));
    expect(await screen.findAllByRole("region",{name:"Transaction detail"})).toHaveLength(2);
    expect(await screen.findAllByText(/Unable to load this statement/)).toHaveLength(2);
  });
  it("loads only on expansion and keeps the retained export tied to its statement",async()=>{
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false }))); const user=userEvent.setup();render(<OwnerStatementsReport data={data} month="2026-09"/>);
    expect(read).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button",{name:/Property One \| Owner One/}));
    expect(await screen.findByRole("region",{name:"Statement summary"})).toBeTruthy();
    expect(screen.getByText("Unit 101")).toBeTruthy();
    expect(screen.getByRole("link",{name:"PDF"}).getAttribute("href")).toBe("/api/reports/pdf?artifactId=pdf-one");
    expect(within(screen.getByRole("region",{name:"Transaction detail"})).getAllByText("$125.00")).toHaveLength(2);
    const summary = screen.getByRole("region", { name: "Statement summary" });
    expect(within(summary).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Account", "Amount"]);
    expect(within(summary).getAllByText("$125.00")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Collapse all" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    expect(screen.queryByRole("region",{name:"Transaction detail"})).toBeNull();
  });
  it("shows only the requested report section",()=>{
    const {rerender}=render(<StatementTables statement={statement} property="Property One" month="2026-09" view="summary"/>);
    expect(screen.queryByRole("region",{name:"Transaction detail"})).toBeNull();
    rerender(<StatementTables statement={statement} property="Property One" month="2026-09" view="detail"/>);
    expect(screen.queryByRole("region",{name:"Statement summary"})).toBeNull();
    expect(screen.getByText("Ending balance as of 30 Sep 2026")).toBeTruthy();
  });
  it("shows the real category and description of each cost for the whole property", () => {
    const property = { id: "property", ownerName: "Owner One", propertyLabel: "Property One",
      details: { 2: { unit: "Unit 101", name: "General Supplier", category: "Repairs and maintenance", description: "Purchase oil for spray" } } };
    render(<StatementTables statement={{ ...statement, property }} property="Property One" month="2026-09" view="all"/>);
    const detail = within(screen.getByRole("region", { name: "Transaction detail" }));
    expect(detail.getByText("Repairs and maintenance")).toBeTruthy();
    expect(detail.getByText("Purchase oil for spray")).toBeTruthy();
    expect(detail.queryByText("Property expense paid")).toBeNull();
    // Rows without recorded details keep their plain label.
    expect(detail.getAllByText("Rent received").length).toBeGreaterThan(0);
    expect(within(screen.getByRole("region", { name: "Statement summary" })).getByText("Repairs and maintenance")).toBeTruthy();
  });
  it.each([null, statement])("refetches a cached result after refreshed server props", async cached => {
    read.mockImplementationOnce(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: cached, failed: false })));
    const updated = { ...statement, statementNumber: "Updated statement", artifacts: [{ id: "pdf-new", format: "pdf" }] };
    let complete: (() => void) | undefined;
    read.mockImplementationOnce((scopes: unknown[]) => new Promise(resolve => { complete = () => resolve(scopes.map(scope => ({ scope, statement: updated, failed: false }))); }));
    const user = userEvent.setup();
    const { rerender } = render(<OwnerStatementsReport data={data} month="2026-09" />);
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    if (cached) await screen.findByRole("link", { name: "PDF" });
    else await screen.findByText(/No draft is available/);
    rerender(<OwnerStatementsReport data={{ ...data }} month="2026-09" />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Statement summary" })).toBeNull();
    await act(async () => complete!());
    expect(await screen.findByText(/Updated statement/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "PDF" }).getAttribute("href")).toContain("pdf-new");
  });
  it("rechecks on focus and visibility restoration, preserving historical publication meaning", async () => {
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false })));
    const user = userEvent.setup();
    render(<OwnerStatementsReport data={data} month="2026-09" />);
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    await screen.findByRole("link", { name: "PDF" });
    read.mockImplementation(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: { ...statement, stale: true }, failed: false })));
    fireEvent.focus(window);
    expect(await screen.findByText(/saved files show this month before it changed/)).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: "PDF" }).getAttribute("href")).toContain("pdf-one");
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.focus(window);
    expect(read).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  });
  it("discards a delayed result from before invalidation, including its old export", async () => {
    let completeOld: (() => void) | undefined;
    read.mockImplementationOnce((scopes: unknown[]) => new Promise(resolve => { completeOld = () => resolve(scopes.map(scope => ({ scope, statement, failed: false }))); }));
    read.mockImplementationOnce(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: null, failed: false })));
    const user = userEvent.setup();
    const { rerender } = render(<OwnerStatementsReport data={data} month="2026-09" invalidationKey="before" />);
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    expect(read).toHaveBeenCalledTimes(1);
    rerender(<OwnerStatementsReport data={data} month="2026-09" invalidationKey="after" />);
    await screen.findByText(/No draft is available/);
    await act(async () => completeOld!());
    expect(screen.getByText(/No draft is available/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Statement summary" })).toBeNull();
  });
  it("does not redisplay old totals if the freshness check fails and lets the user retry", async () => {
    read.mockImplementationOnce(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement, failed: false })));
    read.mockRejectedValueOnce(new Error("Source changed"));
    read.mockImplementationOnce(async (scopes: unknown[]) => scopes.map(scope => ({ scope, statement: null, failed: false })));
    const user = userEvent.setup();
    render(<OwnerStatementsReport data={data} month="2026-09" />);
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    await screen.findByRole("link", { name: "PDF" });
    fireEvent.focus(window);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "PDF" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No draft is available/)).toBeTruthy();
  });
  it("keeps the replacement request loading when the abandoned request fails", async () => {
    let rejectOld: ((error: Error) => void) | undefined;
    let completeNew: (() => void) | undefined;
    read.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
    read.mockImplementationOnce((scopes: unknown[]) => new Promise(resolve => { completeNew = () => resolve(scopes.map(scope => ({ scope, statement, failed: false }))); }));
    const user = userEvent.setup();
    const { rerender } = render(<OwnerStatementsReport data={data} month="2026-09" invalidationKey="before" />);
    await user.click(screen.getByRole("button", { name: /Property One \| Owner One/ }));
    rerender(<OwnerStatementsReport data={data} month="2026-09" invalidationKey="after" />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await act(async () => rejectOld!(new Error("Old request failed")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Loading statement…")).toBeTruthy();
    await act(async () => completeNew!());
    expect(await screen.findByRole("link", { name: "PDF" })).toBeTruthy();
  });
});
