/* @vitest-environment jsdom */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PilotAttemptMonitor } from "@/lib/observability/blocked-attempt-client";
import {
  LeaseDetailScreen,
  type LeaseActionPermissions,
} from "@/features/leases/components/lease-detail-screen";
import { buildLeaseSummary } from "@/features/leases/data/lease-summary";
import type { LeasePaymentResolutionData } from "@/features/finance-operations/finance-operations.types";
import type { LeaseRecordSection } from "@/features/leases/lease-detail-route";
import type {
  HistoricalRentCorrectionCandidate,
  LeaseBillingFormConfig,
  LeaseBillingRule,
} from "@/features/leases/lease.types";

const historicalCorrectionMocks = vi.hoisted(() => ({ apply: vi.fn(), preview: vi.fn() }));
const feeDateMocks = vi.hoisted(() => ({ list: vi.fn(), preview: vi.fn(), correct: vi.fn() }));
const depositActionMocks = vi.hoisted(() => ({ record: vi.fn(), requirement: vi.fn() }));
const depositCorrectionMocks = vi.hoisted(() => ({ fix: vi.fn(async () => ({})) }));
const leaseEditorMocks = vi.hoisted(() => ({ billing: vi.fn(), term: vi.fn(), carryBilling: vi.fn() }));
const lifecycleMocks = vi.hoisted(() => ({ transition: vi.fn() }));
const actionMocks = vi.hoisted(() => ({
  confirmOwnerCollectionAction: vi.fn(),
  recordTenantInvoicePaymentAction: vi.fn(),
  retryTenantReceiptPdfAction: vi.fn(),
}));
const routerMocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("@/lib/dates/format", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dates/format")>();

  return {
    ...actual,
    formatDate: (value: string | Date) => {
      if (value === "2026-08-01" || value === "2026-08-31") {
        return new Intl.DateTimeFormat("en-GB", {
          day: "2-digit",
          month: "short",
          timeZone: "America/Los_Angeles",
          year: "numeric",
        }).format(new Date(value));
      }

      return actual.formatDate(value);
    },
  };
});

vi.mock("@/features/leases/deposit-correction-actions", () => ({
  fixLeaseDepositEventAction: (...args: unknown[]) => depositCorrectionMocks.fix(...(args as [])),
  removeLeaseDepositEventAction: async () => ({}),
}));

vi.mock("@/features/leases/actions", () => ({
  carryForwardLeaseRenewalBillingAction: (...args: unknown[]) => leaseEditorMocks.carryBilling(...args),
  recordCompletedDraftLeaseAction: async () => ({}),
  renewAndActivateDraftLeaseAction: async () => ({}),
  archiveLeaseAction: async () => ({}),
  cancelLeaseActivationAction: async () => ({}),
  createLeaseAction: async () => ({}),
  recordCurrentLeaseOccupancyEvidenceAction: async () => ({}),
  recordLeaseDepositEventAction: (...args: unknown[]) => depositActionMocks.record(...args),
  restoreLeaseAction: async () => ({}),
  scheduleLeaseActivationAction: async () => ({}),
  scheduleFutureRentTermAction: (...args: unknown[]) => leaseEditorMocks.term(...args),
  saveLeaseBillingRulesAction: (...args: unknown[]) => leaseEditorMocks.billing(...args),
  transitionLeaseLifecycleAction: (...args: unknown[]) => lifecycleMocks.transition(...args),
  updateLeaseAction: async () => ({}),
}));

vi.mock("@/features/leases/historical-rent-correction-actions", () => ({
  applyHistoricalRentCorrectionAction: (...args: unknown[]) => historicalCorrectionMocks.apply(...args),
  previewHistoricalRentCorrectionAction: (...args: unknown[]) => historicalCorrectionMocks.preview(...args),
}));

vi.mock("@/features/leases/deposit-requirement-actions", () => ({
  updateDepositRequirementAction: (...args: unknown[]) => depositActionMocks.requirement(...args),
}));

vi.mock("@/features/leases/fee-payment-date-actions", () => ({
  listFeePaymentDateCandidatesAction: feeDateMocks.list,
  previewFeePaymentDateCorrectionAction: feeDateMocks.preview,
  correctFeePaymentDateAction: feeDateMocks.correct,
}));

vi.mock("@/features/finance-operations/actions", () => actionMocks);

vi.mock("next/navigation", () => ({
  usePathname: () => "/leases/lease-1",
  useRouter: () => routerMocks,
}));

