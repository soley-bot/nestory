/* @vitest-environment jsdom */

import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/reports/remediation-actions", () => ({
  closeReportMonthAction: vi.fn(), reopenReportMonthAction: vi.fn(), correctReportMonthAction: vi.fn(), publishReportStatementAction: vi.fn(), resumeReportStatementAction: vi.fn(), calculateReportMonthAction: vi.fn(), assignReportSourceAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/owner-balances", useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

vi.mock("@/features/owner-balances/earlier-payment-actions", () => ({
  answerEarlierOwnerPaymentAction: vi.fn(async () => ({})),
  loadUnpaidOwnerMonthsAction: vi.fn(async () => ({ months: [] })),
}));

vi.mock("@/features/owner-balances/lifecycle-actions", () => ({
  allocateOwnerEventAction: vi.fn(),
  generateOwnerBalancePeriodAction: vi.fn(),
  recordOwnerCashEventAction: vi.fn(),
  recordOwnerDistributionAction: vi.fn(),
  reverseOwnerInvoicePaymentAction: vi.fn(),
  reversePropertyWithdrawalAction: vi.fn(),
  transferOwnerBalanceComponentAction: vi.fn(),
}));

import { calculateReportMonthAction, assignReportSourceAction } from "@/features/reports/remediation-actions";
import { recordOwnerCashEventAction, reverseOwnerInvoicePaymentAction } from "@/features/owner-balances/lifecycle-actions";
import { OwnerBalanceLedger, OwnerSourceResolution } from "@/features/owner-balances/components/owner-balance-ledger";
import type { OwnerBalanceData } from "@/features/owner-balances/owner-balance.types";
import { canonicalizeSignedOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";

const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";
const sourceId = "00000000-0000-4000-8000-000000000004";
const sourceLineId = "00000000-0000-4000-8000-000000000005";
const allocationSetId = "00000000-0000-4000-8000-000000000006";
const movementId = "00000000-0000-4000-8000-000000000007";

describe("OwnerBalanceLedger", () => {
  it.each([false, true])("shows a signed balance while keeping payout restrictions on the property layout %s", propertyLayout => {
    const input = data();
    input.withdrawalCapacity = {
      ...input.withdrawalCapacity!, status: "blocked", availableWithdrawal: null,
      authoritativeHeldCash: canonicalizeSignedOwnerOpeningAmount("176.00"),
      ownerBalance: { amount: "-199.53", postedDue: "287.53", pendingCharges: "88.00", pendingCount: 1 },
    };
    render(<OwnerBalanceLedger canAllocate canCorrect canTransfer data={input} organizationName="IPS"
      selectedMonth="2026-08" selectedPropertyId={propertyId} selectedOwnerPersonId={ownerId}
      propertyAccount={propertyLayout ? { activityFilter: "all", page: 1, propertyLabel: "Riverside" } : undefined} />);
    const region = within(screen.getByRole("region", { name: "Owner balance" }));
    expect(region.getByText("-USD 199.53")).toBeTruthy();
    expect(region.getByText(/Pending charges included USD 88.00/)).toBeTruthy();
    expect(region.getByText(/No payout is due/)).toBeTruthy();
    expect(region.getByRole("button", { name: "Adjust balance" })).toBeTruthy();
    expect(region.queryByText("Unavailable")).toBeNull();
  });

  it("shows a signed owner balance on the register even without a prepared month", () => {
    const input = data();
    input.accounts = [{
      availableAmount: null, issueCodes: [], issueCount: 3, lastActivityDate: "2026-08-31",
      ownerLabel: "Nora Owner", ownerPersonId: ownerId, periodStatus: null, propertyId, propertyLabel: "Riverside",
      remediationPath: null, withdrawalStatus: "blocked",
      ownerBalance: { amount: "-47.84", postedDue: "0.00", pendingCharges: "1731.71", pendingCount: 12 },
    }];
    render(<OwnerBalanceLedger canAllocate canCorrect canTransfer={false} data={input} organizationName="IPS" selectedMonth="2026-08" />);
    expect(screen.getByText("-USD 47.84")).toBeTruthy();
    expect(screen.getByText("Provisional")).toBeTruthy();
    expect(screen.getByText("Owner owes IPS")).toBeTruthy();
    expect(screen.queryByText("Ready to distribute")).toBeNull();
  });

  it.each(["deposits", "owner_cash"] as const)("shows retained deposit credit and unit in the %s account filter", activityFilter => {
    const input = data();
    input.sources = [{ ...input.sources[0], sourceType: "retained_deposit_owner_credit", unitId: "unit-e1", unitLabel: "E1" }];
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId}
      selectedOwnerPersonId={ownerId} selectedView="activity"
      propertyAccount={{ activityFilter, page: 1, propertyLabel: "Riverside" }} />);
    expect(screen.getByText("Retained deposit credit")).toBeTruthy();
    expect(screen.getByText("Applied to owner balance")).toBeTruthy();
    expect(screen.getByText("E1")).toBeTruthy();
  });
  it.each([false, true])("keeps dated groups of one allocation distinct in account activity (%s)", propertyLayout => {
    const input = data();
    const credit = input.sources[0].movements[0];
    const reversal = { ...input.sources[0], sourceType: "reversal" as const };
    input.sources = [reversal, { ...reversal, eventDate: "2026-09-20", movements: [
      credit, { ...credit, id: "offset", signedAmount: "-100.01" as never, reversalOfMovementId: credit.id },
    ] }];
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId}
      selectedOwnerPersonId={ownerId} selectedView="activity"
      propertyAccount={propertyLayout ? { activityFilter: "all", page: 1, propertyLabel: "Riverside" } : undefined} />);
    const base = `owner-source-${allocationSetId}`;
    if (propertyLayout) {
      expect(container.querySelectorAll(`[id="${base}"]`)).toHaveLength(1);
      // The property layout sorts newest first and anchors the first occurrence.
      expect(container.querySelectorAll(`[id="${base}-2026-08-10"]`)).toHaveLength(1);
      expect(container.querySelector(`[id="${base}"]`)?.textContent).toContain("0.00");
    } else {
      expect(screen.getByTestId(base)).toBeTruthy();
      expect(screen.getByTestId(`${base}-2026-09-20`)).toBeTruthy();
      expect(screen.getByTestId(`${base}-2026-09-20`).querySelector("summary")?.textContent).toContain("0.00");
    }
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key|unique.*key/i);
  });

  it("records another contribution only after an explicit new command with a fresh key", async () => {
    const user = userEvent.setup();
    render(<OwnerBalanceLedger canAllocate={false} canCorrect canTransfer={false} data={data()} organizationName="IPS" selectedMonth="2026-08" selectedOwnerPersonId={ownerId} selectedPropertyId={propertyId} />);
    await user.click(screen.getByText("Balance operations"));
    const form = within(screen.getByRole("region", {name: "Owner cash activity"})).getByRole("button", {name: "Record owner contribution"}).closest("form")!;
    fireEvent.change(within(form).getByLabelText("Amount"), {target: {value: "25.00"}});
    fireEvent.submit(form);
    await screen.findByRole("button", {name: "Record another contribution"});
    expect(within(form).getByRole("button", {name: "Record owner contribution"}).matches(":disabled")).toBe(true);
    await user.click(screen.getByRole("button", {name: "Record another contribution"}));
    fireEvent.submit(form);
    await waitFor(() => expect(recordOwnerCashEventAction).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(recordOwnerCashEventAction).mock.calls;
    expect(calls[1][0].get("amount")).toBe("25.00");
    expect(calls[1][0].get("idempotencyKey")).not.toBe(calls[0][0].get("idempotencyKey"));
  });

  it("reverses the selected payment record with its full amount and reference", async () => {
    const user = userEvent.setup();
    const input = data();
    input.ownerInvoicePayments = [{id: sourceId, eventDate: "2026-08-10", amount: "100.01" as never, reference: "OP-001 · Bank transfer"}];
    render(<OwnerBalanceLedger canAllocate={false} canCorrect canTransfer={false} data={input} organizationName="IPS" selectedMonth="2026-08" selectedOwnerPersonId={ownerId} selectedPropertyId={propertyId} />);
    await user.click(screen.getByText("Balance operations"));
    await user.selectOptions(screen.getByLabelText("Owner invoice payment"), sourceId);
    expect(screen.getByRole("status").textContent).toContain("USD 100.01 · OP-001 · Bank transfer");
    fireEvent.submit(screen.getByRole("button", {name: "Reverse owner invoice payment"}).closest("form")!);
    await waitFor(() => expect(reverseOwnerInvoicePaymentAction).toHaveBeenCalledOnce());
    expect(vi.mocked(reverseOwnerInvoicePaymentAction).mock.calls[0][0].get("ownerPaymentId")).toBe(sourceId);
  });

  it.each([false, true])("hides cached account activity while retaining navigation (%s)", propertyLayout => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const context = { generation: 1, status: "open" as const, financial_start_date: "2026-08-01", enforced: true };
    const input = data();
    input.sources[0] = { ...input.sources[0], sourceType: "owner_contribution", unitId: "unit-archived", unitLabel: "8F-D2" };
    const view = (generation: number) => <FinancialWriteProvider organizationId="org" context={{ ...context, generation }}>
      <OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false} canViewPropertyRecords
        data={input} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId} selectedOwnerPersonId={ownerId}
        selectedView="activity" propertyAccount={propertyLayout ? { activityFilter: "all", page: 1, propertyLabel: "Riverside" } : undefined} />
    </FinancialWriteProvider>;
    const { rerender } = render(view(1));
    expect(screen.getByText("8F-D2")).toBeTruthy();
    rerender(view(2));
    expect(screen.queryByText("8F-D2")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Owner" })).toBeTruthy();
    expect(propertyLayout ? screen.getByRole("tab", { name: "Overview" }) : screen.getByRole("link", { name: "Summary" })).toBeTruthy();
    expect(screen.getByText(/Reload the page to verify the financial session/)).toBeTruthy();
  });

  it("keeps account record links but removes register amounts and financial statuses after invalidation", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const context = { generation: 1, status: "open" as const, financial_start_date: "2026-08-01", enforced: true };
    const input: OwnerBalanceData = { ...data(), accountTotal: 1, accounts: [{
      availableAmount: canonicalizeSignedOwnerOpeningAmount("975.00"), issueCodes: [], issueCount: 0,
      lastActivityDate: "2026-08-28", lastActivityDetail: "sources=1", ownerLabel: "Nora Owner", ownerPersonId: ownerId,
      periodStatus: "ready", propertyId, propertyLabel: "Riverside", remediationPath: null, withdrawalStatus: "available",
    }] };
    const view = (generation: number) => <FinancialWriteProvider organizationId="org" context={{ ...context, generation }}>
      <OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false} data={input} organizationName="IPS" selectedMonth="2026-08" />
    </FinancialWriteProvider>;
    const { rerender } = render(view(1));
    expect(screen.getByText("Ready to distribute")).toBeTruthy();
    rerender(view(2));
    expect(screen.queryByText("Ready to distribute")).toBeNull();
    expect(screen.queryByText(/975/)).toBeNull();
    const record = screen.getByRole("link", { name: "Nora Owner  Riverside" });
    expect(record.getAttribute("href")).toContain(`ownerPersonId=${ownerId}`);
    expect(screen.getByRole("navigation", { name: "Owner account views" })).toBeTruthy();
  });

  it.each([false, true])("returns to the filtered Finance property review with property access %s", canViewPropertyRecords => {
    const returnTo = `/finance?view=property&propertyId=${propertyId}&status=overdue&q=River`;
    const { container } = render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false} canViewPropertyRecords={canViewPropertyRecords}
      data={data()} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId}
      selectedOwnerPersonId={ownerId} propertyAccount={{ activityFilter: "all", page: 1, propertyLabel: "Riverside", returnTo }} />);
    expect(screen.getByRole("link", { name: "Finance" }).getAttribute("href")).toBe(returnTo);
    expect(container.querySelector<HTMLInputElement>('form[method="get"] input[name="returnTo"]')?.value).toBe(returnTo);
  });

  it.each(["/properties?query=River&page=2&ownerStatus=missing", "https://evil.test", undefined])("preserves only safe property register origins on account navigation: %s", returnTo => {
    const { container } = render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false} canViewPropertyRecords
      data={data()} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId}
      selectedOwnerPersonId={ownerId} propertyAccount={{ activityFilter: "all", page: 1, propertyLabel: "Riverside", returnTo }} />);
    const safeOrigin = returnTo?.startsWith("/properties") ? returnTo : undefined;
    expect(screen.getByRole("link", { name: "Properties" }).getAttribute("href")).toBe(safeOrigin ?? "/properties");
    const propertyHref = `/properties/${propertyId}${safeOrigin ? `?${new URLSearchParams({ returnTo: safeOrigin })}` : ""}`;
    expect(screen.getByRole("link", { name: "Riverside" }).getAttribute("href")).toBe(propertyHref);
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("href")).toBe(propertyHref);
    const field = container.querySelector<HTMLInputElement>('form[method="get"] input[name="returnTo"]');
    expect(field?.value).toBe(safeOrigin);
  });
  it.each([false, true])("shows contribution units in both account activity layouts (%s)", propertyLayout => {
    const input = data();
    input.sources[0] = { ...input.sources[0], sourceType: "owner_contribution", unitId: "unit-archived", unitLabel: "8F-D2" };
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId}
      selectedOwnerPersonId={ownerId} selectedView="activity" propertyAccount={propertyLayout ? { activityFilter: "all", page: 1, propertyLabel: "Riverside" } : undefined} />);
    expect(screen.getByText("8F-D2")).toBeTruthy();
  });

  it.each([
    [undefined, false], ["invalid", false], [sourceId, false], [sourceLineId, true],
  ])("opens source disclosure only for loaded source hint %s", (selectedSourceLineId, open) => {
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={data()} organizationName="IPS" selectedMonth="2026-08"
      selectedPropertyId={propertyId} selectedOwnerPersonId={ownerId} selectedSourceLineId={selectedSourceLineId} />);
    const details = screen.getByText("Items to resolve").closest("details")!;
    expect(details.open).toBe(open);
    expect(screen.queryByRole("button", { name: "Recheck and assign source" })).toBeNull();
  });

  it("opens an authorized matching source without expanding a different month after navigation", () => {
    const input = data();
    input.queue[0] = { ...input.queue[0], allocationState: "pending", remediationCode: null, remediationDetail: null };
    const props = { canAllocate: true, canCorrect: false, canTransfer: false,
      data: input, organizationName: "IPS", selectedMonth: "2026-08",
      selectedPropertyId: propertyId, selectedOwnerPersonId: ownerId, selectedSourceLineId: sourceLineId };
    const { rerender } = render(<OwnerBalanceLedger {...props} />);
    expect(screen.getByText("Items to resolve").closest("details")!.open).toBe(true);
    expect(screen.getByRole("button", { name: "Assign to owner balance" })).toBeTruthy();
    rerender(<OwnerBalanceLedger {...props} selectedMonth="2026-09" data={{ ...input, queue: [] }} />);
    expect(screen.getByText("Items to resolve").closest("details")!.open).toBe(false);
  });

  it.each(["security_deposit_receipt", "security_deposit_refund"])("links a blocked reversal to its original %s month without changing reversal authority", (originalType) => {
    const input = data();
    input.queue[0] = { ...input.queue[0], sourceType: "reversal",
      remediationCode: "original_deposit_allocation_required", remediationDetail: {
        original_source_type: originalType, original_source_line_id: sourceId,
        original_event_date: "2025-12-15", lease_id: propertyId, lease_deposit_id: ownerId,
      } };
    const props = { canAllocate: true, canCorrect: false, canTransfer: false,
      data: input, organizationName: "IPS", selectedMonth: "2026-08",
      selectedPropertyId: propertyId, selectedOwnerPersonId: ownerId };
    const { rerender } = render(<OwnerBalanceLedger {...props} />);
    const row = screen.getByTestId(`owner-remediation-${sourceLineId}`);
    const link = within(row).getByRole("link", { name: /Review original (receipt|refund).*Dec 2025/ });
    const target = new URL(link.getAttribute("href")!, "https://nestory.invalid");
    expect(target.pathname).toBe("/balances");
    expect(Object.fromEntries(target.searchParams)).toEqual({
      month: "2025-12", view: "summary", propertyId, ownerPersonId: ownerId, sourceLineId: sourceId,
    });
    expect(target.hash).toBe(`#owner-source-${originalType}-${sourceId}`);
    const form = within(row).getByRole("button", { name: "Recheck and assign source" }).closest("form")!;
    expect(new FormData(form).get("sourceType")).toBe("reversal");
    expect(new FormData(form).get("sourceLineId")).toBe(sourceLineId);
    expect(within(row).getByText("Assign the original deposit first, then recheck this reversal.")).toBeTruthy();

    rerender(<OwnerBalanceLedger {...props} canAllocate={false} />);
    expect(within(screen.getByTestId(`owner-remediation-${sourceLineId}`))
      .getByRole("link", { name: /Review original/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Recheck and assign source" })).toBeNull();

    const original = { ...input.queue[0], sourceType: originalType, sourceLineId: sourceId,
      eventDate: "2025-12-15", remediationCode: null, remediationDetail: null, allocationState: "pending" };
    rerender(<OwnerBalanceLedger {...props} selectedMonth="2025-12" data={{ ...input, queue: [original] }} />);
    const originalRow = screen.getByTestId(`owner-remediation-${sourceId}`);
    expect(originalRow.id).toBe(target.hash.slice(1));
    const originalForm = within(originalRow).getByRole("button", { name: "Assign to owner balance" }).closest("form")!;
    expect(new FormData(originalForm).get("sourceType")).toBe(originalType);
    expect(new FormData(originalForm).get("sourceLineId")).toBe(sourceId);
    rerender(<OwnerBalanceLedger {...props} selectedMonth="2025-12" data={{ ...input, queue: [{
      ...original, allocationState: "blocked", remediationCode: "period_closed",
      remediationDetail: { message: "Original month is closed." },
    }] }} />);
    const blockedOriginal = screen.getByTestId(`owner-remediation-${sourceId}`);
    expect(within(blockedOriginal).getByText("Original month is closed.")).toBeTruthy();
    expect(within(blockedOriginal).getByText("Correct the source prerequisite, then recheck its assignment.")).toBeTruthy();
    expect(new FormData(within(blockedOriginal).getByRole("button", { name: "Recheck and assign source" }).closest("form")!).get("sourceType")).toBe(originalType);
  });

  it.each([null, { original_source_type: "owner_distribution" }, {
    original_source_type: "security_deposit_receipt", original_source_line_id: sourceId,
    original_event_date: "2025-02-30",
  }])("does not invent prerequisite navigation from malformed deposit metadata %j", (remediationDetail) => {
    const input = data();
    input.queue[0] = { ...input.queue[0], sourceType: "reversal",
      remediationCode: "original_deposit_allocation_required", remediationDetail };
    render(<OwnerBalanceLedger canAllocate canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08"
      selectedPropertyId={propertyId} selectedOwnerPersonId={ownerId} />);
    const row = screen.getByTestId(`owner-remediation-${sourceLineId}`);
    expect(within(row).queryByRole("link", { name: /Review original/ })).toBeNull();
    expect(within(row).getByText("Finance must locate and allocate the original deposit before rechecking this reversal.")).toBeTruthy();
  });

  it("keeps the close-workflow prerequisite link scoped and its fragment distinct from the account queue", () => {
    const input = data();
    input.queue[0] = { ...input.queue[0], sourceType: "reversal",
      remediationCode: "original_deposit_allocation_required", remediationDetail: {
        original_source_type: "security_deposit_refund", original_source_line_id: sourceId,
        original_event_date: "2025-12-15", lease_id: propertyId, lease_deposit_id: ownerId,
      } };
    render(<OwnerSourceResolution data={input} canAllocate={false} canResolveOwnership={false}
      returnTo={`/balances?month=2026-08&view=statements&propertyId=${propertyId}&ownerPersonId=${ownerId}`} />);
    const row = screen.getByTestId(`owner-remediation-${sourceLineId}`);
    expect(row.id).toBe(`owner-close-source-reversal-${sourceLineId}`);
    const target = new URL(within(row).getByRole("link", { name: /Review original refund/ }).getAttribute("href")!, "https://nestory.invalid");
    expect(target.searchParams.get("month")).toBe("2025-12");
    expect(target.searchParams.get("view")).toBe("summary");
    expect(target.searchParams.get("propertyId")).toBe(propertyId);
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it.each([undefined, "https://example.com/balances", "/balances?month=2026-08", `/leases?propertyId=${propertyId}&ownerPersonId=${ownerId}`])(
    "does not broaden an unavailable or invalid prerequisite account scope %s", (returnTo) => {
      const input = data();
      input.queue[0] = { ...input.queue[0], sourceType: "reversal",
        remediationCode: "original_deposit_allocation_required", remediationDetail: {
          original_source_type: "security_deposit_receipt", original_source_line_id: sourceId,
          original_event_date: "2025-12-15", lease_id: propertyId, lease_deposit_id: ownerId,
        } };
      render(<OwnerSourceResolution data={input} canAllocate={false} canResolveOwnership={false} returnTo={returnTo} />);
      expect(screen.queryByRole("link", { name: /Review original/ })).toBeNull();
      expect(screen.getByText("Finance must locate and allocate the original deposit before rechecking this reversal.")).toBeTruthy();
    },
  );

  it.each([
    ["2026-08-28", "28 Aug 2026"],
    ["2026-01-01", "01 Jan 2026"],
    ["unknown", "unknown"],
  ])("shows readable register activity dates without changing the %s value", (lastActivityDate, label) => {
    const input = data();
    input.accounts = [{
      availableAmount: canonicalizeSignedOwnerOpeningAmount("975.00"), issueCodes: [], issueCount: 0,
      lastActivityDate, lastActivityDetail: null,
      ownerLabel: "Nora Owner", ownerPersonId: ownerId, periodStatus: "ready",
      propertyId, propertyLabel: "Riverside", remediationPath: null,
      withdrawalStatus: "available",
    }];
    input.accountTotal = 1;
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08" />);
    expect(screen.getByRole("cell", { name: label })).toBeTruthy();
    expect(input.accounts[0].lastActivityDate).toBe(lastActivityDate);
  });

  it.each(["success", "error"])("resets inline calculation state when month changes after %s", async (status) => {
    const user = userEvent.setup();
    vi.mocked(calculateReportMonthAction).mockResolvedValueOnce(status === "success" ? { status: "success" } : { status: "error", message: "Earlier month needs review." });
    const props = { canAllocate: false, canGenerate: true, canCorrect: false, canTransfer: false, data: { ...data(), periods: [] }, organizationName: "IPS", selectedOwnerPersonId: ownerId, selectedPropertyId: propertyId };
    const { rerender } = render(<OwnerBalanceLedger {...props} selectedMonth="2026-08" />);
    await user.click(screen.getByRole("button", { name: "Generate month" }));
    await screen.findByText(status === "success" ? /Saved/ : "Earlier month needs review.");
    rerender(<OwnerBalanceLedger {...props} selectedMonth="2026-09" />);
    const button = screen.getByRole("button", { name: "Generate month" });
    expect((button.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(false);
    expect(new FormData(button.closest("form")!).get("monthStart")).toBe("2026-09-01");
    expect(screen.queryByText("Earlier month needs review.")).toBeNull();
    expect(screen.queryByText(/Saved/)).toBeNull();
  });

  it("keeps a checked re-evaluation action for a blocked source after its prerequisite changes", async () => {
    const user = userEvent.setup();
    const input = data(); input.queue[0] = { ...input.queue[0], remediationCode: "source_fingerprint_drift", remediationDetail: null };
    vi.mocked(assignReportSourceAction).mockResolvedValueOnce({ status: "success" });
    render(<OwnerBalanceLedger canAllocate canCorrect={false} canTransfer={false} data={input} organizationName="IPS" selectedMonth="2026-08" selectedPropertyId={propertyId} selectedOwnerPersonId={ownerId} />);
    await user.click(screen.getByRole("button", { name: "Recheck and assign source" }));
    expect(vi.mocked(assignReportSourceAction).mock.calls.at(-1)?.[0].get("sourceLineId")).toBe(sourceLineId);
    await screen.findByText(/Saved/);
  });

  it.each([false, true])("gates ownership repair in both register and issue rows by delegated authority (%s)", (canResolveOwnership) => {
    const input = data();
    input.accounts = [{
      availableAmount: null, issueCodes: ["owner_roster_missing"], issueCount: 1,
      lastActivityDate: "2026-08-28", lastActivityDetail: "sources=1",
      ownerLabel: "Nora Owner", ownerPersonId: ownerId, periodStatus: "blocked",
      propertyId, propertyLabel: "Riverside", remediationPath: `/properties/${propertyId}`,
      withdrawalStatus: "blocked",
    }];
    input.accountTotal = 1;
    const props = { canAllocate: false, canCorrect: false, canTransfer: false,
      canResolveOwnership, data: input, organizationName: "IPS", selectedMonth: "2026-08" };
    const { container, rerender } = render(<OwnerBalanceLedger {...props} />);
    expect(screen.getByText("Action required")).toBeTruthy();
    if (canResolveOwnership) {
      expect(screen.getByRole("link", { name: "Resolve ownership" }).getAttribute("href")).toContain(`/properties/${propertyId}?returnTo=`);
    } else {
      expect(screen.getByRole("link", { name: "Review issues" }).getAttribute("href")).toContain("/balances?");
      expect(container.querySelector('a[href^="/properties"]')).toBeNull();
    }
    rerender(<OwnerBalanceLedger {...props} selectedOwnerPersonId={ownerId} selectedPropertyId={propertyId} />);
    const issue = screen.getByTestId(`owner-remediation-${sourceLineId}`);
    expect(within(issue).getByText("Ownership needs resolution")).toBeTruthy();
    expect(within(issue).queryByRole("link", { name: "Resolve ownership" }) !== null).toBe(canResolveOwnership);
    expect(within(issue).queryByRole("button")).toBeNull();
  });

  it("updates displayed filters when route navigation selects an exact statement account", () => {
    const props = {
      canAllocate: false, canCorrect: false, canTransfer: false,
      data: data(), organizationName: "IPS", selectedMonth: "2026-08",
      selectedView: "statements" as const,
    };
    const { container, rerender } = render(<OwnerBalanceLedger {...props} />);
    rerender(<OwnerBalanceLedger {...props} selectedMonth="2026-09"
      selectedOwnerPersonId={ownerId} selectedPropertyId={propertyId} />);

    const form = container.querySelector('input[name="view"]')!.closest("form")!;
    const scope = new FormData(form);
    expect(scope.get("ownerPersonId")).toBe(ownerId);
    expect(scope.get("propertyId")).toBe(propertyId);
    expect(scope.get("month")).toBe("2026-09");
    expect(scope.get("view")).toBe("statements");
  });

  it("unmounts a summary operation dialog when navigation switches to statements", async () => {
    const user = userEvent.setup();
    const props = {
      canAllocate: false, canCorrect: false, canTransfer: false,
      closingAuthority: <section aria-label="Saved statements">Saved PDF and Excel</section>,
      data: data(), organizationName: "IPS", selectedMonth: "2026-08",
      selectedOwnerPersonId: ownerId, selectedPropertyId: propertyId,
    };
    const { rerender } = render(<OwnerBalanceLedger {...props} selectedView="summary" />);
    await user.click(screen.getByRole("button", { name: "Account actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Close month" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    rerender(<OwnerBalanceLedger {...props} selectedView="statements" />);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("region", { name: "Saved statements" })).toHaveLength(1);
  });

  it("opens statements directly and carries the selected scope through every view", () => {
    const { container } = render(<OwnerBalanceLedger
      canAllocate={false} canCorrect={false} canTransfer={false}
      closingAuthority={<section aria-label="Saved statements">Saved PDF and Excel</section>}
      data={data()} organizationName="IPS" selectedMonth="2026-08"
      selectedOwnerPersonId={ownerId} selectedPropertyId={propertyId} selectedView="statements"
    />);
    expect(screen.getByRole("region", { name: "Saved statements" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Monthly balances" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Account actions" })).toBeNull();
    expect(container.querySelector('input[name="view"]')?.getAttribute("value")).toBe("statements");
    for (const [name, view] of [["Summary", "summary"], ["Activity", "activity"], ["Statements", "statements"]]) {
      const link = within(screen.getByRole("navigation", { name: "Owner account views" })).getByRole("link", { name });
      const url = new URL(link.getAttribute("href")!, "http://localhost");
      expect(Object.fromEntries(url.searchParams)).toEqual({ month: "2026-08", ownerPersonId: ownerId, propertyId, view });
      expect(link.getAttribute("aria-current")).toBe(view === "statements" ? "page" : null);
    }
  });

  it("keeps the statement task when opening a row that has accounting issues", () => {
    const registerData = data();
    registerData.accounts = [{
      availableAmount: null, issueCodes: ["owner_roster_missing"], issueCount: 1,
      lastActivityDate: "2026-08-28", lastActivityDetail: "sources=1",
      ownerLabel: "Nora Owner", ownerPersonId: ownerId, periodStatus: "stale",
      propertyId, propertyLabel: "Riverside", remediationPath: `/properties/${propertyId}`,
      withdrawalStatus: "stale",
    }];
    registerData.accountTotal = 1;
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={registerData} organizationName="IPS" selectedMonth="2026-08" selectedView="statements" />);
    expect(screen.getByRole("link", { name: "View statements" }).getAttribute("href"))
      .toContain("view=statements");
    expect(screen.queryByRole("columnheader", { name: "Available" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Resolve ownership" })).toBeNull();
  });

  it("renders exact authoritative components, source lineage, and typed remediation", () => {
    const { container } = render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        canResolveOwnership
        data={data()}
        openingAuthority={<div>Opening balance queue</div>}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedOwnerPersonId={ownerId}
        selectedPropertyId={propertyId}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Owner accounts" }),
    ).toBeTruthy();
    const layout = container.querySelector("main");
    expect(layout?.className).toContain("px-4");
    expect(layout?.className).toContain("sm:px-6");
    expect(layout?.className).toContain("2xl:px-8");
    expect(screen.queryByText("Opening balance queue")).toBeNull();
    expect(screen.getByRole("button", { name: "Account actions" })).toBeTruthy();
    const period = screen.getByTestId("owner-period-2026-08-01");
    expect(within(period).getByText("USD 900,719,925,474.09")).toBeTruthy();
    expect(within(period).getByText("USD 0.09")).toBeTruthy();
    expect(within(period).getByText("USD 2.00")).toBeTruthy();
    expect(within(period).queryByText(/Available owner cash/)).toBeNull();
    expect(within(period).queryByText(/Available withdrawal/)).toBeNull();
    expect(within(period).getByText("Input watermark")).toBeTruthy();
    expect(within(period).getByText("2026-08-31T00:00:00Z")).toBeTruthy();

    const capacity = screen.getByTestId("owner-withdrawal-capacity");
    expect(within(capacity).getByText("Available to distribute")).toBeTruthy();
    expect(within(capacity).getByText("USD 900,719,925,374.09")).toBeTruthy();
    expect(within(capacity).getByText(/As of 2026-08-31/)).toBeTruthy();
    expect(
      within(capacity).getByText(/Committed or reserved: USD 100.00/),
    ).toBeTruthy();

    const source = screen.getByTestId(`owner-source-${allocationSetId}`);
    expect(within(source).getByText("Rent received")).toBeTruthy();
    expect(
      within(source).getByText(/Ownership at event 100.000%/),
    ).toBeTruthy();
    expect(within(source).getByText("Source fingerprint")).toBeTruthy();
    expect(within(source).getByText("b".repeat(64))).toBeTruthy();
    expect(
      within(source).getByText("Owner funds held by IPS +USD 100.01"),
    ).toBeTruthy();

    expect(within(period).getByText("Calculated")).toBeTruthy();
    expect(within(period).getByText("Owner funds held by IPS")).toBeTruthy();
    expect(within(period).getByText("Owner owes IPS")).toBeTruthy();
    expect(screen.getByText("Items to resolve")).toBeTruthy();
    expect(screen.queryByText("Source issues")).toBeNull();

    const remediation = screen.getByTestId(`owner-remediation-${sourceLineId}`);
    expect(
      within(remediation).getByText("Ownership needs resolution"),
    ).toBeTruthy();
    expect(within(remediation).getByText(/owner_roster_missing/)).toBeTruthy();
    expect(
      within(remediation)
        .getByRole("link", { name: "Resolve ownership" })
        .getAttribute("href"),
    ).toContain(`/properties/${propertyId}?returnTo=`);
  });

  it("shows a scannable register before an owner scope is selected", () => {
    render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        canResolveOwnership
        data={{
          ...data(),
          accountTotal: 1,
          accounts: [
            {
              availableAmount: "500.00",
              issueCodes: ["owner_roster_missing", "source_fingerprint_drift"],
              issueCount: 2,
              lastActivityDate: "2026-08-28",
              lastActivityDetail: "sources=13",
              ownerLabel: "Nora Owner",
              ownerPersonId: ownerId,
              periodStatus: "stale",
              propertyId,
              propertyLabel: "Riverside — RS-01",
              remediationPath: `/properties/${propertyId}`,
              withdrawalStatus: "stale",
            },
          ],
        } as unknown as OwnerBalanceData}
        organizationName="IPS"
        selectedMonth="2026-08"
      />,
    );

    expect(screen.getByRole("heading", { name: "Owner accounts" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Owner" })).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Owner" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.getByRole("button", { name: "Apply filters" })).toBeTruthy();

    const register = screen.getByRole("table", { name: "Owner account register" });
    expect(screen.queryByText(/Open an account (for balances|to view its saved statements)/)).toBeNull();
    expect(within(register).getByRole("columnheader", { name: "Owner" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Property" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Available" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Status" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Issues" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Activity" })).toBeTruthy();
    expect(within(register).getByRole("columnheader", { name: "Next action" })).toBeTruthy();

    const account = within(register)
      .getByRole("rowheader", { name: "Nora Owner" })
      .closest("tr")!;
    expect(within(account).getByText("Action required")).toBeTruthy();
    expect(within(account).getByText("High priority")).toBeTruthy();
    expect(account.children[5]?.textContent).toBe("28 Aug 2026");
    expect(
      within(account).getByText("sources=13").closest("details"),
    ).not.toBeNull();
    expect(
      within(account).getByRole("link", { name: "Resolve ownership" }).getAttribute("href"),
    ).toContain(`/properties/${propertyId}?returnTo=`);
  });

  it("shows a focused empty result instead of a selector gate", () => {
    render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        data={{ ...data(), accounts: [] } as unknown as OwnerBalanceData}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedPropertyId={propertyId}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "No owner accounts match these filters" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href"))
      .toBe("/balances?month=2026-08");
    expect(screen.queryByText("Choose a property and owner")).toBeNull();
  });

  it("exposes only the checked actions delegated to the current role", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer={false}
        data={{ ...data(), queue: data().queue.map(item => ({ ...item, allocationState: "pending", remediationDetail: null, remediationCode: null })) }}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedOwnerPersonId={ownerId}
        selectedPropertyId={propertyId}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Assign to owner balance" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Account actions" }));
    expect(
      screen.getByRole("menuitem", { name: "Calculate month" }),
    ).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("button", { name: "Record owner contribution" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Record owner reimbursement" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Record owner distribution" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Transfer balance" }),
    ).toBeNull();

    rerender(
      <OwnerBalanceLedger
        canAllocate={false}
        canCorrect={false}
        canTransfer={false}
        data={data()}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedOwnerPersonId={ownerId}
        selectedPropertyId={propertyId}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Assign to owner balance" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate month" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Record owner/ })).toBeNull();
  });

  it("keeps account actions fail-closed when no exact scope is selected", () => {
    render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        data={{ ...data(), periods: [], queue: [], sources: [] }}
        organizationName="IPS"
        selectedMonth="2026-08"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "No owner accounts yet" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Generate month" })).toBeNull();
  });

  it("keeps opening and close workflows in focused dialogs after scope selection", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        closingAuthority={<div>Month close workflow</div>}
        data={{ ...data(), periods: [], queue: [], sources: [] }}
        openingAuthority={<div>Opening balance workflow</div>}
        organizationName="IPS"
        selectedMonth="2026-08"
      />,
    );

    expect(screen.queryByText("Opening balance workflow")).toBeNull();
    expect(screen.queryByText("Month close workflow")).toBeNull();

    rerender(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect
        canTransfer
        closingAuthority={<div>Month close workflow</div>}
        data={data()}
        openingAuthority={<div>Opening balance workflow</div>}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedOwnerPersonId={ownerId}
        selectedPropertyId={propertyId}
      />,
    );

    expect(screen.queryByText("Opening balance workflow")).toBeNull();
    expect(screen.queryByText("Month close workflow")).toBeNull();
    expect(screen.queryByRole("button", { name: "Opening balance" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate month" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Account actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Opening balance" }));
    expect(
      within(screen.getByRole("dialog", { name: "Opening balance" })).getByText(
        "Opening balance workflow",
      ),
    ).toBeTruthy();
  });

  it("opens month calculation from the same account action menu", async () => {
    const user = userEvent.setup();
    render(
      <OwnerBalanceLedger
        canAllocate
        canGenerate
        canCorrect={false}
        canTransfer={false}
        data={data()}
        organizationName="IPS"
        selectedMonth="2026-08"
        selectedOwnerPersonId={ownerId}
        selectedPropertyId={propertyId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Account actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Calculate month" }));

    const dialog = screen.getByRole("dialog", { name: "Calculate month" });
    expect(within(dialog).getByRole("button", { name: "Generate month" })).toBeTruthy();
  });

  it.each(["blocked", "unavailable", "historical_not_eligible", "period_stale"])(
    "does not present %s closing cash as current withdrawal capacity",
    (status) => {
      const blocked = data();
      blocked.periods[0]!.components[0]!.closingAmount = "975.00" as never;
      blocked.periods[0]!.availableWithdrawal = "975.00" as never;
      blocked.withdrawalCapacity = {
        asOfDate: "2026-07-31",
        authoritativeHeldCash: "500.00",
        availableWithdrawal: null,
        committedReserved: "25.00",
        periodStatus: status === "period_stale" ? "stale" : "ready",
        status,
      } as OwnerBalanceData["withdrawalCapacity"];

      render(
        <OwnerBalanceLedger
          canAllocate
        canGenerate
          canCorrect
          canTransfer={false}
          data={blocked}
          organizationName="IPS"
          selectedMonth="2026-07"
          selectedOwnerPersonId={ownerId}
          selectedPropertyId={propertyId}
        />,
      );

      const capacity = screen.getByTestId("owner-withdrawal-capacity");
      expect(
        within(capacity).getByText("Distribution amount unavailable"),
      ).toBeTruthy();
      expect(within(capacity).queryByText("USD 500.00")).toBeNull();
      const period = screen.getByTestId("owner-period-2026-08-01");
      expect(within(period).getByText("Calculated")).toBeTruthy();
      expect(within(period).getByText("USD 975.00")).toBeTruthy();
      expect(within(period).queryByText(/Available owner cash/)).toBeNull();
      expect(screen.queryByText("Ready to distribute")).toBeNull();
    },
  );

  it.each(["blocked", "unavailable", "available"])("register distribution wording follows %s capacity, not a calculated month alone", (withdrawalStatus) => {
    const input = data();
    input.accounts = [{
      availableAmount: withdrawalStatus === "available" ? "975.00" : null,
      issueCodes: [], issueCount: 0, lastActivityDate: "2026-08-31", lastActivityDetail: null,
      ownerLabel: "Nora Owner", ownerPersonId: ownerId, periodStatus: "ready",
      propertyId, propertyLabel: "Riverside", remediationPath: null, withdrawalStatus,
    }] as OwnerBalanceData["accounts"];
    input.accountTotal = 1;
    render(<OwnerBalanceLedger canAllocate={false} canCorrect={false} canTransfer={false}
      data={input} organizationName="IPS" selectedMonth="2026-08" />);
    if (withdrawalStatus === "available") {
      expect(screen.getByText("Ready to distribute")).toBeTruthy();
    } else {
      expect(screen.queryByText("Ready to distribute")).toBeNull();
      expect(screen.getByText("Distribution unavailable")).toBeTruthy();
    }
  });
});

function data(): OwnerBalanceData {
  return {
    accountPage: 1,
    accountPageCount: 1,
    accountPageSize: 12,
    accountTotal: 0,
    accounts: [],
    ownerOptions: [
      { id: ownerId, label: "Nora Owner", propertyIds: [propertyId] },
    ],
    periods: [
      {
        availableWithdrawal: "900719925474.09" as never,
        blockedReasonCode: null,
        blockedReasonDetail: null,
        components: [
          {
            closingAmount: "900719925474.09" as never,
            component: "ips_held_owner_cash",
            movementAmount: "0.09" as never,
            openingAmount: "900719925474.00" as never,
          },
          {
            closingAmount: "2.00" as never,
            component: "owner_due_to_ips",
            movementAmount: "-3.00" as never,
            openingAmount: "5.00" as never,
          },
          {
            closingAmount: "4.00" as never,
            component: "ips_due_to_owner",
            movementAmount: "4.00" as never,
            openingAmount: "0.00" as never,
          },
          {
            closingAmount: "50.00" as never,
            component: "security_deposit_custody",
            movementAmount: "50.00" as never,
            openingAmount: "0.00" as never,
          },
        ],
        id: "00000000-0000-4000-8000-000000000009",
        inputHash: "a".repeat(64),
        inputWatermark: "2026-08-31T00:00:00Z",
        monthStart: "2026-08-01",
        status: "ready",
      },
    ],
    propertyOptions: [{ id: propertyId, label: "RS-01 — Riverside" }],
    queue: [
      {
        allocationSetId: null,
        allocationState: "blocked",
        eventDate: "2026-08-15",
        grossSignedAmount: "-100.01" as never,
        remediationCode: "owner_roster_missing",
        remediationDetail: { setup_path: `/properties/${propertyId}` },
        sourceId,
        sourceLineId,
        sourceType: "owner_paid_cost",
      },
    ],
    sources: [
      {
        allocatedGrossSignedAmount: "100.01" as never,
        allocationBasis: "effective_roster",
        allocationSetId,
        eventDate: "2026-08-10",
        grossSignedAmount: "100.01" as never,
        movements: [
          {
            component: "ips_held_owner_cash",
            id: movementId,
            reversalOfMovementId: null,
            signedAmount: "100.01" as never,
          },
        ],
        ownershipPercentSnapshot: "100.000",
        ownershipRosterHash: "c".repeat(64),
        reversalOfAllocationSetId: null,
        sourceFingerprint: "b".repeat(64),
        sourceId,
        sourceLineId,
        sourceType: "tenant_rent_receipt",
      },
    ],
    withdrawalCapacity: {
      asOfDate: "2026-08-31",
      authoritativeHeldCash: "900719925474.09" as never,
      availableWithdrawal: "900719925374.09" as never,
      committedReserved: "100.00" as never,
      periodStatus: "ready",
      status: "available",
    },
  } as unknown as OwnerBalanceData;
}