beforeEach(() => {
  feeDateMocks.list.mockReset().mockResolvedValue({ candidates: [] });
  feeDateMocks.preview.mockReset();
  feeDateMocks.correct.mockReset();
  lifecycleMocks.transition.mockReset().mockResolvedValue({});
  depositActionMocks.record.mockReset().mockResolvedValue({});
  depositActionMocks.requirement.mockReset().mockResolvedValue({ status: "success", message: "Required deposit updated. The held balance is unchanged." });
  leaseEditorMocks.billing.mockReset().mockResolvedValue({});
  leaseEditorMocks.term.mockReset().mockResolvedValue({});
  leaseEditorMocks.carryBilling.mockReset().mockResolvedValue({ status: "success" });
  historicalCorrectionMocks.apply.mockReset();
  historicalCorrectionMocks.preview.mockReset();
  actionMocks.confirmOwnerCollectionAction.mockReset();
  actionMocks.recordTenantInvoicePaymentAction.mockReset();
  actionMocks.retryTenantReceiptPdfAction.mockReset();
  routerMocks.refresh.mockReset();
  routerMocks.replace.mockReset();
  Object.defineProperties(HTMLElement.prototype, {
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: () => undefined },
    scrollIntoView: { configurable: true, value: () => undefined },
    setPointerCapture: { configurable: true, value: () => undefined },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
});

describe("LeaseDetailScreen", () => {
  it("hides mismatched rent and deposit panels while preserving lease section navigation", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-08-01", enforced: true }}>
      {detailElement("rent", { ...makeLease(), financialGeneration: 2 })}
    </FinancialWriteProvider>);
    expect(screen.getByRole("navigation", { name: "Lease record sections" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Lease record details" })).toBeNull();
    expect(screen.getAllByText(/Reload the page to verify/).length).toBeGreaterThan(0);
  });
  it("hides stale payment resolution even when the lease generation matches", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-08-01", enforced: true }}>
      {detailElement("rent", { ...makeLease(), financialGeneration: 1 }, allLeasePermissions, { paymentResolution: { ...resolutionFixture(), financialGeneration: 2 } })}
    </FinancialWriteProvider>);
    expect(screen.queryByRole("heading", { name: "Resolve outstanding rent" })).toBeNull();
    expect(screen.getByText(/Reload the page to verify/)).toBeTruthy();
  });

  it.each(["unit-1", null])("connects rent details to the fixed finance scope for unit %s", (unitId) => {
    const lease = makeLease();
    lease.formValues.unitId = unitId;
    const origin = unitId ? "/units/unit-1?section=lease" : "/properties/property-1?section=overview";
    renderDetail("rent", lease, allLeasePermissions, { returnTo: origin, canViewPropertyRecords: true });
    const href = screen.getByRole("link", { name: "View rent and charges" }).getAttribute("href")!;
    const url = new URL(href, "https://nestory.invalid");
    expect(url.pathname).toBe(unitId ? "/units/unit-1/finance" : "/properties/property-1/finance");
    expect(url.searchParams.get("view")).toBe("rent");
    const leaseReturn = new URL(url.searchParams.get("returnTo")!, "https://nestory.invalid");
    expect(leaseReturn.pathname).toBe("/leases/lease-1");
    expect(leaseReturn.searchParams.get("section")).toBe("rent");
    expect(leaseReturn.searchParams.get("returnTo")).toBe(origin);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(routerMocks.replace).not.toHaveBeenCalled();
    expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
    expect(depositActionMocks.record).not.toHaveBeenCalled();
  });

  it("does not offer the rent finance connection without finance viewing permission", () => {
    renderDetail("rent", makeLease(), allLeasePermissions, { canViewFinance: false });
    expect(screen.queryByRole("link", { name: "View rent and charges" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Rent & deposit" })).toBeTruthy();
  });

  it.each(["unit-1", null])("uses authorized lease-filtered finance without property access for %s", (unitId) => {
    const lease = makeLease();
    lease.formValues.unitId = unitId;
    renderDetail("rent", lease, allLeasePermissions, { canViewPropertyRecords: false, returnTo: "/leases?q=Dara&page=2" });
    const href = screen.getByRole("link", { name: "View rent and charges" }).getAttribute("href")!;
    const url = new URL(href, "https://nestory.invalid");
    expect(url.pathname).toBe("/rent-income");
    expect(url.searchParams.get("leaseId")).toBe(lease.id);
    const origin = new URL(url.searchParams.get("returnTo")!, "https://nestory.invalid");
    expect(origin.pathname).toBe(`/leases/${lease.id}`);
    expect(origin.searchParams.get("section")).toBe("rent");
    expect(origin.searchParams.get("returnTo")).toBe("/leases?q=Dara&page=2");
  });

  it("retains the filtered origin after payment success without losing receipt guidance", async () => {
    const returnTo = "/units/unit-1/finance?view=rent&q=Alice&status=unpaid&sort=due&page=2";
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValue({
      artifactHref: "/api/finance/documents/receipt-1", message: "Payment recorded.",
      paymentId: "payment-1", publicationStatus: "published", status: "success",
    });
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(), returnTo,
    });
    expect(screen.getByRole("link", { name: "Payment is not received" }).getAttribute("href")).toBe(returnTo);
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(routerMocks.replace).toHaveBeenCalledWith(
      `/leases/lease-1?${new URLSearchParams({ returnTo })}`,
    ));
    view.rerender(detailElement("overview", makeLease(), allLeasePermissions, { returnTo }));
    expect(screen.getByRole("link", { name: "Download receipt" }).getAttribute("href")).toBe("/api/finance/documents/receipt-1");
    expect(screen.getByRole("link", { name: "Back to previous view" }).getAttribute("href")).toBe(returnTo);
    for (const link of within(screen.getByRole("navigation", { name: "Lease record sections" })).getAllByRole("link")) {
      expect(new URL(link.getAttribute("href")!, "https://nestory.invalid").searchParams.get("returnTo")).toBe(returnTo);
    }
    expect(actionMocks.recordTenantInvoicePaymentAction).toHaveBeenCalledTimes(1);
  });

  it("keeps cancellation mutation-free and rejects external origins", () => {
    renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(), returnTo: "//evil.test",
    });
    expect(screen.getByRole("link", { name: "Payment is not received" }).getAttribute("href")).toBe("/leases/lease-1");
    expect(screen.queryByRole("link", { name: "Back to previous view" })).toBeNull();
    expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
  });

  it.each([false, true])("gates property breadcrumbs without losing lease context (%s)", (canViewPropertyRecords) => {
    const { container } = renderDetail("overview", makeLease(), allLeasePermissions, { canViewPropertyRecords });
    expect(screen.getAllByText(/Riverside House/).length).toBeGreaterThan(0);
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    if (canViewPropertyRecords) {
      expect(within(breadcrumb).getByRole("link", { name: "Properties" }).getAttribute("href")).toBe("/properties");
      expect(container.querySelector('a[href="/units/unit-1"]')).toBeTruthy();
    } else {
      expect(container.querySelector('a[href="/properties"], a[href="/properties/property-1"], a[href="/units/unit-1"]')).toBeNull();
      expect(within(breadcrumb).getByRole("link", { name: "Leases" }).getAttribute("href")).toBe("/leases");
    }
    expect(screen.getByRole("navigation", { name: "Lease record sections" })).toBeTruthy();
  });

  it("shows a zero requirement without marking it received in payment resolution", () => {
    const lease = makeLease();
    Object.assign(lease.deposits[0]!, { amount: 0, amountCents: 0, receivedAmount: 0, statusLabel: "No deposit required" });
    renderDetail("overview", lease, allLeasePermissions, { paymentResolution: resolutionFixture() });
    expect(screen.getByText("No deposit required")).toBeTruthy();
    expect(screen.queryByText("Received", { exact: true })).toBeNull();
  });

  it("replaces the record sections with the focused payment resolution", () => {
    renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });

    expect(
      screen.getByRole("heading", { name: "Resolve outstanding rent" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("navigation", { name: "Lease record sections" }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Alice Tenant — Unit 2A",
      }),
    ).not.toBeNull();
    expect(
      screen.getByText("Riverside House · 01 Jul 2026–30 Jun 2027"),
    ).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(1);
    const defaultButtons = screen
      .getAllByRole("button")
      .filter((button) => button.getAttribute("data-variant") === "default");
    expect(defaultButtons).toHaveLength(1);
    expect(defaultButtons[0]).toBe(
      screen.getByRole("button", { name: "Record USD 258.00 payment" }),
    );
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("keeps one More trigger when focused on a draft Lease", () => {
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";

    renderDetail("overview", lease, allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });

    expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Edit draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("keeps the ordinary four-section Lease record when focus is absent", () => {
    renderDetail("overview");

    const nav = screen.getByRole("navigation", {
      name: "Lease record sections",
    });
    expect(within(nav).getByRole("link", { name: "Overview" })).not.toBeNull();
    expect(
      within(nav).getByRole("link", { name: "Rent & deposit" }),
    ).not.toBeNull();
    expect(
      within(nav).getByRole("link", { name: "Move-in & move-out" }),
    ).not.toBeNull();
    expect(
      within(nav).getByRole("link", { name: "Files & history" }),
    ).not.toBeNull();
  });

  it("shows a fallback route notice and its optional destination", () => {
    renderDetail("overview", makeLease(), allLeasePermissions, {
      routeNotice: {
        href: "/rent-income?leaseId=lease-1",
        linkLabel: "Open Finance",
        message: "Confirm owner collection in Finance.",
      },
    });

    expect(screen.getByRole("status").textContent).toContain(
      "Confirm owner collection in Finance.",
    );
    expect(
      screen.getByRole("link", { name: "Open Finance" }).getAttribute("href"),
    ).toBe("/rent-income?leaseId=lease-1");
    expect(
      screen.getByRole("navigation", { name: "Lease record sections" }),
    ).not.toBeNull();
  });

  it("shows a route notice introduced by a same-Lease rerender", () => {
    const view = renderDetail("overview");
    expect(screen.queryByRole("status")).toBeNull();

    view.rerender(
      detailElement("overview", makeLease(), allLeasePermissions, {
        routeNotice: {
          message: "This invoice is voided and cannot receive a payment.",
        },
      }),
    );

    expect(screen.getByRole("status").textContent).toContain(
      "This invoice is voided and cannot receive a payment.",
    );
  });

  it("removes a route notice when the same Lease returns to normal", () => {
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      routeNotice: {
        message: "That invoice is no longer available for this Lease.",
      },
    });
    expect(screen.getByRole("status")).not.toBeNull();

    view.rerender(detailElement("overview"));

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("does not retain a route notice above a later focused query", () => {
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      routeNotice: {
        message: "That invoice is no longer available for this Lease.",
      },
    });

    view.rerender(
      detailElement("overview", makeLease(), allLeasePermissions, {
        paymentResolution: resolutionFixture(),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Resolve outstanding rent" }),
    ).not.toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("carries published-receipt payment success into the returned summary once", async () => {
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValue({
      artifactHref: "/api/finance/documents/receipt-1",
      message: "Payment recorded.",
      paymentId: "payment-1",
      publicationStatus: "published",
      status: "success",
    });
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => {
      expect(routerMocks.replace).toHaveBeenCalledWith("/leases/lease-1");
    });

    view.rerender(detailElement("overview"));
    expect(screen.getByRole("status").textContent).toContain("Payment recorded.");
    expect(
      screen
        .getByRole("link", { name: "Download receipt" })
        .getAttribute("href"),
    ).toBe("/api/finance/documents/receipt-1");

    const nextResolution = resolutionFixture();
    nextResolution.invoice = {
      ...nextResolution.invoice,
      id: "invoice-2",
      invoiceNumber: "INV-202608-002",
    };

    view.rerender(
      detailElement("overview", makeLease(), allLeasePermissions, {
        paymentResolution: nextResolution,
      }),
    );

    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Resolve outstanding rent" }),
    ).not.toBeNull();

    view.rerender(detailElement("overview"));
    expect(screen.queryByRole("status")).toBeNull();

    view.rerender(
      detailElement("overview", makeLease(), allLeasePermissions, {
        routeNotice: {
          message: "This invoice is voided and cannot receive a payment.",
        },
      }),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "This invoice is voided and cannot receive a payment.",
    );
    expect(screen.getByRole("status").textContent).not.toContain(
      "Payment recorded.",
    );
  });

  it("carries receipt-unavailable payment success into the returned summary once", async () => {
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValue({
      artifactHref: null,
      message: "Payment recorded. Receipt unavailable.",
      paymentId: "payment-1",
      publicationStatus: "failed",
      status: "success",
    });
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });

    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => {
      expect(routerMocks.replace).toHaveBeenCalledWith("/leases/lease-1");
    });

    view.rerender(detailElement("overview"));
    expect(screen.getByRole("status").textContent).toContain(
      "Payment recorded. Receipt unavailable.",
    );
    expect(
      screen.getByRole("button", { name: "Create receipt again" }),
    ).not.toBeNull();
    expect(
      view.container.querySelector<HTMLInputElement>('input[name="paymentId"]')
        ?.value,
    ).toBe("payment-1");

    view.rerender(detailElement("rent"));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps one useful More trigger in focused view without Lease mutation authority", async () => {
    const user = userEvent.setup();
    renderDetail(
      "overview",
      makeLease(),
      {
        canActivate: false,
        canArchive: false,
        canChangeTerms: false,
        canClose: false,
        canPrepare: false,
      },
      { paymentResolution: resolutionFixture() },
    );

    expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(
      screen.getByRole("menuitem", { name: "Open full lease record" }),
    ).not.toBeNull();
  });

  it.each([true, false])("preserves payment success and stops ambiguous receipt retries (initial result: %s)", async (initialReview) => {
    const message = "Receipt history needs finance support review. Retrying cannot resolve the payment order.";
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValue({
      message: `Payment recorded. ${initialReview ? message : "Receipt unavailable."}`,
      paymentId: "payment-review",
      publicationStatus: "failed",
      ...(initialReview ? { receiptRequiresReview: true } : {}),
      status: "success",
    });
    actionMocks.retryTenantReceiptPdfAction.mockResolvedValue({
      message, receiptRequiresReview: true, status: "error",
    });
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(routerMocks.replace).toHaveBeenCalledWith("/leases/lease-1"));
    view.rerender(detailElement("overview"));
    expect(screen.getByRole("status").textContent).toContain("Payment recorded.");
    if (initialReview) {
      expect(screen.getByRole("status").textContent).toContain(message);
      expect(actionMocks.retryTenantReceiptPdfAction).not.toHaveBeenCalled();
    } else {
      fireEvent.submit(screen.getByRole("button", { name: "Create receipt again" }).closest("form")!);
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      const form = actionMocks.retryTenantReceiptPdfAction.mock.calls[0]![1] as FormData;
      expect(form.get("paymentId")).toBe("payment-review");
    }
    expect(screen.queryByRole("button", { name: "Create receipt again" })).toBeNull();
    expect(actionMocks.recordTenantInvoicePaymentAction).toHaveBeenCalledOnce();
  });

  it("replaces the focused URL after an authoritative payment succeeds", async () => {
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValue({
      artifactHref: "/api/finance/documents/receipt-1",
      message: "Payment recorded.",
      paymentId: "payment-1",
      publicationStatus: "published",
      status: "success",
    });
    const view = renderDetail("overview", makeLease(), allLeasePermissions, {
      paymentResolution: resolutionFixture(),
    });

    fireEvent.submit(view.container.querySelector("form")!);

    await waitFor(() => {
      expect(routerMocks.replace).toHaveBeenCalledWith("/leases/lease-1");
    });
    expect(routerMocks.refresh).toHaveBeenCalledOnce();
  });

  it("provides one ordered record with four sections", () => {
    renderDetail("overview");

    const nav = screen.getByRole("navigation", {
      name: "Lease record sections",
    });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Overview",
      "Rent & deposit",
      "Move-in & move-out",
      "Files & history",
    ]);
    expect(
      screen.getByRole("heading", { level: 1, name: "Alice Tenant" }),
    ).not.toBeNull();
    expect(
      screen.getAllByText(/Riverside House \/ Unit 2A/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Renew lease" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Manage lease" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Change rent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit lease" })).toBeNull();
  });

  it("keeps database lifecycle fields out of the active lease workflow", () => {
    renderDetail("overview");

    expect(screen.queryByRole("button", { name: "Edit lease" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Term status" })).toBeNull();
  });

  it("keeps task-specific management discoverable outside Overview without exposing active editing", async () => {
    const user = userEvent.setup();
    renderDetail("rent");

    expect(screen.queryByRole("button", { name: "Edit lease" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit draft" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    expect(screen.getByRole("menuitem", { name: "Change rent" })).not.toBeNull();
    expect(screen.getByRole("menuitem", { name: "Record notice" })).not.toBeNull();
    expect(screen.getByRole("menuitem", { name: "Complete move-out" })).not.toBeNull();
  });

  it("defaults Change rent to the organization rent-policy month", async () => {
    const user = userEvent.setup();
    renderDetail("rent", makeLease(), allLeasePermissions, {
      billingFormConfig: { companyOptions: [], organizationName: "Pilot",
        operationalTimezone: "America/New_York", rentBusinessDate: "2026-08-31" },
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Change rent" }));
    const dialog = screen.getByRole("dialog", { name: "Change rent" });
    const form = dialog.querySelector("form")!;
    expect(new FormData(form).get("startDate")).toBe("2026-08-01");
    expect(within(dialog).getByText(/including the current or a past month/)).not.toBeNull();
  });

  it("lets Today replace the default effective month without changing the term end", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
    try {
      const user = userEvent.setup();
      renderDetail("rent", makeLease(), allLeasePermissions, {
        billingFormConfig: {
          companyOptions: [],
          organizationName: "Pilot",
          operationalTimezone: "UTC",
          rentBusinessDate: "2026-08-15",
        },
      });
      await user.click(screen.getByRole("button", { name: "Manage lease" }));
      await user.click(screen.getByRole("menuitem", { name: "Change rent" }));
      const dialog = screen.getByRole("dialog", { name: "Change rent" });
      const form = dialog.querySelector("form")!;
      const originalEndDate = new FormData(form).get("endDate");
      expect(new FormData(form).get("startDate")).toBe("2026-08-01");

      await user.click(within(dialog).getByRole("combobox", { name: "Effective date" }));
      await user.click(screen.getByRole("button", { name: "Today" }));

      expect(new FormData(form).get("startDate")).toBe("2026-08-15");
      expect(new FormData(form).get("endDate")).toBe(originalEndDate);
      expect(within(dialog).getByText(/Choose the first day of the month/)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps historical correction distinct from future Change rent for Super Admin", async () => {
    const user = userEvent.setup();
    renderDetail(
      "rent",
      makeLease(),
      { ...allLeasePermissions, canCorrectHistoricalRent: true },
      {
        historicalRentCorrectionCandidates: [
          {
            billingPeriodEnd: "2026-08-31",
            billingPeriodStart: "2026-08-01",
            currency: "USD",
            invoiceId: "11111111-1111-4111-8111-111111111111",
            invoiceNumber: "INV-202608-001",
            originalDueDate: "2026-08-05",
            originalDueDay: 5,
            originalRentAmount: 900,
            paymentStatus: "paid",
            settledAmount: 900,
          },
        ],
      },
    );

    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    expect(screen.getByRole("menuitem", { name: "Change rent" })).not.toBeNull();
    await user.click(
      screen.getByRole("menuitem", { name: "Correct historical rent" }),
    );

    const dialog = screen.getByRole("dialog", {
      name: "Correct historical rent",
    });
    expect(within(dialog).getByText(/one issued month/)).not.toBeNull();
    expect(
      within(dialog).getByRole("combobox", { name: "Issued rent period" }),
    ).not.toBeNull();
    expect(within(dialog).getByLabelText("Corrected rent amount")).not.toBeNull();
    expect(within(dialog).getByLabelText("Corrected due day")).not.toBeNull();
    expect(within(dialog).getByLabelText("Reason (optional)")).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Preview correction" }),
    ).not.toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Apply historical correction" }),
    ).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Corrected rent amount"), { target: { value: "0" } });
    expect(within(dialog).getByRole("link", { name: "Open invoice" }).getAttribute("href")).toContain("11111111-1111-4111-8111-111111111111");
    expect(within(dialog).getByText(/review the receipt before changing the charge/i)).not.toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Review move-out" })).toBeNull();
  });

  it("gives Finance Managers a current-month rent edit with reason and balance preview", async () => {
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({
      status: "preview",
      preview: {
        blockers: [],
        canApply: true,
        correctedDueDate: "2026-09-05",
        correctedDueDay: 5,
        correctedRentAmount: 1100,
        immutableEvidence: { receiptsRetained: true },
        invoiceId,
        invoiceNumber: "INV-202609-001",
        ipsRentSettledAmount: 400,
        managementFeeDelta: 10,
        originalDueDate: "2026-09-05",
        originalDueDay: 5,
        originalRentAmount: 1000,
        ownerRentSettledAmount: 0,
        previewHash: "a".repeat(64),
        projectedTenantCreditAmount: 0,
        rentDelta: 100,
      },
    });
    renderDetail(
      "rent",
      makeLease(),
      { ...allLeasePermissions, canEditCurrentRent: true },
      {
        billingFormConfig: {
          companyOptions: [],
          operationalTimezone: "Asia/Phnom_Penh",
          organizationName: "Pilot",
          rentBusinessDate: "2026-09-30",
        },
        historicalRentCorrectionCandidates: [{
          billingPeriodEnd: "2026-09-30",
          billingPeriodStart: "2026-09-01",
          currency: "USD",
          invoiceId,
          invoiceNumber: "INV-202609-001",
          originalDueDate: "2026-09-05",
          originalDueDay: 5,
          originalRentAmount: 1000,
          paymentStatus: "partly_paid",
          settledAmount: 400,
        }],
      },
    );

    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    expect(screen.queryByRole("menuitem", { name: "Correct management fee" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Edit this month's rent" }));
    const dialog = screen.getByRole("dialog", { name: "Edit this month's rent" });
    expect(within(dialog).queryByLabelText("Corrected due day")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Corrected rent amount"), {
      target: { value: "1100" },
    });
    expect((within(dialog).getByLabelText("Reason (optional)") as HTMLInputElement).validity.valueMissing).toBe(false);
    expect(historicalCorrectionMocks.preview).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("button", { name: "Save this month's rent" })).toBeNull();
    await user.type(
      within(dialog).getByLabelText("Reason (optional)"),
      "Signed correction for this month",
    );
    await user.click(within(dialog).getByRole("button", { name: "Preview correction" }));
    expect(await within(dialog).findByText("Payments retained")).not.toBeNull();
    expect(within(dialog).getByText("Rent balance after edit")).not.toBeNull();
    expect(within(dialog).getByText("700.00")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Save this month's rent" })).not.toBeNull();
    const preview = within(dialog).getByRole("region", { name: "Correction preview" });
    expect(within(preview).getByText("400.00", { exact: true })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Corrected rent amount"), { target: { value: "1101" } });
    expect(within(dialog).getByText("The inputs changed after preview. Preview again before applying.", { exact: true })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Save this month's rent" })).toBeNull();
  });

  it.each([false, true])("describes correction cash honestly without promising tenant credit (blocked: %s)", async (blocked) => {
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({
      status: "success",
      preview: {
        invoiceId,
        correctedDueDay: 5,
        correctedDueDate: "2026-08-05",
        correctedRentAmount: 800,
        originalDueDate: "2026-08-05",
        originalRentAmount: 900,
        managementFeeDelta: -10,
        projectedTenantCreditAmount: blocked ? 100 : 0,
        canApply: !blocked,
        previewHash: "a".repeat(64),
        blockers: blocked ? [{ code: "historical_rent_tenant_credit_unsupported" }] : [],
      },
    });
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{
        billingPeriodEnd: "2026-08-31", billingPeriodStart: "2026-08-01", currency: "USD",
        invoiceId, invoiceNumber: "INV-202608-001", originalDueDate: "2026-08-05",
        originalDueDay: 5, originalRentAmount: 900, paymentStatus: blocked ? "paid" : "partial",
        settledAmount: blocked ? 900 : 400,
      }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct historical rent" }));
    fireEvent.change(screen.getByLabelText("Corrected rent amount"), { target: { value: "800" } });
    await user.type(screen.getByLabelText("Reason (optional)"), "Signed lease amount correction");
    await user.click(screen.getByRole("button", { name: "Preview correction" }));
    expect(await screen.findByRole("heading", { name: "Review correction" })).not.toBeNull();
    expect(screen.getByText("Management fee change")).not.toBeNull();
    expect(screen.getByText("Excess collected (unsupported)")).not.toBeNull();
    expect(screen.queryByText(/Any excess becomes|Tenant credit liability|Append-only preview/)).toBeNull();
    if (blocked) {
      expect(screen.getByText(/No refund or tenant credit has been recorded/)).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Apply historical correction" })).toBeNull();
    } else {
      expect(screen.getByText(/Collected cash stays unchanged/)).not.toBeNull();
      expect(screen.getByRole("button", { name: "Apply historical correction" })).not.toBeNull();
    }
  });

  it("keeps historical rent available after a fee-only correction but prevents a second fee correction", async () => {
    const user = userEvent.setup();
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{
        billingPeriodEnd: "2020-08-31", billingPeriodStart: "2020-08-01", currency: "USD",
        invoiceId: "11111111-1111-4111-8111-111111111111", invoiceNumber: "INV-FEE-CORRECTED",
        originalDueDate: "2020-08-05", originalDueDay: 5, originalRentAmount: 1450,
        originalManagementFeeAmount: 48.33, managementFeeCorrected: true,
        paymentStatus: "paid", settledAmount: 1450,
      }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct historical rent" }));
    const rentDialog = screen.getByRole("dialog", { name: "Correct historical rent" });
    expect(within(rentDialog).getByLabelText("Corrected rent amount")).not.toBeNull();
    expect(within(rentDialog).getByRole("combobox", { name: "Issued rent period" }).textContent).toContain("INV-FEE-CORRECTED");
    await user.click(within(rentDialog).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const feeDialog = screen.getByRole("dialog", { name: "Correct management fee" });
    expect(within(feeDialog).getByText(/No eligible issued period/)).not.toBeNull();
    expect(within(feeDialog).queryByLabelText("Corrected management fee amount")).toBeNull();
  });

  it("offers the recovered fee without offering to change the paid manual rent", async () => {
    const user = userEvent.setup();
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{
        invoiceId: "11111111-1111-4111-8111-111111111111", invoiceNumber: "INV-CONFIRMED",
        billingPeriodStart: "2020-10-01", billingPeriodEnd: "2020-10-31", currency: "USD",
        originalDueDate: "2020-11-07", originalDueDay: 7, originalRentAmount: 600, settledAmount: 600,
        originalManagementFeeAmount: 60, managementFeeOnly: true, paymentStatus: "paid",
      }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct historical rent" }));
    const rentDialog = screen.getByRole("dialog", { name: "Correct historical rent" });
    expect(within(rentDialog).queryByLabelText("Corrected rent amount")).toBeNull();
    await user.click(within(rentDialog).getByRole("button", { name: "Close modal" }));
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const feeDialog = screen.getByRole("dialog", { name: "Correct management fee" });
    expect(within(feeDialog).getByRole("combobox", { name: "Issued rent period" }).textContent).toContain("INV-CONFIRMED");
    expect(within(feeDialog).getByLabelText<HTMLInputElement>("Corrected management fee amount").value).toBe("60.00");
  });

  it("previews a current-period missing management fee and invalidates changed amounts", async () => {
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({ status: "preview", preview: {
      invoiceId, correctedDueDay: 5, correctedDueDate: "2026-09-05", correctedRentAmount: 1450,
      originalDueDate: "2026-09-05", originalRentAmount: 1450, originalManagementFeeAmount: 0,
      correctedManagementFeeAmount: 48.33, correctionMode: "management_fee", managementFeeDelta: 48.33,
      projectedTenantCreditAmount: 0, previewHash: "a".repeat(64), blockers: [], canApply: true,
    } });
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{
        billingPeriodEnd: "2026-09-30", billingPeriodStart: "2026-09-01", currency: "USD",
        invoiceId, invoiceNumber: "INV-202609-001", originalDueDate: "2026-09-05",
        originalDueDay: 5, originalRentAmount: 1450, originalManagementFeeAmount: 0,
        paymentStatus: "paid", settledAmount: 1450,
      }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const dialog = screen.getByRole("dialog", { name: "Correct management fee" });
    expect(within(dialog).queryByLabelText("Corrected rent amount")).toBeNull();
    expect(within(dialog).queryByLabelText("Corrected due day")).toBeNull();
    fireEvent.change(screen.getByLabelText("Corrected management fee amount"), { target: { value: "48.33" } });
    await user.type(screen.getByLabelText("Reason (optional)"), "Missing management fee on issued invoice");
    expect(await screen.findByRole("button", { name: "Save fee" })).not.toBeNull();
    expect(within(screen.getByRole("region", { name: "Correction preview" })).queryByText("Due date")).toBeNull();
    expect(screen.getByText("September 2026 only")).not.toBeNull();
    const form = within(dialog).getByRole("button", { name: "Save fee" }).closest("form");
    const payload = new FormData(form!);
    expect(payload.get("correctedRentAmount")).toBe("1450.00");
    expect(payload.get("correctedDueDay")).toBe("5");
    expect(payload.get("correctedManagementFeeAmount")).toBe("48.33");
    let finishPreview!: (value: unknown) => void;
    historicalCorrectionMocks.preview.mockReturnValueOnce(new Promise(resolve => { finishPreview = resolve; }));
    fireEvent.change(screen.getByLabelText("Corrected management fee amount"), { target: { value: "50" } });
    expect(screen.queryByRole("button", { name: "Save fee" })).toBeNull();
    await waitFor(() => expect(historicalCorrectionMocks.preview).toHaveBeenCalledTimes(2));
    const oldPreview = await historicalCorrectionMocks.preview.mock.results[0].value;
    await act(async () => finishPreview(oldPreview));
    expect(screen.queryByRole("button", { name: "Save fee" })).toBeNull();
    expect(historicalCorrectionMocks.apply).not.toHaveBeenCalled();
  });

  it("shows a held fee reduction for one month and the amount returned to the owner", async () => {
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({ status: "preview", preview: {
      invoiceId, invoiceNumber: "INV-202609-001", originalDueDay: 5, correctedDueDay: 5,
      originalDueDate: "2026-09-05", correctedDueDate: "2026-09-05",
      originalRentAmount: 1900, correctedRentAmount: 1900,
      originalManagementFeeAmount: 190, correctedManagementFeeAmount: 155,
      correctionMode: "management_fee", managementFeeDelta: -35,
      heldFeeCorrection: { previousAmount: 190, correctedAmount: 155, ownerBalanceIncrease: 35, paymentDate: "2026-09-10" },
      projectedTenantCreditAmount: 0, previewHash: "a".repeat(64), blockers: [], canApply: true,
    } });
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{ billingPeriodEnd: "2026-09-30", billingPeriodStart: "2026-09-01",
        currency: "USD", invoiceId, invoiceNumber: "INV-202609-001", originalDueDate: "2026-09-05",
        originalDueDay: 5, originalRentAmount: 1900, originalManagementFeeAmount: 190,
        paymentStatus: "paid", settledAmount: 1900 }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const dialog = screen.getByRole("dialog", { name: "Correct management fee" });
    expect(within(dialog).getByText("Current fee USD 190.00")).not.toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Corrected management fee amount"), { target: { value: "155" } });
    const preview = await within(dialog).findByRole("region", { name: "Correction preview" });
    expect(within(preview).getByText("September 2026 only")).not.toBeNull();
    expect(within(preview).getByText("USD 35.00 goes back to the owner balance.")).not.toBeNull();
    expect(within(preview).getByText(/Tenant rent and receipt stay unchanged/)).not.toBeNull();
    expect(historicalCorrectionMocks.apply).not.toHaveBeenCalled();
    const save = within(preview).getByRole<HTMLButtonElement>("button", { name: "Save fee" });
    await user.type(within(dialog).getByLabelText("Reason (optional)"), "Correct owner fee for September");
    expect(save.disabled).toBe(false);
    historicalCorrectionMocks.apply.mockResolvedValue({ status: "success", message: "Saved" });
    await user.click(save);
    expect(historicalCorrectionMocks.apply).toHaveBeenCalledOnce();
    const saved = historicalCorrectionMocks.apply.mock.calls[0][1] as FormData;
    expect(saved.get("correctedManagementFeeAmount")).toBe("155");
    expect(saved.get("previewHash")).toBe("a".repeat(64));
    expect(saved.get("invoiceId")).toBe(invoiceId);
    expect(saved.get("correctedRentAmount")).toBe("1900.00");
  });

  it("shows only the additional deduction for a held fee increase", async () => {
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({ status: "preview", preview: {
      invoiceId, invoiceNumber: "INV-202609-001", originalDueDay: 5, correctedDueDay: 5,
      originalDueDate: "2026-09-05", correctedDueDate: "2026-09-05",
      originalRentAmount: 1900, correctedRentAmount: 1900,
      originalManagementFeeAmount: 48, correctedManagementFeeAmount: 50,
      correctionMode: "management_fee", managementFeeDelta: 2,
      heldFeeCorrection: { previousAmount: 48, correctedAmount: 50, ownerBalanceIncrease: -2, paymentDate: "2026-09-10" },
      projectedTenantCreditAmount: 0, previewHash: "a".repeat(64), blockers: [], canApply: true,
    } });
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{ billingPeriodEnd: "2026-09-30", billingPeriodStart: "2026-09-01",
        currency: "USD", invoiceId, invoiceNumber: "INV-202609-001", originalDueDate: "2026-09-05",
        originalDueDay: 5, originalRentAmount: 1900, originalManagementFeeAmount: 48,
        paymentStatus: "paid", settledAmount: 1900 }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const dialog = screen.getByRole("dialog", { name: "Correct management fee" });
    fireEvent.change(within(dialog).getByLabelText("Corrected management fee amount"), { target: { value: "50" } });
    const preview = await within(dialog).findByRole("region", { name: "Correction preview" });
    expect(within(preview).getByText("USD 2.00 additional deduction from the owner balance.")).not.toBeNull();
    expect(within(preview).getByText(/adjusts the deduction from.*Sep/)).not.toBeNull();
    expect(within(preview).getByText(/No separate credit is needed/)).not.toBeNull();
    expect(within(preview).getByText(/Tenant rent and receipt stay unchanged/)).not.toBeNull();
    expect(within(preview).queryByText(/USD 50.00 additional deduction/)).toBeNull();
  });

  it.each([
    ["management_fee_held_increase", /You can lower it here/],
    ["management_fee_held_insufficient_cash", /not enough owner money left/],
    ["management_fee_held_review", /already paid this fee/],
    ["management_fee_held_locked", /month is closed/],
  ])("explains held fee blocker %s without offering apply", async (code, message) => {
    const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    render(<PilotAttemptMonitor />);
    const user = userEvent.setup();
    const invoiceId = "11111111-1111-4111-8111-111111111111";
    historicalCorrectionMocks.preview.mockResolvedValue({ status: "preview", preview: {
      invoiceId, invoiceNumber: "INV-202609-001", originalDueDay: 5, correctedDueDay: 5,
      originalDueDate: "2026-09-05", correctedDueDate: "2026-09-05",
      originalRentAmount: 1900, correctedRentAmount: 1900,
      originalManagementFeeAmount: 190, correctedManagementFeeAmount: 155,
      correctionMode: "management_fee", managementFeeDelta: -35,
      projectedTenantCreditAmount: 0, previewHash: "a".repeat(64), blockers: [{ code }], canApply: false,
    } });
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canCorrectHistoricalRent: true }, {
      historicalRentCorrectionCandidates: [{ billingPeriodEnd: "2026-09-30", billingPeriodStart: "2026-09-01",
        currency: "USD", invoiceId, invoiceNumber: "INV-202609-001", originalDueDate: "2026-09-05",
        originalDueDay: 5, originalRentAmount: 1900, originalManagementFeeAmount: 190,
        paymentStatus: "paid", settledAmount: 1900 }],
    });
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct management fee" }));
    const dialog = screen.getByRole("dialog", { name: "Correct management fee" });
    fireEvent.change(within(dialog).getByLabelText("Corrected management fee amount"), { target: { value: "155" } });
    await user.type(within(dialog).getByLabelText("Reason (optional)"), "Correct owner fee for September");
    expect(await within(dialog).findByText(message)).not.toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Save fee" })).toBeNull();
    const reason = code.endsWith("_locked") ? "period_locked" : code.endsWith("_cash") ? "insufficient_funds" : "dependent_entry";
    // The report is sent from an effect, which can run just after the message shows.
    await waitFor(() => expect(send).toHaveBeenCalledWith("/api/workspace/blocked-attempt", expect.objectContaining({
      body: JSON.stringify({ operation: "management_fee", reason, stage: "preview" }),
    })));
  });

  it("offers Activate today or a scheduled date without asking for an explanation", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";

    renderDetail("overview", lease);

    expect(screen.getByRole("button", { name: "Edit draft" })).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Activate lease" }));

    const dialog = screen.getByRole("dialog", { name: "Activate lease" });
    expect(within(dialog).queryByRole("navigation", { name: "Setup progress" })).toBeNull();
    const mode = within(dialog).getByRole("combobox", { name: "Activation timing" });
    expect(mode.textContent).toContain("Activate today");
    expect(within(dialog).queryByLabelText("Activation date")).toBeNull();
    expect(within(dialog).queryByLabelText("Reason or note (optional)")).toBeNull();
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="activationDate"]')?.value,
    ).toBeTruthy();

    await user.click(mode);
    await user.click(screen.getByRole("option", { name: "Activate on date" }));
    expect(within(dialog).getByLabelText("Activation date")).not.toBeNull();
  });

  it("offers renewal or completed history for an expired draft", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";
    lease.formValues.leaseEndDate = "2020-08-31";
    renderDetail("overview", lease);
    await user.click(screen.getByRole("button", { name: "Activate lease" }));
    const dialog = screen.getByRole("dialog", { name: "Activate lease" });
    expect(within(dialog).getByLabelText("Renewal end date")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Renew and activate" })).not.toBeNull();
    await user.click(within(dialog).getByRole("combobox", { name: "Tenant situation" }));
    await user.click(screen.getByRole("option", { name: "Already moved out" }));
    expect(within(dialog).getByLabelText("Actual move-out date")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Record ended lease" })).not.toBeNull();
    expect(within(dialog).getByText(/creates no rent charges or payments/)).not.toBeNull();
    expect(within(dialog).queryByLabelText("Renewal end date")).toBeNull();
  });

  it("cancels a draft through the checked lifecycle transition", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";

    renderDetail("overview", lease);

    await user.click(screen.getByRole("button", { name: "Cancel draft" }));

    const dialog = screen.getByRole("dialog", { name: "Cancel draft" });
    expect(within(dialog).getByLabelText("Cancellation date")).not.toBeNull();
    expect(within(dialog).getByLabelText("Reason or note (optional)")).not.toBeNull();
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="transition"]')?.value,
    ).toBe("cancel");
  });

  it("retains lifecycle fields after a rejected save and protects the pending request", async () => {
    let finish!: (value: { status: string; message: string }) => void;
    lifecycleMocks.transition.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";
    renderDetail("overview", lease);
    await user.click(screen.getByRole("button", { name: "Cancel draft" }));
    const dialog = screen.getByRole("dialog", { name: "Cancel draft" });
    await user.type(within(dialog).getByLabelText("Reason or note (optional)"), "Tenant changed plans");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(lifecycleMocks.transition).toHaveBeenCalledOnce());
    expect(within(dialog).getByRole("button", { name: "Cancel" }).matches(":disabled")).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await act(async () => finish({ status: "error", message: "Review the date and try again." }));
    expect(await screen.findByText("Review the date and try again.")).not.toBeNull();
    expect((within(dialog).getByLabelText("Reason or note (optional)") as HTMLTextAreaElement).value).toBe("Tenant changed plans");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
  });

  it("shows a pending activation with a direct cancel action", () => {
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";
    lease.activationSchedule = {
      activationDate: "2026-09-01",
      failureMessage: null,
      id: "70000000-0000-0000-0000-000000000001",
      status: "pending",
    };

    renderDetail("overview", lease);

    expect(screen.getByText(/scheduled for/i).textContent).toContain("01 Sept 2026");
    expect(
      screen.getByRole("button", { name: "Cancel scheduled activation" }),
    ).not.toBeNull();
  });

  it("edits only draft terms without exposing relationship or lifecycle fields", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.statusLabel = "Draft";
    lease.statusValue = "draft";

    renderDetail("overview", lease);
    await user.click(screen.getByRole("button", { name: "Edit draft" }));

    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    expect(await within(dialog).findByRole("form", { name: "Edit draft form" }, { timeout: 5000 })).not.toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Tenant" })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Property" })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Unit" })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Status" })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Term status" })).toBeNull();
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="tenantPersonId"]')
        ?.value,
    ).toBe("person-1");
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="propertyId"]')?.value,
    ).toBe("property-1");
    expect(dialog.querySelector<HTMLInputElement>('input[name="unitId"]')?.value).toBe(
      "unit-1",
    );
  });

  it("offers month-to-month continuation without requiring an invented renewal end", async () => {
    const user = userEvent.setup(); const lease = makeLease();
    lease.terms[0].endDate = "2026-09-03";
    lease.billingRules = [billingRule({ id: "prior-rule", effectiveFrom: "2026-01-01", effectiveTo: "2026-09-03", managementFeeValue: 10 })];
    renderDetail("overview", lease);
    await user.click(screen.getByRole("button", { name: "Renew lease" }));
    const dialog = screen.getByRole("dialog", { name: "Renew lease" });
    await user.click(within(dialog).getByLabelText("Continue month to month with unchanged rent and fees"));
    expect(dialog.querySelector('input[name="endDate"]')).toBeNull();
    expect(within(dialog).getByText(/Continues from 04 Sep 2026 with no fixed end date/)).toBeTruthy();
    expect(dialog.querySelector('input[name="billingRuleId"]')?.getAttribute("value")).toBe("prior-rule");
  });
  it("starts renewal from the day after the current term", async () => {
    const user = userEvent.setup();
    renderDetail("overview");

    await user.click(screen.getByRole("button", { name: "Renew lease" }));

    const dialog = screen.getByRole("dialog", { name: "Renew lease" });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="startDate"]')?.value,
    ).toBe("2027-07-01");
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="endDate"]')?.value,
    ).toBe("2028-06-30");
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="supersedesTermId"]')
        ?.value,
    ).toBe("term-1");
  });

  it("warns about a gap before a renewal without blocking it", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.terms[0].endDate = "2026-09-03";
    renderDetail("overview", lease);
    await user.click(screen.getByRole("button", { name: "Renew lease" }));
    const dialog = screen.getByRole("dialog", { name: "Renew lease" });
    expect(within(dialog).queryByText(/there is a gap/)).toBeNull();
    fireEvent.input(dialog.querySelector('input[name="startDate"]')!, { target: { value: "2026-09-14" } });
    expect(within(dialog).getByText(/there is a gap/)).not.toBeNull();
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Renew lease" }).disabled).toBe(false);
  });

  it("lets staff set billing rules after a lease has started without them", async () => {
    const lease = makeLease();
    lease.billingRules = [];
    renderDetail("rent", lease);
    expect(screen.getByText("No billing rules yet. Rent is not created until you set them.")).not.toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Set billing rules" }));
    expect(screen.getByRole("form", { name: "Lease billing rules" })).not.toBeNull();
    expect(screen.getByText(/These rules cover the whole lease/)).not.toBeNull();
  });

  it.each(["Renew lease", "Change rent"])("preserves edited %s fields on Escape and blocks dismissal while saving", async title => {
    let finish!: (value: { status: string; message: string }) => void;
    leaseEditorMocks.term.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    renderDetail("overview");
    if (title === "Change rent") {
      await user.click(screen.getByRole("button", { name: "Manage lease" }));
      await user.click(screen.getByRole("menuitem", { name: title }));
    } else await user.click(screen.getByRole("button", { name: title }));
    const dialog = screen.getByRole("dialog", { name: title });
    const amount = within(dialog).getByLabelText("Rent amount");
    await user.clear(amount);
    await user.type(amount, "1234");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((amount as HTMLInputElement).value).toBe("1234");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(leaseEditorMocks.term).toHaveBeenCalledOnce());
    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await act(async () => finish({ status: "error", message: "Save could not be confirmed." }));
    expect((amount as HTMLInputElement).value).toBe("1234");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
  });

  it("preserves dirty billing rules when cancelling and protects a pending save", async () => {
    let finish!: (value: { status: string; message: string }) => void;
    leaseEditorMocks.billing.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    const lease = makeLease();
    lease.billingRules = [billingRule({ id: "billing-current", state: "current" })];
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Change rules" }));
    const drawer = screen.getByRole("dialog", { name: "Change billing rules" });
    const input = drawer.querySelector<HTMLInputElement>('input[name="managementFeeValue"]')!;
    await user.clear(input);
    await user.type(input, "15");
    await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.submit(drawer.querySelector("form")!);
    await waitFor(() => expect(leaseEditorMocks.billing).toHaveBeenCalledOnce());
    expect((within(drawer).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await act(async () => finish({ status: "error", message: "Save could not be confirmed." }));
    expect(input.value).toBe("15");
  });

  it("completes move-out through the checked end transition", async () => {
    const user = userEvent.setup();
    renderDetail("overview");

    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Complete move-out" }));

    const dialog = screen.getByRole("dialog", { name: "Complete move-out" });
    expect(within(dialog).getByLabelText("Move-out date")).not.toBeNull();
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="transition"]')?.value,
    ).toBe("end");
  });

  it("uses the checked lifecycle workflow instead of editing status directly", async () => {
    const user = userEvent.setup();
    renderDetail("overview");

    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Record notice" }));

    const dialog = screen.getByRole("dialog", { name: "Record notice" });
    expect(within(dialog).getByLabelText("Notice date")).not.toBeNull();
    expect(
      within(dialog).getByLabelText("Planned move-out date"),
    ).not.toBeNull();
    expect(within(dialog).getByLabelText("Reason or note (optional)")).not.toBeNull();
    expect(
      within(dialog).queryByRole("combobox", { name: "Status" }),
    ).toBeNull();
    expect(
      dialog.querySelector<HTMLInputElement>(
        'input[name="expectedOccupancyId"]',
      )?.value,
    ).toBe("occupancy-1");
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="transition"]')?.value,
    ).toBe("give_notice");
  });

  it("confirms dismissal of an edited lease notice", async () => {
    const user = userEvent.setup();
    renderDetail("overview");
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Record notice" }));
    const dialog = screen.getByRole("dialog", { name: "Record notice" });
    await user.type(within(dialog).getByLabelText("Reason or note (optional)"), "Tenant gave written notice");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    expect(within(dialog).getByLabelText<HTMLTextAreaElement>("Reason or note (optional)").value).toBe("Tenant gave written notice");
  });

  it.each([
    ["rent", "Rent & deposit", "Change rent"],
    ["occupancy", "Move-in & move-out", "Confirmed dates"],
    ["files", "Files & history", "Lease agreement.pdf"],
  ] as const)(
    "keeps %s workflows in the %s section",
    (section, heading, content) => {
      renderDetail(section);

      expect(screen.getByRole("heading", { name: heading })).not.toBeNull();
      expect(screen.getByText(content)).not.toBeNull();
    },
  );

  it("edits the requirement independently of rent and recorded activity", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    const security = lease.deposits[0]!;
    lease.deposits.unshift({ ...security, id: "key-deposit", typeValue: "key", amount: 25,
      amountCents: 2500, amountDisplay: { ...security.amountDisplay, primary: "USD 25.00" } });
    renderDetail("rent", lease);
    expect(screen.getByText("USD 1,200.00 required · USD 0.00 held")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit required deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Edit required deposit" });
    const amount = await within(drawer).findByRole("textbox", { name: /Required deposit \(USD\)/ });
    await user.clear(amount);
    await user.type(amount, "1750");
    await user.type(within(drawer).getByRole("textbox", { name: /Reason/ }), "Agreed revised lease deposit");
    await user.click(within(drawer).getByRole("button", { name: "Save required deposit" }));
    await waitFor(() => expect(depositActionMocks.requirement).toHaveBeenCalledOnce());
    const data = depositActionMocks.requirement.mock.calls[0]![1] as FormData;
    expect(data.get("amount")).toBe("1750");
    expect(data.get("expectedAmount")).toBe("1200.00");
    expect(data.get("expectedDepositId")).toBe(security.id);
    expect(data.has("monthlyRentAmount")).toBe(false);
    expect(depositActionMocks.record).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit required deposit" })).toBeNull());
    expect(routerMocks.refresh).toHaveBeenCalled();
  });

  it("offers a requirement edit when an active lease has no deposit", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.deposits = [];
    lease.formValues.depositAmount = null;
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Edit required deposit" }));
    expect((await screen.findByRole("textbox", { name: /Required deposit \(USD\)/ }) as HTMLInputElement).value).toBe("0.00");
  });

  it("keeps a failed requirement submission and its retry key", async () => {
    depositActionMocks.requirement.mockRejectedValue(new Error("Response lost"));
    const user = userEvent.setup();
    renderDetail("rent", makeLease());
    await user.click(screen.getByRole("button", { name: "Edit required deposit" }));
    const amount = await screen.findByRole("textbox", { name: /Required deposit \(USD\)/ });
    await user.clear(amount); await user.type(amount, "1750");
    await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Agreed revised lease deposit");
    await user.click(screen.getByRole("button", { name: "Save required deposit" }));
    await screen.findByText(/The save could not be confirmed/);
    expect((amount as HTMLInputElement).value).toBe("1750");
    await user.click(screen.getByRole("button", { name: "Save required deposit" }));
    await waitFor(() => expect(depositActionMocks.requirement).toHaveBeenCalledTimes(2));
    const first = depositActionMocks.requirement.mock.calls[0]![1] as FormData;
    const retry = depositActionMocks.requirement.mock.calls[1]![1] as FormData;
    expect(Object.fromEntries(retry)).toEqual(Object.fromEntries(first));
  });

  it("protects an edited deposit requirement and its pending save", async () => {
    let finish!: (result: { status: string; message: string }) => void;
    depositActionMocks.requirement.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    renderDetail("rent", makeLease());
    await user.click(screen.getByRole("button", { name: "Edit required deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Edit required deposit" });
    const amount = await within(drawer).findByRole("textbox", { name: /Required deposit \(USD\)/ });
    await user.clear(amount);
    await user.type(amount, "1750");
    await user.type(within(drawer).getByRole("textbox", { name: /Reason/ }), "Agreed revised lease deposit");
    await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(within(drawer).getByRole("button", { name: "Save required deposit" }));
    await waitFor(() => expect(depositActionMocks.requirement).toHaveBeenCalledOnce());
    expect(amount.matches(":disabled")).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await act(async () => finish({ status: "error", message: "Review the required deposit and retry." }));
    expect((amount as HTMLInputElement).value).toBe("1750");
    expect((within(drawer).getByRole("textbox", { name: /Reason/ }) as HTMLInputElement).value).toBe("Agreed revised lease deposit");
  });

  it("hides requirement editing for closed and archived leases", () => {
    const lease = makeLease();
    lease.statusValue = "ended";
    renderDetail("rent", lease);
    expect(screen.queryByRole("button", { name: "Edit required deposit" })).toBeNull();
    cleanup();
    lease.statusValue = "active"; lease.isArchived = true;
    renderDetail("rent", lease);
    expect(screen.queryByRole("button", { name: "Edit required deposit" })).toBeNull();
  });

  it("hides requirement editing without lease term permission", () => {
    renderDetail("rent", makeLease(), { ...allLeasePermissions, canChangeTerms: false });
    expect(screen.queryByRole("button", { name: "Edit required deposit" })).toBeNull();
  });

  it("keeps deposit history and changes inside one drawer", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.terms.push({ ...lease.terms[0]!, id: "term-old", status: "superseded" });
    lease.deposits[0]!.events = [
      {
        amountDisplay: lease.deposits[0]!.amountDisplay,
        eventDate: "2026-07-01",
        eventType: "received",
        id: "deposit-event-1",
        reference: "RCPT-1",
        reversible: true,
        amountCents: 50000,
        reversalOfId: null,
        cancelledNote: null,
      },
    ];

    renderDetail("rent", lease);

    expect(
      screen.getByRole("heading", { name: "Rent schedule" }),
    ).not.toBeNull();
    expect(screen.queryByText("Rent status")).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Deposit activity" }),
    ).toBeNull();
    expect(
      screen.getByText("USD 1,200.00 required · USD 0.00 held"),
    ).not.toBeNull();
    expect(screen.queryByText("Replaced")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Rent history" }));
    expect(screen.getByText("Replaced")).not.toBeNull();
    expect(screen.queryByText(/Receipt or note/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));

    const drawer = screen.getByRole("dialog", {
      name: "Manage security deposit",
    });
    expect(within(drawer).getByText(/Receipt or note/)).not.toBeNull();
    expect(
      within(drawer).getByRole("button", { name: "Save deposit activity" }),
    ).not.toBeNull();
    expect(
      within(drawer).getByRole("combobox", { name: "Deposit liability account" }),
    ).not.toBeNull();
    expect(
      drawer.querySelector<HTMLInputElement>('input[name="liabilityAccountId"]')?.value,
    ).toBe("account-liability-deposits");
    expect(
      within(drawer).getByRole("button", { name: /^Fix deposit received/ }),
    ).not.toBeNull();
    expect(
      within(drawer).getByRole("button", { name: /^Remove deposit received/ }),
    ).not.toBeNull();
    expect(screen.queryByText(/received \/ /)).toBeNull();
  });

  it.each(["Escape", "Cancel", "Close", "Outside"])("guards dirty deposit dismissal through %s", async (method) => {
    const user = userEvent.setup();
    renderDetail("rent");
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    await user.type(within(drawer).getByLabelText("Amount"), "5");
    await user.type(within(drawer).getByLabelText("Receipt or note"), "Draft receipt");
    expect(within(drawer).queryByRole("link", { name: "Deposit settlement report" })).toBeNull();
    if (method === "Escape") await user.keyboard("{Escape}");
    else if (method === "Outside") await user.click(document.querySelector('[data-slot="sheet-overlay"]')!);
    else await user.click(within(drawer).getByRole("button", { name: method === "Close" ? "Close drawer" : "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((within(drawer).getByLabelText("Amount") as HTMLInputElement).value).toBe("5");
    expect((within(drawer).getByLabelText("Receipt or note") as HTMLInputElement).value).toBe("Draft receipt");
    await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("dialog", { name: "Manage security deposit" })).toBeNull();
    expect(depositActionMocks.record).not.toHaveBeenCalled();
  });

  it("keeps a typed deposit activity while a fix is open and blocks closing during a fix save", async () => {
    let finish!: (result: { status: string; message: string }) => void;
    depositCorrectionMocks.fix.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as never);
    const user = userEvent.setup();
    const lease = makeLease();
    lease.deposits[0]!.heldBalanceCents = 50000;
    lease.deposits[0]!.events = [{
      amountDisplay: lease.deposits[0]!.amountDisplay, eventDate: "2026-07-01", eventType: "received", id: "deposit-event-1",
      reference: "RCPT-1", reversible: true, amountCents: 50000, reversalOfId: null, cancelledNote: null,
    }];
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    await user.type(within(drawer).getByLabelText("Receipt or note"), "Half typed");

    await user.click(within(drawer).getByRole("button", { name: /^Fix deposit received/ }));
    expect(within(drawer).queryByRole("button", { name: "Save deposit activity" })).toBeNull();
    await user.click(within(within(drawer).getByRole("form", { name: "Fix deposit entry" })).getByRole("button", { name: "Cancel" }));
    expect((within(drawer).getByLabelText("Receipt or note") as HTMLInputElement).value).toBe("Half typed");

    await user.click(within(drawer).getByRole("button", { name: /^Fix deposit received/ }));
    const form = within(drawer).getByRole("form", { name: "Fix deposit entry" });
    await user.clear(within(form).getByLabelText("Amount"));
    await user.type(within(form).getByLabelText("Amount"), "450");
    await user.click(within(form).getByRole("button", { name: "Save fix" }));
    await waitFor(() => expect(depositCorrectionMocks.fix).toHaveBeenCalledOnce());
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await act(async () => finish({ status: "success", message: "Deposit entry fixed." }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage security deposit" })).toBeNull());
  });

  it("prevents pending deposit dismissal and opens a clean drawer after successful save", async () => {
    let finish!: (result: { status: string; message: string }) => void;
    depositActionMocks.record.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup();
    renderDetail("rent");
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    await user.type(within(drawer).getByLabelText("Amount"), "5");
    await user.click(within(drawer).getByRole("button", { name: "Save deposit activity" }));
    await waitFor(() => expect(depositActionMocks.record).toHaveBeenCalledOnce());
    expect(within(drawer).queryByRole("link", { name: "Deposit settlement report" })).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).not.toBeNull();
    await act(async () => finish({ status: "success", message: "Deposit saved." }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Manage security deposit" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Manage security deposit" })).toBeNull();
  });

  it("keeps the deposit retry key stable while editing the submission", async () => {
    const user = userEvent.setup();
    renderDetail("rent");
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    const key = drawer.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')?.value;
    expect(key).toMatch(/^deposit:.+:.+$/);
    await user.type(within(drawer).getByLabelText("Receipt or note"), "Receipt 1001");
    expect(drawer.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')?.value).toBe(key);
  });

  it("offers only a refund when settling an archived ended Lease", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    Object.assign(lease, { isArchived: true, statusValue: "ended", statusLabel: "Ended" });
    Object.assign(lease.deposits[0]!, { heldBalance: 400, heldBalanceCents: 40000 });
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Settle deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    expect(within(drawer).getByRole("button", { name: "Save deposit activity" })).not.toBeNull();
    expect(within(drawer).queryByRole("button", { name: /^Fix / })).toBeNull();
    await user.click(within(drawer).getByRole("combobox", { name: "Deposit activity" }));
    expect(screen.getByRole("option", { name: "Deposit refunded" })).not.toBeNull();
    expect(screen.queryByRole("option", { name: "Deposit received" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Deposit retained" })).toBeNull();
  });

  it("preserves the deposit payload and key after a lost-response error", async () => {
    const user = userEvent.setup();
    const submissions: Record<string, FormDataEntryValue>[] = [];
    depositActionMocks.record.mockImplementation(async (_state, form: FormData) => {
      submissions.push(Object.fromEntries(form.entries()));
      return { status: "error", message: "Deposit response unavailable. Retry the same entry." };
    });
    const lease = makeLease();
    Object.assign(lease.deposits[0]!, { heldBalance: 400, heldBalanceCents: 40000 });
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    await user.click(within(drawer).getByRole("combobox", { name: "Deposit activity" }));
    await user.click(screen.getByRole("option", { name: "Deposit refunded" }));
    await user.click(within(drawer).getByRole("combobox", { name: "Deposit liability account" }));
    await user.click(screen.getByRole("option", { name: "Other current liability" }));
    await user.type(within(drawer).getByLabelText("Amount"), "50.25");
    await user.type(within(drawer).getByLabelText("Receipt or note"), "Refund 1001");
    fireEvent.input(drawer.querySelector('input[name="eventDate"]')!, { target: { value: "2026-09-29" } });
    const save = within(drawer).getByRole("button", { name: "Save deposit activity" });
    await user.click(save);
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(await within(drawer).findByText("Deposit response unavailable. Retry the same entry.")).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((within(drawer).getByLabelText("Amount") as HTMLInputElement).value).toBe("50.25");
    expect((within(drawer).getByLabelText("Receipt or note") as HTMLInputElement).value).toBe("Refund 1001");
    await user.click(save);
    await waitFor(() => expect(submissions).toHaveLength(2));
    expect(submissions[1]).toEqual(submissions[0]);
    expect(submissions[0]).toMatchObject({ amount: "50.25", reference: "Refund 1001", eventDate: "2026-09-29", eventType: "refunded" });
    expect(submissions[0]?.idempotencyKey).toMatch(/^deposit:.+:.+$/);
  });

  it("allows correction of a refund on an archived ended Lease", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    Object.assign(lease, { isArchived: true, statusValue: "ended", statusLabel: "Ended" });
    lease.deposits[0]!.events = [
      { id: "received-event", eventType: "received", eventDate: "2026-09-28", amountDisplay: lease.deposits[0]!.amountDisplay, reference: "Receipt", reversible: true, amountCents: 50000, reversalOfId: null, cancelledNote: null },
      { id: "refunded-event", eventType: "refunded", eventDate: "2026-09-29", amountDisplay: lease.deposits[0]!.amountDisplay, reference: "Mistaken refund", reversible: true, amountCents: 50000, reversalOfId: null, cancelledNote: null },
    ];
    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "View deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    expect(within(drawer).getAllByRole("button", { name: /^Fix / })).toHaveLength(1);
    expect(within(drawer).getByRole("button", { name: /^Fix deposit refunded/ })).not.toBeNull();
  });

  it("keeps archived deposit settlement unavailable to a view-only role", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    Object.assign(lease, { isArchived: true, statusValue: "ended", statusLabel: "Ended" });
    Object.assign(lease.deposits[0]!, { heldBalance: 400, heldBalanceCents: 40000 });
    renderDetail("rent", lease, { ...allLeasePermissions, canChangeTerms: false });
    await user.click(screen.getByRole("button", { name: "View deposit" }));
    const drawer = screen.getByRole("dialog", { name: "Manage security deposit" });
    expect(within(drawer).queryByRole("button", { name: "Save deposit activity" })).toBeNull();
  });

  it("hides only the receipt choice once the deposit obligation is fully received", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.deposits[0]!.events = [
      {
        amountDisplay: lease.deposits[0]!.amountDisplay,
        eventDate: "2026-07-01",
        eventType: "received",
        id: "deposit-event-1",
        reference: "Created with lease",
        reversible: true,
        amountCents: 50000,
        reversalOfId: null,
        cancelledNote: null,
      },
    ];
    lease.deposits[0]!.heldBalance = 1200;
    lease.deposits[0]!.heldBalanceCents = 120000;
    lease.deposits[0]!.receivedAmount = 1200;

    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", {
      name: "Manage security deposit",
    });
    expect(within(drawer).getByRole("button", { name: /^Fix deposit received/ })).not.toBeNull();
    await user.click(
      within(drawer).getByRole("combobox", { name: "Deposit activity" }),
    );

    expect(screen.queryByRole("option", { name: "Deposit received" })).toBeNull();
    expect(screen.getByRole("option", { name: "Deposit retained" })).not.toBeNull();
    expect(screen.getByRole("option", { name: "Deposit refunded" })).not.toBeNull();
  });

  it("retains the receipt choice for a partially received deposit", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.deposits[0]!.heldBalance = 400;
    lease.deposits[0]!.heldBalanceCents = 40000;
    lease.deposits[0]!.receivedAmount = 400;

    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", {
      name: "Manage security deposit",
    });
    await user.click(
      within(drawer).getByRole("combobox", { name: "Deposit activity" }),
    );

    expect(screen.getByRole("option", { name: "Deposit received" })).not.toBeNull();
  });

  it("offers receipt again when a refund lowers the currently held balance", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.deposits[0]!.events = [
      {
        amountDisplay: lease.deposits[0]!.amountDisplay,
        eventDate: "2026-07-01",
        eventType: "received",
        id: "deposit-event-received",
        reference: "Full receipt",
        reversible: true,
        amountCents: 50000,
        reversalOfId: null,
        cancelledNote: null,
      },
      {
        amountDisplay: { primary: "USD 200.00" },
        eventDate: "2026-07-02",
        eventType: "refunded",
        id: "deposit-event-refunded",
        reference: "Partial refund",
        reversible: true,
        amountCents: 50000,
        reversalOfId: null,
        cancelledNote: null,
      },
    ];
    lease.deposits[0]!.heldBalance = 1000;
    lease.deposits[0]!.heldBalanceCents = 100000;
    lease.deposits[0]!.receivedAmount = 1200;

    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Manage deposit" }));
    const drawer = screen.getByRole("dialog", {
      name: "Manage security deposit",
    });
    await user.click(
      within(drawer).getByRole("combobox", { name: "Deposit activity" }),
    );

    expect(screen.getByRole("option", { name: "Deposit received" })).not.toBeNull();
  });

  it("does not expose an empty activity form for a zero deposit obligation", () => {
    const lease = makeLease();
    lease.deposits[0]!.amount = 0;
    lease.deposits[0]!.amountCents = 0;
    lease.deposits[0]!.heldBalance = 0;
    lease.deposits[0]!.heldBalanceCents = 0;
    lease.deposits[0]!.receivedAmount = 0;

    renderDetail("rent", lease);

    expect(screen.queryByRole("button", { name: "Record deposit activity" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage held deposit" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Deposit activity" })).toBeNull();
  });

  it("shows current, scheduled, and historical billing rules directly below the rent schedule", () => {
    const lease = makeLease();
    Object.assign(lease, {
      billingRules: [
        billingRule({
          effectiveFrom: "2026-07-01",
          effectiveTo: "2026-08-31",
          id: "billing-history",
          state: "historical",
        }),
        billingRule({
          effectiveFrom: "2026-09-01",
          effectiveTo: "2027-05-31",
          id: "billing-current",
          state: "current",
        }),
        billingRule({
          effectiveFrom: "2027-06-01",
          effectiveTo: "2027-06-30",
          id: "billing-future",
          state: "scheduled",
        }),
      ],
    });

    renderDetail("rent", lease);

    const rentSchedule = screen.getByRole("heading", { name: "Rent schedule" });
    const billingRules = screen.getByRole("heading", { name: "Billing rules" });
    expect(
      rentSchedule.compareDocumentPosition(billingRules) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Current billing rule")).not.toBeNull();
    expect(screen.getByText("Scheduled from 01 Jun 2027")).not.toBeNull();
    expect(screen.getByText("Billing rule history")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Change rules" })).not.toBeNull();
  });
  it("carries a saved renewal's prior billing forward through its checked form", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    const oldTerm = { ...lease.terms[0], id: "old-term", status: "expired" as const, startDate: "2025-10-14", endDate: "2026-10-13" };
    lease.terms = [{ ...lease.terms[0], startDate: "2026-10-14", endDate: "2027-08-14" }, oldTerm];
    lease.billingRules = [billingRule({ id: "old-billing", state: "historical", effectiveFrom: "2025-10-14", effectiveTo: "2026-10-14", managementFeeValue: 10 })];
    renderDetail("rent", lease);
    const form = screen.getByRole("form", { name: "Carry forward renewal billing" });
    expect(within(form).getByText(/15 Oct 2026.*14 Aug 2027/)).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Carry forward renewal billing" }));
    await waitFor(() => expect(leaseEditorMocks.carryBilling).toHaveBeenCalledTimes(1));
    const data = leaseEditorMocks.carryBilling.mock.calls[0][1] as FormData;
    expect(data.get("termId")).toBe("term-1");
    expect(data.get("billingRuleId")).toBe("old-billing");
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalled());
  });
  it("does not offer billing carry-forward when a later billing rule exists", () => {
    const lease = makeLease();
    lease.terms[0] = { ...lease.terms[0], startDate: "2026-10-14", endDate: "2027-08-14" };
    lease.billingRules = [
      billingRule({ id: "old-billing", state: "historical", effectiveFrom: "2025-10-14", effectiveTo: "2026-10-14" }),
      billingRule({ id: "new-billing", state: "scheduled", effectiveFrom: "2026-11-01", effectiveTo: "2027-08-14" }),
    ];
    renderDetail("rent", lease);
    expect(screen.queryByRole("form", { name: "Carry forward renewal billing" })).toBeNull();
  });

  it("keeps date-only billing rule dates on their calendar day west of UTC", () => {
    const lease = makeLease();
    Object.assign(lease, {
      billingRules: [
        billingRule({
          effectiveFrom: "2026-08-01",
          effectiveTo: "2026-08-31",
          id: "billing-current",
          state: "current",
        }),
      ],
    });

    renderDetail("rent", lease);

    expect(
      new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        timeZone: "America/Los_Angeles",
        year: "numeric",
      }).format(new Date("2026-08-01")),
    ).toBe("31 Jul 2026");
    expect(screen.getByText("01 Aug 2026 - 31 Aug 2026")).not.toBeNull();
    expect(screen.queryByText(/31 Jul 2026/)).toBeNull();
  });

  it("shows no management fee when fee charging is disabled", () => {
    const lease = makeLease();
    Object.assign(lease, {
      billingRules: [
        billingRule({
          chargeManagementFeeWhenActive: false,
          id: "billing-current",
          managementFeeMode: "flat",
          managementFeeValue: 125,
          state: "current",
        }),
      ],
    });

    renderDetail("rent", lease);

    expect(screen.getByText("No management fee charged")).not.toBeNull();
    expect(screen.queryByText("125 flat fee")).toBeNull();
  });

  it("reuses the billing editor for an active effective-dated change", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    Object.assign(lease, {
      billingRules: [billingRule({ id: "billing-current", state: "current" })],
    });

    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Change rules" }));

    const drawer = screen.getByRole("dialog", { name: "Change billing rules" });
    expect(within(drawer).getByRole("combobox", { name: "Bill to" })).not.toBeNull();
    expect(
      within(drawer).getByRole("combobox", { name: "Who collects rent?" }),
    ).not.toBeNull();
    expect(drawer.querySelector('[data-slot="sheet-description"]')).toBeNull();
    expect(
      drawer.querySelector<HTMLInputElement>(
        'input[name="expectedCurrentBillingRuleId"]',
      )?.value,
    ).toBe("billing-current");
  });

  it("previews billing against the outer authoritative lease terms", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    const baseTerm = lease.terms[0]!;
    Object.assign(lease, {
      billingRules: [billingRule({ id: "billing-current", state: "current" })],
      formValues: {
        ...lease.formValues,
        leaseEndDate: "2026-08-20",
        leaseStartDate: "2026-08-10",
        monthlyRentAmount: 3100,
      },
      terms: [
        {
          ...baseTerm,
          endDate: "2026-08-09",
          id: "term-1",
          rentAmount: 1000,
          startDate: "2026-01-15",
          status: "expired",
        },
        {
          ...baseTerm,
          endDate: "2026-08-20",
          id: "term-2",
          rentAmount: 3100,
          startDate: "2026-08-10",
          status: "active",
        },
      ],
    });

    renderDetail("rent", lease);
    await user.click(screen.getByRole("button", { name: "Change rules" }));

    const drawer = screen.getByRole("dialog", { name: "Change billing rules" });
    const preview = within(drawer).getByRole("region", { name: "Rent preview" });
    expect(within(preview).getByText(/^First month rent/)).not.toBeNull();
    expect(within(preview).getByText("USD 548.39")).not.toBeNull();
    expect(within(preview).getByText(/^Final month rent/)).not.toBeNull();
    expect(within(preview).getByText("USD 645.16")).not.toBeNull();
    expect(within(preview).queryByText("Lease month")).toBeNull();
  });

  it("edits the scheduled successor while retaining the current rule token", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    Object.assign(lease, {
      billingRules: [
        billingRule({
          billingRecipientKind: "individual",
          billingRecipientLabel: "Alice Tenant",
          billingRecipientPersonId: "person-1",
          chargeManagementFeeWhenActive: true,
          chargeThroughLeaseEnd: false,
          collectionRoute: "through_ips",
          effectiveFrom: "2026-07-01",
          effectiveTo: "2026-08-31",
          finalPeriodProratedAmount: 15,
          firstPeriodProratedAmount: 25,
          fullManagementFeeDuringProration: false,
          id: "billing-current",
          managementFeeMode: "percentage",
          managementFeeValue: 8,
          rentCalculationTimezone: "America/Los_Angeles",
          state: "current",
        }),
        billingRule({
          billingRecipientKind: "company",
          billingRecipientLabel: "Scheduled Billing Company",
          billingRecipientPersonId: "company-scheduled",
          chargeManagementFeeWhenActive: false,
          chargeThroughLeaseEnd: true,
          collectionRoute: "direct_to_owner",
          effectiveFrom: "2026-09-01",
          effectiveTo: "2027-06-30",
          finalPeriodProratedAmount: 67.89,
          firstPeriodProratedAmount: 123.45,
          fullManagementFeeDuringProration: true,
          id: "billing-scheduled",
          managementFeeMode: "flat",
          managementFeeValue: 275,
          rentCalculationTimezone: "Pacific/Honolulu",
          state: "scheduled",
        }),
      ],
    });

    renderDetail("rent", lease, allLeasePermissions, {
      billingFormConfig: {
        companyOptions: [
          { id: "company-scheduled", label: "Scheduled Billing Company" },
        ],
        operationalTimezone: "Asia/Bangkok",
        organizationName: "Pilot",
      },
    });
    await user.click(screen.getByRole("button", { name: "Change rules" }));

    const drawer = screen.getByRole("dialog", { name: "Change billing rules" });
    const form = drawer.querySelector("form");
    expect(form).not.toBeNull();
    expect(
      within(drawer).getByText(
        /Editing scheduled billing rules: 2026-09-01–2027-06-30/,
      ),
    ).not.toBeNull();
    expect(
      within(drawer).getByText(/Current billing rules: 2026-07-01–2026-08-31/),
    ).not.toBeNull();
    expect(
      within(drawer).getByText(/To change an issued fee, use Manage lease → Correct management fee/),
    ).not.toBeNull();
    const values = new FormData(form as HTMLFormElement);

    expect(values.get("expectedCurrentBillingRuleId")).toBe("billing-current");
    expect(values.get("billingRecipientKind")).toBe("company");
    expect(values.get("billingRecipientPersonId")).toBe("company-scheduled");
    expect(values.get("collectionRoute")).toBe("direct_to_owner");
    expect(values.get("managementFeeMode")).toBe("flat");
    expect(values.get("managementFeeValue")).toBe("275");
    expect(values.get("chargeManagementFeeWhenActive")).toBe("no");
    expect(values.get("fullManagementFeeDuringProration")).toBe("yes");
    expect(values.get("rentCalculationTimezone")).toBe("Pacific/Honolulu");
    expect(values.get("firstPeriodProratedAmount")).toBe("123.45");
    expect(values.get("finalPeriodProratedAmount")).toBe("67.89");
    expect(values.get("shortMonthDueDayRule")).toBe("last_calendar_day");
    expect(values.get("leaseStartProrationRule")).toBe("actual_days");
    expect(values.get("leaseEndProrationRule")).toBe("actual_days");
    expect(values.get("midPeriodRentChangeRule")).toBe("next_full_month");
    expect(values.get("chargeThroughLeaseEnd")).toBe("yes");
  });

  it("uses move-in and move-out language without exposing evidence state", () => {
    renderDetail("occupancy");

    expect(screen.getByText("Planned dates")).not.toBeNull();
    expect(screen.getByText("Confirmed dates")).not.toBeNull();
    expect(screen.getByText("Confirmation")).not.toBeNull();
    expect(screen.queryByText("Evidence")).toBeNull();
    expect(screen.queryByText("Accepted")).toBeNull();
  });

  it("keeps the current occupancy visible and historical occupancy collapsed", async () => {
    const user = userEvent.setup();
    const lease = makeLease();
    lease.occupancies.push({
      ...lease.occupancies[0]!,
      actualLabel: "01 Jan 2026 - 30 Jun 2026",
      evidenceState: "superseded",
      id: "occupancy-old",
      residentLabel: "Previous Tenant",
    });

    renderDetail("occupancy", lease);

    expect(screen.queryByText("Previous Tenant")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Move-in confirmation" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Occupancy history" }));
    expect(screen.getByText("Previous Tenant")).not.toBeNull();
  });

  it("uploads a file without leaving the lease record", async () => {
    const user = userEvent.setup();
    renderDetail("files");

    await user.click(screen.getByRole("button", { name: "Attach file" }));

    const dialog = screen.getByRole("dialog", { name: "Upload lease file" });
    const form = await within(dialog).findByRole("form", {
      name: "Upload document form",
    });
    expect(
      form.querySelector<HTMLInputElement>('input[name="leaseId"]')?.value,
    ).toBe("lease-1");
    expect(
      form.querySelector<HTMLInputElement>('input[name="propertyId"]')?.value,
    ).toBe("property-1");
    expect(
      form.querySelector<HTMLInputElement>('input[name="unitId"]')?.value,
    ).toBe("unit-1");
  });

  it("loads fee payment dates only when their dialog opens and returns to the lease on close", async () => {
    const user = userEvent.setup();
    renderDetail("rent", makeLease(), {
      ...allLeasePermissions,
      canCorrectHistoricalRent: true,
    });

    expect(feeDateMocks.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Manage lease" }));
    await user.click(screen.getByRole("menuitem", { name: "Correct fee payment date" }));

    const dialog = await screen.findByRole("dialog", { name: "Correct fee payment date" });
    expect(await within(dialog).findByText("No fee payments can be corrected for this lease.")).toBeTruthy();
    expect(feeDateMocks.list).toHaveBeenCalledExactlyOnceWith("lease-1", expect.any(FormData));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(routerMocks.replace).not.toHaveBeenCalled();
    expect(feeDateMocks.correct).not.toHaveBeenCalled();
  });

  it("does not let term-change authority activate, close, or archive a lease", () => {
    renderDetail("overview", makeLease(), {
      canActivate: false,
      canArchive: false,
      canChangeTerms: true,
      canClose: false,
      canPrepare: false,
    });

    expect(screen.getByRole("button", { name: "Renew lease" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Activate lease" })).toBeNull();
    expect(screen.queryByText("Terminate lease")).toBeNull();
  });

  it("does not expose any lease mutation to a view-only role", () => {
    renderDetail("overview", makeLease(), {
      canActivate: false,
      canArchive: false,
      canChangeTerms: false,
      canClose: false,
      canPrepare: false,
    });

    expect(screen.queryByRole("button", { name: "Renew lease" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage lease" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });
});

const allLeasePermissions: LeaseActionPermissions = {
  canActivate: true,
  canArchive: true,
  canChangeTerms: true,
  canClose: true,
  canPrepare: true,
  canCorrectDeposits: true,
};

function renderDetail(
  activeSection: LeaseRecordSection,
  lease = makeLease(),
  permissions = allLeasePermissions,
  focus: {
    canViewFinance?: boolean;
    returnTo?: string;
    canViewPropertyRecords?: boolean;
    billingFormConfig?: LeaseBillingFormConfig;
    historicalRentCorrectionCandidates?: HistoricalRentCorrectionCandidate[];
    paymentResolution?: LeasePaymentResolutionData;
    routeNotice?: {
      href?: string;
      linkLabel?: string;
      message: string;
    };
  } = {},
) {
  return render(detailElement(activeSection, lease, permissions, focus));
}

function detailElement(
  activeSection: LeaseRecordSection,
  lease = makeLease(),
  permissions = allLeasePermissions,
  focus: {
    canViewFinance?: boolean;
    returnTo?: string;
    canViewPropertyRecords?: boolean;
    billingFormConfig?: LeaseBillingFormConfig;
    historicalRentCorrectionCandidates?: HistoricalRentCorrectionCandidate[];
    paymentResolution?: LeasePaymentResolutionData;
    routeNotice?: {
      href?: string;
      linkLabel?: string;
      message: string;
    };
  } = {},
) {
  return (
    <LeaseDetailScreen
      activeSection={activeSection}
      returnTo={focus.returnTo}
      billingFormConfig={focus.billingFormConfig}
      canRecordPayments
      canViewFinance={focus.canViewFinance ?? true}
      canViewPropertyRecords={focus.canViewPropertyRecords}
      historicalRentCorrectionCandidates={focus.historicalRentCorrectionCandidates}
      lease={lease}
      leaseDepositAccounts={[
        {
          accountClass: "liability",
          accountSubtype: "current_liability",
          defaultRoleCodes: [],
          displayName: "Other current liability",
          id: "account-liability-other",
          propertyId: null,
          systemRoleCode: null,
        },
        {
          accountClass: "liability",
          accountSubtype: "current_liability",
          defaultRoleCodes: ["security_deposits"],
          displayName: "Security deposits",
          id: "account-liability-deposits",
          propertyId: null,
          systemRoleCode: "security_deposits",
        },
      ]}
      paymentResolution={focus.paymentResolution}
      permissions={permissions}
      propertyOptions={[{ id: "property-1", label: "RIVER - Riverside House" }]}
      tenantOptions={[
        {
          archived: false,
          description: "Tenant",
          id: "person-1",
          label: "Alice Tenant",
          roles: ["tenant"],
        },
      ]}
      unitOptions={[
        { id: "unit-1", label: "Unit 2A", propertyId: "property-1" },
      ]}
      routeNotice={focus.routeNotice}
    />
  );
}

function resolutionFixture(): LeasePaymentResolutionData {
  return {
    invoice: {
      balanceDue: 258,
      billingPeriodStart: "2026-08-01",
      collectedByOwner: 0,
      collectionRoute: "through_ips",
      dueDate: "2026-08-05",
      generationSource: "scheduled",
      id: "invoice-1",
      invoiceNumber: "INV-202608-001",
      isProrated: false,
      issueDate: "2026-08-01",
      leaseId: "lease-1",
      lines: [
        {
          amount: 258,
          balanceDue: 258,
          id: "line-1",
          label: "August rent",
          lineType: "rent",
        },
      ],
      occupantLabels: ["Alice Tenant"],
      paidThroughIps: 0,
      paymentStatus: "unpaid",
      pdf: {
        artifactId: null,
        href: null,
        publicationStatus: "not_published",
        publishedAt: null,
      },
      publicationSnapshot: null,
      propertyId: "property-1",
      propertyLabel: "RIVER - Riverside House",
      recipientLabel: "Alice Tenant",
      settlements: [],
      totalAmount: 258,
      unitId: "unit-1",
      unitLabel: "Unit 2A",
    },
    nextInvoiceDueDate: "2026-09-05",
    ownerLabel: "Sokha Vannak",
    payFromAccounts: [
      {
        accountClass: "asset",
        accountSubtype: "bank",
        displayName: "Operating",
        id: "account-bank",
        propertyId: null,
      },
    ],
  };
}

function makeLease() {
  const lease = buildLeaseSummary({
    deposits: [
      {
        amount: 1200,
        archived_at: null,
        currency: "USD",
        deposit_type: "security",
        events: [],
        id: "deposit-1",
        lease_id: "lease-1",
        status: "active",
      },
    ],
    lease: {
      archived_at: null,
      deposit_amount: 1200,
      deposit_currency: "USD",
      id: "lease-1",
      lease_end_date: "2027-06-30",
      lease_start_date: "2026-07-01",
      monthly_rent_amount: 850,
      monthly_rent_currency: "USD",
      primary_tenant_person_id: "person-1",
      property_id: "property-1",
      status: "active",
      tenant_name: "Alice Tenant",
      unit_id: "unit-1",
    },
    property: { code: "RIVER", id: "property-1", name: "Riverside House" },
    terms: [
      {
        archived_at: null,
        end_date: "2027-06-30",
        id: "term-1",
        lease_id: "lease-1",
        payment_frequency: "monthly",
        rent_amount: 850,
        rent_currency: "USD",
        rent_due_day: 10,
        start_date: "2026-07-01",
        status: "active",
        term_sequence: 1,
      },
    ],
    unit: {
      floor: "2",
      id: "unit-1",
      property_id: "property-1",
      status: "occupied",
      unit_number: "2A",
    },
  });

  lease.occupancies = [
    {
      actualLabel: "01 Jul 2026 - Current",
      datesLabel: "01 Jul 2026 - Current",
      evidenceLabel: "Accepted",
      evidenceState: "accepted",
      id: "occupancy-1",
      residentLabel: "Alice Tenant",
      scheduledLabel: "01 Jul 2026 - 30 Jun 2027",
      statusLabel: "Occupied",
      unitHref: "/units/unit-1",
      unitLabel: "Unit 2A",
    },
  ];
  lease.documents = [
    {
      category: "Lease",
      fileName: "Lease agreement.pdf",
      id: "document-1",
      linkedRecordLabel: "Lease files",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      uploadedAt: "2026-07-01T00:00:00.000Z",
      url: "https://example.com/lease.pdf",
    },
  ];

  return lease;
}

function billingRule(
  overrides: Partial<LeaseBillingRule> = {},
): LeaseBillingRule {
  return {
    billingRecipientKind: "individual",
    billingRecipientLabel: "Alice Tenant",
    billingRecipientPersonId: "person-1",
    chargeManagementFeeWhenActive: true,
    chargeThroughLeaseEnd: true,
    collectionRoute: "through_ips",
    effectiveFrom: "2026-07-01",
    effectiveTo: "2027-06-30",
    finalPeriodProratedAmount: null,
    firstPeriodProratedAmount: null,
    fullManagementFeeDuringProration: false,
    id: "billing-current",
    leaseEndProrationRule: "actual_days",
    leaseStartProrationRule: "actual_days",
    managementFeeMode: "percentage",
    managementFeeValue: 8,
    midPeriodRentChangeRule: "next_full_month",
    rentCalculationTimezone: "Asia/Bangkok",
    shortMonthDueDayRule: "last_calendar_day",
    state: "current",
    ...overrides,
  };
}
