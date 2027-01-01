// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes } from "react";

vi.mock("../expense-history", () => ({ getExpenseHistory: vi.fn().mockResolvedValue([]) }));

const navigation = vi.hoisted(() => ({
  pathname: "/finance",
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));

const financeActionMocks = vi.hoisted(() => ({
  publishTenantInvoicePdfAction: vi.fn(),
  recordTenantInvoicePaymentAction: vi.fn(),
  retryTenantReceiptPdfAction: vi.fn(),
  submitExpenseAction: vi.fn(),
  recordWithdrawalAction: vi.fn(),
  reverseExpenseAction: vi.fn(),
  cancelExpenseAction: vi.fn(),
  reviewExpenseAction: vi.fn(),
  saveLeaseBillingAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => navigation.searchParams,
}));

const earlierPaymentMocks = vi.hoisted(() => ({
  answerEarlierOwnerPaymentAction: vi.fn(async () => ({})),
  loadUnpaidOwnerMonthsAction: vi.fn(async (): Promise<unknown> => ({ months: [] })),
}));
vi.mock("@/features/owner-balances/earlier-payment-actions", () => earlierPaymentMocks);

vi.mock("../actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../actions")>();
  return {
    ...actual,
    publishTenantInvoicePdfAction: financeActionMocks.publishTenantInvoicePdfAction,
    recordTenantInvoicePaymentAction:
      financeActionMocks.recordTenantInvoicePaymentAction,
    retryTenantReceiptPdfAction: financeActionMocks.retryTenantReceiptPdfAction,
    submitExpenseAction: financeActionMocks.submitExpenseAction,
    recordWithdrawalAction: financeActionMocks.recordWithdrawalAction,
    reverseExpenseAction: financeActionMocks.reverseExpenseAction,
    cancelExpenseAction: financeActionMocks.cancelExpenseAction,
    reviewExpenseAction: financeActionMocks.reviewExpenseAction,
    saveLeaseBillingAction: financeActionMocks.saveLeaseBillingAction,
  };
});

vi.mock("next/link", () => ({
  default: ({ children, onNavigate, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a {...props} data-next-link="true" onClick={event => {
      props.onClick?.(event);
      if (!event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) onNavigate?.(event);
    }}>
      {children}
    </a>
  ),
}));

import { getExpenseHistory } from "../expense-history";
import { FinanceOperationsScreen } from "./finance-operations-screen";
import { BillingSetupForm } from "./finance-billing-setup-form";
import type { FinanceOperationsData } from "../finance-operations.types";
import { getBusinessDateValue } from "@/lib/dates/business-date";
import { buildLeaseRentChargesHref } from "@/features/leases/lease-detail-route";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  Object.defineProperties(HTMLElement.prototype, {
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: () => undefined },
    scrollIntoView: { configurable: true, value: () => undefined },
    setPointerCapture: { configurable: true, value: () => undefined },
  });
  if (!globalThis.crypto?.randomUUID) {
    vi.stubGlobal("crypto", {
      randomUUID: () => "11111111-1111-4111-8111-111111111111",
    });
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  navigation.pathname = "/finance";
  navigation.replace.mockReset();
  navigation.searchParams = new URLSearchParams();
  financeActionMocks.publishTenantInvoicePdfAction.mockReset();
  financeActionMocks.recordTenantInvoicePaymentAction.mockReset();
  financeActionMocks.retryTenantReceiptPdfAction.mockReset();
  financeActionMocks.submitExpenseAction.mockReset();
  financeActionMocks.recordWithdrawalAction.mockReset();
  financeActionMocks.reverseExpenseAction.mockReset();
  financeActionMocks.cancelExpenseAction.mockReset();
  financeActionMocks.reviewExpenseAction.mockReset();
  financeActionMocks.saveLeaseBillingAction.mockReset();
});

class ResizeObserverStub {
  disconnect() {}
  observe() {}
  unobserve() {}
}

describe("FinanceOperationsScreen", () => {
  it.each([
    { generation: 4, status: "open" as const, financial_start_date: "2026-10-01" },
    { generation: 3, status: "frozen" as const, financial_start_date: "2026-10-01" },
    { generation: 3, status: "open" as const, financial_start_date: "2026-10-02" },
  ])("keeps the extracted billing intent pinned and blocks a changed financial context: %o", latest => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const initial = { generation: 3, status: "open" as const, financial_start_date: "2026-10-01" };
    const input = data();
    const view = (context: typeof latest) => <FinancialWriteProvider organizationId="org" context={{ ...context, enforced: true }}>
      <BillingSetupForm lease={{ ...input.leases[0], expectedCurrentBillingRuleId: "billing-original" }}
        onSuccess={vi.fn()} operationalTimezone="UTC" organizationName="IPS" peopleOptions={input.peopleOptions} />
    </FinancialWriteProvider>;
    const rendered = render(view(initial));
    const form = screen.getByRole("button", { name: "Save billing rules" }).closest("form")!;
    expect(new FormData(form).get("__financialGeneration")).toBe("3");
    expect(new FormData(form).get("expectedCurrentBillingRuleId")).toBe("billing-original");
    rendered.rerender(view(latest));
    expect(new FormData(form).get("__financialGeneration")).toBe("3");
    expect(fireEvent.submit(form)).toBe(false);
    expect(financeActionMocks.saveLeaseBillingAction).not.toHaveBeenCalled();
  });

  it("hides stale operations balances while retaining scoped property navigation", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-08-01", enforced: true }}>
      <FinanceOperationsScreen {...data()} {...financeCapabilities()} financialGeneration={2} organizationName="IPS" view="rent"
        scope={{ id: "property-1", kind: "property", label: "Home", propertyId: "property-1", propertyLabel: "Home" }} />
    </FinancialWriteProvider>);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Property finance" })).toBeTruthy();
    expect(screen.getByText(/Reload the page to verify/)).toBeTruthy();
  });

  it("retains the lease return across rent, expenses, owner account and a fresh scoped view", () => {
    const href = buildLeaseRentChargesHref({ leaseId: "lease-1", propertyId: "property-1", unitId: "unit-1", returnTo: "/units/unit-1?section=lease" });
    const leaseReturn = new URL(href, "https://nestory.invalid").searchParams.get("returnTo")!;
    const scope = { id: "unit-1", kind: "unit" as const, label: "Unit 01", propertyId: "property-1", propertyLabel: "Home" };
    navigation.pathname = "/units/unit-1/finance";
    navigation.searchParams = new URLSearchParams(new URL(href, "https://nestory.invalid").search);
    const element = (view: "rent" | "expenses") => <FinanceOperationsScreen {...data()} {...financeCapabilities()} organizationName="IPS" scope={scope} expenseMonth="2026-09" view={view} />;
    const journey = render(element("rent"));
    let nav = within(screen.getByRole("navigation", { name: "Unit finance" }));
    expect(nav.queryByRole("link", { name: "Back to lease" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to lease" }).getAttribute("href")).toBe(leaseReturn);
    const expenses = new URL(nav.getByRole("link", { name: "Expenses" }).getAttribute("href")!, "https://nestory.invalid");
    expect(expenses.pathname).toBe("/units/unit-1/finance");
    expect(expenses.searchParams.get("returnTo")).toBe(leaseReturn);
    expenses.searchParams.set("expenseMonth", "2026-09");
    navigation.searchParams = expenses.searchParams;
    journey.rerender(element("expenses"));
    nav = within(screen.getByRole("navigation", { name: "Unit finance" }));
    expect(screen.getByRole("link", { name: "Back to lease" }).getAttribute("href")).toBe(leaseReturn);
    const owner = new URL(nav.getByRole("link", { name: "Owner account (Property)" }).getAttribute("href")!, "https://nestory.invalid");
    expect(owner.pathname).toBe("/properties/property-1/finance");
    expect(owner.searchParams.get("returnTo")).toBe(leaseReturn);
    const rent = new URL(nav.getByRole("link", { name: "Rent & charges" }).getAttribute("href")!, "https://nestory.invalid");
    navigation.searchParams = rent.searchParams;
    journey.rerender(element("rent"));
    expect(new URL(screen.getByRole("link", { name: "Expenses" }).getAttribute("href")!, "https://nestory.invalid").searchParams.get("expenseMonth")).toBe("2026-09");
    journey.unmount();
    navigation.searchParams = expenses.searchParams;
    const refreshed = render(element("expenses"));
    expect(screen.getByRole("link", { name: "Back to lease" }).getAttribute("href")).toBe(leaseReturn);
    refreshed.unmount();
    navigation.pathname = owner.pathname;
    navigation.searchParams = owner.searchParams;
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities()} organizationName="IPS" scope={{ ...scope, id: "property-1", kind: "property" }} view="account" />);
    expect(within(screen.getByRole("navigation", { name: "Property finance" })).queryByRole("link", { name: "Back to lease" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to lease" }).getAttribute("href")).toBe(leaseReturn);
    expect(financeActionMocks.submitExpenseAction).not.toHaveBeenCalled();
    expect(financeActionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
  });

  it("does not show a lease return for unsafe or unrelated origins", () => {
    navigation.searchParams = new URLSearchParams({ returnTo: "//evil.test" });
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities()} organizationName="IPS" view="rent" scope={{ id: "property-1", kind: "property", label: "Home", propertyId: "property-1", propertyLabel: "Home" }} />);
    expect(screen.queryByRole("link", { name: "Back to lease" })).toBeNull();
    expect(screen.getByRole("link", { name: "Expenses" }).getAttribute("href")).toBe("/properties/property-1/finance?view=expenses");
  });

  it("restores each scoped tab's supported URL filters without carrying incompatible filters", () => {
    const input = data();
    const scope = { id: "unit-1", kind: "unit" as const, label: "Unit 01", propertyId: "property-1", propertyLabel: "Home" };
    navigation.pathname = "/units/unit-1/finance";
    navigation.searchParams = new URLSearchParams("view=rent&q=Alice&status=unpaid&sort=due&page=2&property=wrong&action=delete");
    const element = (view: "rent" | "expenses") => <FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="IPS" scope={scope} expenseMonth="2026-09" view={view} />;
    const rendered = render(element("rent"));
    let nav = within(screen.getByRole("navigation", { name: "Unit finance" }));
    expect(nav.getByRole("link", { name: "Expenses" }).getAttribute("href")).toBe("/units/unit-1/finance?view=expenses");
    navigation.searchParams = new URLSearchParams("view=expenses&expenseMonth=2026-09");
    rendered.rerender(element("expenses"));
    nav = within(screen.getByRole("navigation", { name: "Unit finance" }));
    const rentHref = nav.getByRole("link", { name: "Rent & charges" }).getAttribute("href")!;
    expect(rentHref).toBe("/units/unit-1/finance?view=rent&q=Alice&sort=due&status=unpaid");
    navigation.searchParams = new URLSearchParams(new URL(rentHref, "https://nestory.invalid").search);
    rendered.rerender(element("rent"));
    nav = within(screen.getByRole("navigation", { name: "Unit finance" }));
    expect(nav.getByRole("link", { name: "Expenses" }).getAttribute("href")).toBe("/units/unit-1/finance?view=expenses&expenseMonth=2026-09");
    expect(nav.getByRole("link", { name: "Owner account (Property)" }).getAttribute("href")).toBe("/properties/property-1/finance?view=owner");
  });

  it("does not label complete scoped expense history as recent history", () => {
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities()} organizationName="IPS" view="expenses" expenseMonth="" scope={{ id: "property-1", kind: "property", label: "Home", propertyId: "property-1", propertyLabel: "Home" }} />);
    expect(screen.queryByText("Recent history. Choose a month to view older expenses.")).toBeNull();
  });

  it("reviews overdue balances by property and restores the selected property and filters", () => {
    const input = data();
    const riverside = input.propertyOptions[0];
    input.propertyOptions.push({ id: "garden", label: "Garden Court" }, { id: "hill", label: "Hill House" });
    input.leases[0].billing = billing();
    input.rentGenerationExceptions = [{
      id: "exception", leaseId: "unavailable-lease", propertyId: "garden", code: "billing_setup_missing",
      message: "Complete lease billing.", billingPeriodStart: "2020-06-01", lastAttemptAt: "2020-06-02", attemptCount: 2,
    }];
    input.tenantInvoices = [
      { ...tenantInvoice(), id: "first", invoiceNumber: "R-100", dueDate: "2020-06-01", balanceDue: 100.10 },
      { ...tenantInvoice(), id: "second", invoiceNumber: "R-200", dueDate: "2020-06-02", balanceDue: 40.20 },
      { ...tenantInvoice(), id: "today", invoiceNumber: "R-TODAY", dueDate: getBusinessDateValue(), balanceDue: 900 },
      { ...tenantInvoice(), id: "voided", invoiceNumber: "R-VOID", dueDate: "2019-01-01", paymentStatus: "voided" },
    ];
    const owner = {
      balanceDue: 75, dueDate: "2020-06-03", id: "owner-1", invoiceNumber: "OWN-1",
      ownerLabel: "Owner", ownerPersonId: "owner", paidByOwner: 0, paidFromHeldCash: 0,
      paymentStatus: "unpaid" as const, propertyId: riverside.id, propertyLabel: riverside.label, totalAmount: 75,
    };
    input.ownerInvoices = [owner, { ...owner, id: "void-owner", paymentStatus: "voided" }];
    window.history.replaceState(null, "", "/finance");
    const element = () => <FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="IPS" view="work" />;
    const { rerender } = render(element());
    function syncNavigation() {
      navigation.searchParams = new URLSearchParams(window.location.search);
      rerender(element());
    }
    const table = screen.getByRole("table", { name: "Property review" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(within(rows[1]).getByRole("link", { name: "Garden Court" })).toBeTruthy();
    const home = within(rows[2]);
    expect(home.getByRole("link", { name: riverside.label })).toBeTruthy();
    expect(home.getByText("USD 140.30")).toBeTruthy();
    expect(home.getByText("USD 75.00")).toBeTruthy();
    expect(rows[2].querySelector("time")?.dateTime).toBe("2020-06-01");
    expect(screen.queryByText(/R-100/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Billing issues (1)" }));
    syncNavigation();
    expect(screen.queryByRole("link", { name: riverside.label })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Garden Court" }));
    syncNavigation();
    expect(screen.getByText("Review rent billing setup")).toBeTruthy();
    expect(screen.queryByText(/R-100/)).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Back to properties" }));
    syncNavigation();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Garden Court" }));

    fireEvent.click(screen.getByRole("button", { name: "Overdue invoices (3)" }));
    syncNavigation();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "riverside" } });
    syncNavigation();
    const propertyLink = screen.getByRole("link", { name: riverside.label });
    expect(screen.queryByRole("link", { name: "Hill House" })).toBeNull();
    fireEvent.click(propertyLink);
    syncNavigation();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: riverside.label }));
    expect(screen.getByText(/R-100/)).toBeTruthy();
    expect(screen.getByText(/OWN-1/)).toBeTruthy();
    const ownerAccountHref = new URL(screen.getByRole("link", { name: "Review owner account" }).getAttribute("href")!, "https://nestory.invalid");
    expect(ownerAccountHref.pathname).toBe(`/properties/${riverside.id}/account`);
    expect(ownerAccountHref.searchParams.get("returnTo")).toBe(window.location.pathname + window.location.search);
    expect(screen.queryByText(/R-TODAY/)).toBeNull();
    expect(screen.queryByText("Review rent billing setup")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Back to properties" }));
    syncNavigation();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("riverside");
    expect(screen.getByRole("button", { name: "Overdue invoices (3)" }).getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("link", { name: riverside.label }));
    fireEvent.click(screen.getByRole("link", { name: "View all open items" }));
    syncNavigation();
    expect(screen.getByText(/R-TODAY/)).toBeTruthy();
    expect(screen.getByText("Review rent billing setup")).toBeTruthy();
    window.history.replaceState(null, "", "/finance");
  });

  it("adds the filtered finance origin to focused payment links without action payload", () => {
    navigation.pathname = "/finance";
    navigation.searchParams = new URLSearchParams("page=2&action=delete&email=private");
    const input = data();
    input.tenantInvoices = [{ ...tenantInvoice(), collectionRoute: "through_ips" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities()} canViewLeases organizationName="IPS" view="work" />);
    const link = screen.getByRole("link", { name: "Review tenant payment" });
    expect(new URL(link.getAttribute("href")!, "https://nestory.invalid").searchParams.get("returnTo")).toBe("/finance?page=2");
  });

  it("distinguishes cancelled costs from rejected costs in the shared tab", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [expenseSubmission("rejected"), {
      ...expenseSubmission("rejected"), id: "cancelled-cost", cancelledAt: "2026-08-09T12:00:00Z",
    }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: /Cancelled \/ rejected/ }));
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Cancelled" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Rejected" })).toBeTruthy();
  });

  it("filters expense status tabs by month and clears the filter", async () => {
    const user = userEvent.setup(); const input = data();
    input.expenseSubmissions = [expenseSubmission("submitted"), { ...expenseSubmission("submitted"), id: "september", date: "2026-09-01", vendorLabel: "September vendor" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "Expense month" }));
    await user.click(screen.getByRole("button", { name: /^Aug / }));
    expect(screen.queryByText("September vendor")).toBeNull();
    expect(screen.getByText("Sokha Repairs")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("September vendor")).toBeTruthy();
  });

  it("requests older expense months from the server and keeps filters usable for an empty month", async () => {
    const user = userEvent.setup();
    navigation.pathname = "/bills-expenses";
    navigation.searchParams = new URLSearchParams("expenseMonth=2026-08");
    const input = data(); input.expenseSubmissions = [];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities()} expenseMonth="2026-08" organizationName="IPS" view="expenses" />);
    expect(screen.getByText("No matching expenses")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Expense month" }));
    await user.click(screen.getByRole("button", { name: /^Sep / }));
    expect(navigation.replace).toHaveBeenCalledWith("/bills-expenses?expenseMonth=2026-09", { scroll: false });
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(navigation.replace).toHaveBeenCalledWith("/bills-expenses", { scroll: false });
  });

  it("keeps selected transaction unit when opening charge, payment and expense forms", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const input = data();
    input.unitOptions.push({id:"unit-2",label:"Unit 02",propertyId:"property-1"});
    input.leases.push({...input.leases[0],id:"lease-2",unitId:"unit-2",unitLabel:"Unit 02",tenantLabel:"Other tenant"});
    input.tenantInvoices=[tenantInvoice(),{...tenantInvoice(),id:"invoice-2",leaseId:"lease-2",unitId:"unit-2",unitLabel:"Unit 02",recipientLabel:"Other tenant"}];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 3, status: "open", financial_start_date: "2026-10-01", enforced: true }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({canRecordPayments:true,canSubmitExpense:true,canRecordOwnerCash:true})} organizationName="IPS" view="transactions" scope={{id:"property-1",kind:"property",label:"Riverside",propertyId:"property-1",propertyLabel:"Riverside"}} />
    </FinancialWriteProvider>);
    await user.click(screen.getByRole("combobox",{name:"Transaction unit"}));
    await user.click(screen.getByRole("option",{name:"Unit 02"}));
    expect(screen.queryByRole("button",{name:"Pay owner"})).toBeNull();
    await user.click(screen.getByRole("button",{name:"Add charge"}));
    expect(screen.getByRole("dialog").querySelector<HTMLInputElement>('input[name="leaseId"]')?.value).toBe("lease-2");
    await user.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Cancel"}));
    await user.click(screen.getByRole("button",{name:"Receive payment"}));
    const payment = screen.getByRole("dialog");
    expect(await within(payment).findByRole("textbox", { name: "Amount" })).toBeTruthy();
    expect(payment.textContent).toContain("Other tenant");
    expect(payment.querySelector<HTMLInputElement>('input[name="invoiceId"]')?.value).toBe("invoice-2");
    expect(payment.querySelector<HTMLInputElement>('input[name="__financialGeneration"]')?.value).toBe("3");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button",{name:"Add expense"}));
    const expense = screen.getByRole("dialog");
    expect((await within(expense).findByRole("combobox",{name:"Expense line 1 unit"})).hasAttribute("disabled")).toBe(true);
    expect(expense.querySelector<HTMLInputElement>('input[name="__financialGeneration"]')?.value).toBe("3");
    const lines=JSON.parse(expense.querySelector<HTMLInputElement>('input[name="lines"]')!.value);
    expect(lines[0].unitId).toBe("unit-2");
    await user.click(within(expense).getByRole("button", {name:"Add line"}));
    const addedLines=JSON.parse(expense.querySelector<HTMLInputElement>('input[name="lines"]')!.value);
    expect(addedLines.map((line: {unitId:string}) => line.unitId)).toEqual(["unit-2", "unit-2"]);
    expect(within(expense).getByRole("combobox",{name:"Expense line 2 unit"}).hasAttribute("disabled")).toBe(true);
    await user.click(within(expense).getByRole("button",{name:"Cancel"}));
    expect(financeActionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
    expect(financeActionMocks.submitExpenseAction).not.toHaveBeenCalled();
  });
  it("explains current availability and retains a rejected distribution draft", async () => {
    const user = userEvent.setup();
    financeActionMocks.recordWithdrawalAction.mockResolvedValue({ status: "error", message: "Earlier owner cash records need reconciliation before this distribution can be recorded." });
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canRecordOwnerCash: true })} organizationName="IPS" view="balances" />);
    await user.click(screen.getByRole("button", { name: "View balance for Sokha Owner" }));
    await user.click(within(screen.getByRole("dialog", { name: "Owner balance details" })).getByRole("button", { name: "Pay owner" }));
    const dialog = screen.getByRole("dialog", { name: "Pay owner" });
    expect(within(dialog).getByText("Most you can pay now")).toBeTruthy();
    expect(within(dialog).getByText(/actual payment date, not the rent month/)).toBeTruthy();
    expect(within(dialog).getByText(/Partial payouts are allowed/)).toBeTruthy();
    const amount = within(dialog).getByLabelText("Amount") as HTMLInputElement;
    const reference = within(dialog).getByLabelText("Reference") as HTMLInputElement;
    const date = dialog.querySelector<HTMLInputElement>('input[name="withdrawalDate"]')!;
    const idempotencyKey = dialog.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')!.value;
    const selectedDate = date.value;
    await user.type(amount, "454.40");
    await user.type(reference, "August owner transfer");
    await user.click(within(dialog).getByRole("button", { name: "Pay owner" }));
    expect(await within(dialog).findByText(/Earlier owner cash records need reconciliation/)).toBeTruthy();
    expect(amount.value).toBe("454.40");
    expect(reference.value).toBe("August owner transfer");
    expect(date.value).toBe(selectedDate);
    expect(dialog.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')!.value).toBe(idempotencyKey);
    expect(financeActionMocks.recordWithdrawalAction).toHaveBeenCalledOnce();
  });
  it("asks about earlier months first, and records the old payment in the same form", async () => {
    const user = userEvent.setup();
    earlierPaymentMocks.loadUnpaidOwnerMonthsAction.mockResolvedValueOnce({ months: [{ month: "2026-05", answer: null }] });
    financeActionMocks.recordWithdrawalAction.mockResolvedValue({ status: "error", message: "Not saved" });
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canRecordOwnerCash: true })} organizationName="IPS" view="balances" />);
    await user.click(screen.getByRole("button", { name: "View balance for Sokha Owner" }));
    await user.click(within(screen.getByRole("dialog", { name: "Owner balance details" })).getByRole("button", { name: "Pay owner" }));
    const dialog = screen.getByRole("dialog", { name: "Pay owner" });
    expect(await within(dialog).findByText("No payment to this owner is recorded for May 2026. Was the owner already paid?")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Pay owner" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Yes, already paid" }));
    expect(await within(dialog).findByText(/You are recording the old payment for May 2026/)).toBeTruthy();
    // The day is not guessed: staff pick it, or say they do not know it.
    const save = within(dialog).getByRole("button", { name: "Record old payment" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox", { name: "I don't know the day" }));
    await user.type(within(dialog).getByLabelText("Amount"), "360.00");
    await user.type(within(dialog).getByLabelText("Reference"), "Old payment");
    await user.click(save);
    await waitFor(() => expect(financeActionMocks.recordWithdrawalAction).toHaveBeenCalledOnce());
    const sent = financeActionMocks.recordWithdrawalAction.mock.calls[0][1] as FormData;
    expect(sent.get("withdrawalDate")).toBe("2026-05-01");
    expect(sent.get("dayUnknown")).toBe("1");
  });
  it("goes back to today's date after staff picked an old date themselves", async () => {
    const user = userEvent.setup();
    let answerMonths: (value: unknown) => void = () => {};
    earlierPaymentMocks.loadUnpaidOwnerMonthsAction.mockReturnValueOnce(new Promise((resolve) => { answerMonths = resolve; }));
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canRecordOwnerCash: true })} organizationName="IPS" view="balances" />);
    await user.click(screen.getByRole("button", { name: "View balance for Sokha Owner" }));
    await user.click(within(screen.getByRole("dialog", { name: "Owner balance details" })).getByRole("button", { name: "Pay owner" }));
    const dialog = screen.getByRole("dialog", { name: "Pay owner" });
    const sentDate = () => new FormData(dialog.querySelector("form")!).get("withdrawalDate") as string;
    const today = sentDate();
    await user.click(within(dialog).getByRole("combobox", { name: "Payment date" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await user.click(screen.getByRole("button", { name: /15th/ }));
    expect(sentDate()).not.toBe(today);
    answerMonths({ months: [{ month: sentDate().slice(0, 7), answer: "not_paid_yet" }] });
    await user.click(await within(dialog).findByRole("button", { name: "Pay for today instead" }));
    expect(sentDate()).toBe(today);
  });
  it("lets staff enter an old payout above today's limit, even when nothing can be paid today", async () => {
    const user = userEvent.setup();
    financeActionMocks.recordWithdrawalAction.mockResolvedValue({ status: "error", message: "Not saved" });
    const input = data();
    input.positions[0].availableWithdrawal = 0;
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordOwnerCash: true })} organizationName="IPS" view="balances" />);
    await user.click(screen.getByRole("button", { name: "View balance for Sokha Owner" }));
    await user.click(within(screen.getByRole("dialog", { name: "Owner balance details" })).getByRole("button", { name: "Pay owner" }));
    const dialog = screen.getByRole("dialog", { name: "Pay owner" });
    const amount = within(dialog).getByLabelText("Amount") as HTMLInputElement;
    expect(within(dialog).queryByText(/This is a past date/)).toBeNull();
    await user.click(within(dialog).getByRole("combobox", { name: "Payment date" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await user.click(screen.getByRole("button", { name: /15th/ }));
    expect(await within(dialog).findByText(/This is a past date/)).toBeTruthy();
    await user.type(amount, "360.00");
    await user.type(within(dialog).getByLabelText("Reference"), "November payout");
    await user.click(within(dialog).getByRole("button", { name: "Pay owner" }));
    expect(await within(dialog).findByText("Not saved")).toBeTruthy();
    expect(financeActionMocks.recordWithdrawalAction).toHaveBeenCalledOnce();
  });
  it("prefills a pending expense edit and preserves its original account and markup", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [editableExpense("submitted")];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true })} currentUserId="finance-member-user-1" organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    expect(screen.getByRole("button", { name: "Cancel expense" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    const dialog = screen.getByRole("dialog", { name: "Edit expense" });
    expect((await within(dialog).findByLabelText("Reference (optional)") as HTMLInputElement).value).toBe("Receipt 42");
    expect(within(dialog).getByDisplayValue("Original repair description")).toBeTruthy();
    const form = within(dialog).getByRole("form");
    const lines = JSON.parse(valueOfNamedInput(form, "lines")!);
    expect(lines[0]).toMatchObject({ amount: "200", internalMarkupAmount: "20", categoryAccountId: "account-expense-cleaning", propertyId: "property-1", unitId: "unit-1" });
    expect(valueOfNamedInput(form, "replacementTransactionId")).toBe("transaction-1");
    expect(valueOfNamedInput(form, "payFromAccountId")).toBe("");
    expect(within(dialog).getByText(/original account is unavailable/)).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: /^Reason for change/ }).hasAttribute("required")).toBe(true);
  });

  it("retains the tenant invoice and attribution when editing a grouped charge", async () => {
    const user = userEvent.setup(); const input = data();
    const expense = editableExpense("approved");
    expense.responsibility = "tenant";
    expense.lines = expense.lines!.map((line) => ({ ...line, tenantInvoiceId: "original-invoice" }));
    input.expenseSubmissions = [expense];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    const dialog = screen.getByRole("dialog", { name: "Edit expense" });
    const form = within(dialog).getByRole("form");
    expect(valueOfNamedInput(form, "responsibility")).toBe("tenant");
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0]).toMatchObject({ tenantInvoiceId: "original-invoice", propertyId: "property-1", unitId: "unit-1", ownerCashAmount: null });
    expect(within(dialog).getByRole("combobox", { name: "Property" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Add line" }).hasAttribute("disabled")).toBe(true);
    expect(within(dialog).queryByLabelText("Use owner funds held by management")).toBeNull();
    expect(within(dialog).getByText(/original tenant invoice, property and unit/)).toBeTruthy();
    const preview = within(dialog).getByRole("region", { name: "Financial preview" });
    expect(within(preview).getByText("Charge on tenant invoice")).toBeTruthy();
    expect(preview.textContent).toContain("220");
    expect(within(dialog).queryByText("Cost charged to owner")).toBeNull();
    expect(within(dialog).queryByText("How owner cash is applied")).toBeNull();
    expect(within(dialog).queryByText(/remainder is due from the owner/)).toBeNull();
  });

  it.each(["owner", "tenant"] as const)("offers a linked correction for an approved general legacy %s expense", async (responsibility) => {
    const user = userEvent.setup(); const input = data();
    const expense: FinanceOperationsData["expenseSubmissions"][number] = { ...editableExpense("approved"), transactionId: null, responsibility };
    expense.lines = expense.lines!.map((line) => ({ ...line, categoryAccountId: undefined, tenantInvoiceId: responsibility === "tenant" ? "invoice-original" : null }));
    input.expenseSubmissions = [expense];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    const form = within(screen.getByRole("dialog", { name: "Edit expense" })).getByRole("form");
    expect(valueOfNamedInput(form, "replacementSubmissionId")).toBe(expense.id);
    expect(form.querySelector('[name="replacementTransactionId"]')).toBeNull();
    expect(valueOfNamedInput(form, "responsibility")).toBe(responsibility);
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0]).toMatchObject({ categoryAccountId: "", tenantInvoiceId: responsibility === "tenant" ? "invoice-original" : null });
    expect(valueOfNamedInput(form, "payFromAccountId")).toBe("");
  });

  it("allows correction-only authority to edit without reversal or pending review", async () => {
    const user = userEvent.setup(); const input = data();
    input.expenseSubmissions = [editableExpense("approved")];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: false, canReviewExpense: false })} canCorrectExpense organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    expect(screen.getByRole("button", { name: "Edit expense" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reverse|Delete expense|Approve expense/ })).toBeNull();
  });

  it("hides edit and cancellation from someone other than the submitter", async () => {
    const user = userEvent.setup(); const input = data();
    input.expenseSubmissions = [editableExpense("submitted")];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true })} currentUserId="someone-else" organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    expect(screen.queryByRole("button", { name: "Edit expense" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel expense" })).toBeNull();
  });

  it("opens the original from a replacement and links back to the correction", async () => {
    const user = userEvent.setup(); const input = data();
    const original = { ...editableExpense("approved"), status: "reversed" as const, replacementTransactionId: "replacement-1" };
    const replacement = { ...editableExpense("submitted"), id: "replacement-1", transactionId: "replacement-1", replacesTransactionId: "transaction-1" };
    input.expenseSubmissions = [original, replacement];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({})} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "View original expense" }));
    expect(within(screen.getByRole("dialog", { name: "Paid cost details" })).getByText("Reversed")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "View replacement expense" }));
    expect(screen.getByRole("button", { name: "View original expense" })).toBeTruthy();
  });

  it("shows History and explains financial effects before editing an approved expense", async () => {
    const user = userEvent.setup(); const input = data();
    input.expenseSubmissions = [editableExpense("approved")];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    expect(screen.queryByRole("heading", { name: "Change history" })).toBeNull();
    expect(getExpenseHistory).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "View history" }));
    expect(getExpenseHistory).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Change history" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    expect(screen.getByText(/Save updates the expense and its financial effects together/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel expense" })).toBeNull();
  });

  it("keeps the cancel date out of the way and fills it with the original expense date", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [editableExpense("approved")];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    const details = screen.getByText(/Only if Finance asks/).closest("details")!;
    expect(details.open).toBe(false);
    expect(valueOfNamedInput(form, "reversalDate")).toBe(input.expenseSubmissions[0].date);
  });

  it("marks and focuses a rejected change date on the visible calendar control", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [editableExpense("approved")];
    financeActionMocks.submitExpenseAction.mockResolvedValue({
      status: "error", message: "Could not save changes.",
      fieldErrors: { reversalDate: ["Choose a date in the open period."] },
    });
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    await user.type(screen.getByRole("textbox", { name: /^Reason for change/ }), "Correct receipt date");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Choose a date in the open period.");
    const date = screen.getByRole("combobox", { name: /^Cancel old version on/ });
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(date.getAttribute("data-invalid")).toBe("true");
    expect(document.getElementById(date.getAttribute("aria-describedby")!)?.textContent).toBe("Choose a date in the open period.");
    expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledOnce();
  });

  it("keeps an expense edit on failure, focuses the reason and retries without duplicate submissions", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [editableExpense("approved")];
    financeActionMocks.submitExpenseAction.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
      return { status: "error", message: "Could not save changes.",
        fieldErrors: { replacementReason: ["Enter a more specific reason."] } };
    });
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true, canReverseExpense: true })} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    await user.click(screen.getByRole("button", { name: "Edit expense" }));
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    const reason = screen.getByRole<HTMLInputElement>("textbox", { name: /^Reason for change/ });
    await user.type(reason, "Repair amount changed");
    const key = valueOfNamedInput(form, "idempotencyKey");
    fireEvent.submit(form);
    fireEvent.submit(form);
    await screen.findByText("Enter a more specific reason.");
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledTimes(1);
    expect(reason.value).toBe("Repair amount changed");
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    const errorId = reason.getAttribute("aria-describedby")!;
    expect(document.getElementById(errorId)?.textContent).toBe("Enter a more specific reason.");
    await user.type(reason, " after receipt check");
    expect(screen.queryByText("Enter a more specific reason.")).toBeNull();
    fireEvent.submit(form);
    await screen.findByText("Enter a more specific reason.");
    expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledTimes(2);
    expect(valueOfNamedInput(form, "idempotencyKey")).toBe(key);
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0]).toMatchObject({ amount: "200", internalMarkupAmount: "20" });
    expect(financeActionMocks.submitExpenseAction.mock.calls[1][1].get("replacementReason")).toBe("Repair amount changed after receipt check");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeTruthy();
  });

  it("preserves automatic and explicit owner cash allocations when details are collapsed", async () => {
    const user = userEvent.setup();
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true })}
      initialExpenseIntent="owner" organizationName="IPS" view="expenses" />);
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    const allocation = screen.getByLabelText("Use owner funds held by management");
    const disclosure = allocation.closest("details");
    expect(disclosure).not.toBeNull();
    expect(disclosure?.hasAttribute("open")).toBe(false);
    const originalLines = JSON.parse(valueOfNamedInput(form, "lines")!);
    expect(originalLines[0].ownerCashAmount).toBeNull();
    const summary = within(disclosure!).getByText(/Owner cash/);
    await user.click(summary);
    expect(disclosure?.hasAttribute("open")).toBe(true);
    await user.type(screen.getByLabelText("Line amount"), "100");
    await user.type(allocation, "25.50");
    expect(allocation.getAttribute("min")).toBe("0");
    expect(allocation.getAttribute("max")).toBe("100");
    await user.click(summary);
    expect(disclosure?.hasAttribute("open")).toBe(false);
    expect(summary.textContent).toContain("USD 25.50");
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)).toEqual([
      { ...originalLines[0], amount: "100", ownerCashAmount: "25.50" },
    ]);
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[1].ownerCashAmount).toBeNull();
    await user.click(summary);
    await user.clear(allocation);
    await user.click(summary);
    expect(summary.textContent).toContain("Automatic");
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0].ownerCashAmount).toBeNull();
  });

  it("reopens a collapsed invalid cash override after each failed submission", async () => {
    const user = userEvent.setup();
    financeActionMocks.submitExpenseAction.mockResolvedValue({
      status: "error", message: "Owner cash cannot exceed the expense line amount.",
      fieldErrors: { lines: ["Owner cash cannot exceed the expense line amount."] },
    });
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true })}
      initialExpenseIntent="owner" organizationName="IPS" view="expenses" />);
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    const allocation = screen.getByLabelText<HTMLInputElement>("Use owner funds held by management");
    const disclosure = allocation.closest("details")!;
    const summary = within(disclosure).getByText(/Owner cash/);
    await user.type(screen.getByLabelText("Line amount"), "100");
    await user.click(summary);
    await user.type(allocation, "150");
    await user.click(summary);
    expect(disclosure.open).toBe(false);
    await user.click(screen.getByRole("combobox", { name: /^Paid to/ }));
    await user.click(screen.getByRole("option", { name: "One-time external payee" }));
    await user.type(screen.getByPlaceholderText("One-time payee"), "Cleaner");
    // NumberInput is decimal text: the server, not native min/max, validates allocation.
    expect(allocation.type).toBe("text");
    fireEvent.submit(form);
    await waitFor(() => expect(disclosure.open).toBe(true));
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("Owner cash cannot exceed"))).toBe(true);
    expect(allocation.value).toBe("150");
    expect(JSON.parse(financeActionMocks.submitExpenseAction.mock.calls[0][1].get("lines"))[0])
      .toMatchObject({ amount: "100", ownerCashAmount: "150" });
    await user.click(summary);
    fireEvent.submit(form);
    await waitFor(() => expect(disclosure.open).toBe(true));
    await user.clear(allocation);
    await user.type(allocation, "75");
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0].ownerCashAmount).toBe("75");
  });

  it("focuses an inline payee error and preserves the expense draft", async () => {
    const user = userEvent.setup();
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true })}
      initialExpenseIntent="owner" organizationName="IPS" view="expenses" />);
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    await user.type(screen.getByLabelText("Line amount"), "30");
    fireEvent.submit(form);
    await screen.findByText("Choose a vendor or one-time payee.");
    expect(financeActionMocks.submitExpenseAction).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: /^Paid to/ })));
    expect((screen.getByLabelText("Line amount") as HTMLInputElement).value).toBe("30");
    await user.click(screen.getByRole("combobox", { name: /^Paid to/ }));
    await user.click(screen.getByRole("option", { name: "One-time external payee" }));
    expect(screen.queryByText("Choose a vendor or one-time payee.")).toBeNull();
    await user.type(screen.getByPlaceholderText("One-time payee"), "Cleaner");
    financeActionMocks.submitExpenseAction.mockResolvedValue({ status: "success", message: "Submitted." });
    fireEvent.submit(form);
    await waitFor(() => expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledOnce());
    expect(JSON.parse(financeActionMocks.submitExpenseAction.mock.calls[0][1].get("lines"))[0].amount).toBe("30");
  });

  it("allows a scoped expense to switch property and clears the old unit", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseAccounts = [
      { id: "category-1", displayName: "First cleaning", accountClass: "expense", accountSubtype: "expense", propertyId: "property-1" },
      { id: "category-2", displayName: "Second cleaning", accountClass: "expense", accountSubtype: "expense", propertyId: "property-2" },
    ];
    input.expenseEntryOptions = {
      propertyOptions: [{id:"property-1",label:"Riverside"},{id:"property-2",label:"Garden House"}],
      unitOptions: [{id:"unit-1",label:"Unit 1",propertyId:"property-1"}],
      positions: input.positions,
      payFromAccounts: input.payFromAccounts,
    };
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true })}
      initialExpenseIntent="owner" organizationName="IPS" view="expenses"
      scope={{id:"unit-1",kind:"unit",label:"Unit 1",propertyId:"property-1",propertyLabel:"Riverside"}} />);
    const form = await screen.findByRole("form", { name: "Record property expense form" });
    expect(JSON.parse(valueOfNamedInput(form,"lines")!)[0].unitId).toBe("unit-1");
    await user.click(screen.getByRole("combobox", {name:"Property"}));
    await user.click(screen.getByRole("option", {name:"Garden House"}));
    expect(JSON.parse(valueOfNamedInput(form,"lines")!)[0]).toMatchObject({propertyId:"property-2",unitId:null});
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(JSON.parse(valueOfNamedInput(form,"lines")!)[1]).toMatchObject({propertyId:"property-2",categoryAccountId:"category-2"});
  });

  it("preserves the configured paid-from account for a scoped transaction", async () => {
    const input = data();
    input.payFromAccounts = [
      { accountClass: "asset", accountSubtype: "bank", displayName: "First bank", id: "first", propertyId: null },
      { accountClass: "asset", accountSubtype: "bank", displayName: "Configured bank", id: "configured", propertyId: "property-1", defaultRoleCodes: ["operating_bank"] },
    ];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canSubmitExpense: true })}
      initialExpenseIntent="owner" organizationName="IPS" view="expenses"
      scope={{ id: "property-1", kind: "property", label: "Riverside", propertyId: "property-1", propertyLabel: "Riverside" }} />);
    expect(valueOfNamedInput(await screen.findByRole("form", { name: "Record property expense form" }), "payFromAccountId")).toBe("configured");
  });
  it.each(["submitted", "approved"] as const)("keeps a partial %s transaction read-only even for reviewers", async (status) => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [{
      ...expenseSubmission(status), transactionId: "parent", transactionReviewBlocked: true,
      scopedSubtotal: 40, fullTransactionTotal: 100,
    }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canReviewExpense: true, canReverseExpense: true })}
      organizationName="IPS" view="expenses" />);
    if (status === "approved") await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    await user.click(screen.getByRole("button", { name: "View Sokha Repairs" }));
    const dialog = screen.getByRole("dialog", { name: "Paid cost details" });
    expect(within(dialog).getByText(/Total shown:/).textContent).toContain("USD 40.00");
    expect(within(dialog).getByText(/Whole expense:/).textContent).toContain("USD 100.00");
    expect(within(dialog).queryByRole("button", { name: /Approve|Reject|Reverse/ })).toBeNull();
    expect(within(dialog).getByText(/require the complete transaction/)).not.toBeNull();
  });

  it.each([true, false])("handles a transaction when the current user is its maker: %s", async (isMaker) => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [{
      ...expenseSubmission("submitted"), transactionId: "parent",
      submittedByUserId: "maker", fundingSourceLabel: "Operating account",
    }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canReviewExpense: true })}
      currentUserId={isMaker ? "maker" : "checker"} organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: `${isMaker ? "View" : "Review"} Sokha Repairs` }));
    const dialog = screen.getByRole("dialog", { name: "Paid cost details" });
    expect(within(dialog).getByText("Operating account")).not.toBeNull();
    if (isMaker) {
      expect(within(dialog).getByText(/You submitted this expense/)).not.toBeNull();
      expect(within(dialog).queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    } else {
      expect(within(dialog).queryByText(/You submitted this expense/)).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Approve Sokha Repairs" }));
      expect(screen.getByRole("checkbox", { name: /I confirm Operating account/ })).not.toBeNull();
    }
  });

  it("allows a Super Admin to confirm their own expense for approval", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [{ ...expenseSubmission("submitted"), transactionId: "parent", submittedByUserId: "maker" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canReviewExpense: true })}
      currentUserId="maker" canApproveOwnExpense organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "Review Sokha Repairs" }));
    expect(screen.queryByText(/You submitted this expense/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject Sokha Repairs" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve Sokha Repairs" }));
    const dialog = screen.getByRole("dialog", { name: "Approve paid cost" });
    expect(within(dialog).getByRole("button", { name: "Approve paid cost" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox"));
    expect(within(dialog).getByRole("button", { name: "Approve paid cost" }).hasAttribute("disabled")).toBe(false);
  });

  it("shows vendor creation only when its checked capability is supplied", async () => {
    const user = userEvent.setup();
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true })}
      canCreateVendor organizationName="IPS" view="expenses" />);
    await user.click(screen.getByRole("button", { name: "Record property expense" }));
    expect(screen.getByRole("link", { name: "Create vendor" }).getAttribute("href")).toBe("/vendors?action=create");
  });

  it("offers only vendors and external payees and supports ordered expense lines", async () => {
    const user = userEvent.setup();
    const input = data();
    input.peopleOptions = [
      {
        id: "person-vendor",
        label: "Khmer Home Services",
        partyType: "company",
        roles: ["vendor"],
      },
      {
        id: "person-staff",
        label: "Dara Staff",
        partyType: "individual",
        roles: ["staff"],
      },
      { id: "tenant", label: "Tenant Only", roles: ["tenant"] },
      { id: "owner", label: "Owner Only", roles: ["owner"] },
      { id: "unclassified", label: "Unclassified Person" },
      { id: "tenant-vendor", label: "Tenant Vendor", roles: ["tenant", "vendor"] },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    await user.click(screen.getByRole("combobox", { name: /^Paid to/ }));
    expect(
      screen.getByRole("option", { name: "Vendor · Khmer Home Services" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("option", { name: "Person · Dara Staff" }),
    ).toBeNull();
    expect(screen.queryByRole("option", { name: /Tenant Only/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Owner Only/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Unclassified Person/ })).toBeNull();
    expect(screen.getByRole("option", { name: "Vendor · Tenant Vendor" })).not.toBeNull();
    expect(
      screen.getByRole("option", { name: "One-time external payee" }),
    ).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Create vendor" })).toBeNull();
    await user.click(
      screen.getByRole("option", { name: "Vendor · Khmer Home Services" }),
    );

    expect(screen.getAllByLabelText("Expense description")).toHaveLength(1);
    expect(screen.getAllByLabelText("Line amount")).toHaveLength(1);
    expect(
      screen.getAllByLabelText("Use owner funds held by management"),
    ).toHaveLength(1);
    expect(screen.getByText("Automatic when left blank")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(screen.getAllByLabelText("Expense description")).toHaveLength(2);
    expect(screen.getAllByLabelText("Line amount")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Remove expense line 2" }),
    ).not.toBeNull();
  });

  it.each(["property", "unit"] as const)("keeps %s finance navigation usable without property record access", (kind) => {
    const { container } = render(<FinanceOperationsScreen
      {...data()} {...financeCapabilities({})} canViewPropertyRecords={false}
      organizationName="IPS" selectedPropertyId="property-1" view="rent"
      scope={{ id: kind === "property" ? "property-1" : "unit-1", kind,
        label: "Finance scope", propertyId: "property-1", propertyLabel: "Riverside" }}
    />);
    const hrefs = Array.from(container.querySelectorAll("a[href]"), (link) => link.getAttribute("href"));
    expect(hrefs.filter((href) => /^\/(properties|units)(?:\/[^/?]+)?(?:\?|$)/.test(href!))).toEqual([]);
    expect(screen.getByRole("link", { name: "Finance" }).getAttribute("href")).toBe("/finance");
    expect(hrefs.some((href) => href?.startsWith(`/${kind === "property" ? "properties/property-1" : "units/unit-1"}/finance`))).toBe(true);
  });

  it("keeps legacy owner-account navigation finance-safe for finance readers", () => {
    const { container } = render(<FinanceOperationsScreen {...data()} {...financeCapabilities({})}
      organizationName="IPS" selectedPropertyId="property-1" accountActivityIsRecent view="account" />);
    expect(container.querySelector('a[href="/properties"], a[href="/properties/property-1"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Finance" }).getAttribute("href")).toBe("/finance");
    expect(screen.getByRole("region", { name: "Account position" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Transactions for earlier activity" }).getAttribute("href")).toBe("/properties/property-1/finance");
  });

  it("exposes read-only Rent navigation without invoice money actions", async () => {
    const user = userEvent.setup();
    const input = data();
    input.tenantInvoices = [tenantInvoice()];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({})}
      organizationName="IPS" view="rent" />);
    expect(screen.getByRole("link", { name: "Rent & collections" }).getAttribute("href")).toBe("/rent-income");
    expect(screen.queryByRole("button", { name: "Bill tenant" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record tenant payment" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    expect(screen.getByRole("dialog", { name: "Invoice details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /record.*payment|receive.*(?:cash|payment)|confirm.*(?:collection|cash)/i })).toBeNull();
  });

  it("links an authorized current issued invoice directly to the rent editor", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    const businessDate = getBusinessDateValue();
    const [year, month] = businessDate.split("-").map(Number);
    invoice.billingPeriodStart = `${businessDate.slice(0, 7)}-01`;
    invoice.billingPeriodEnd = new Date(Date.UTC(year, month, 0))
      .toISOString()
      .slice(0, 10);
    invoice.generationSource = "lease_rules_v1";
    input.tenantInvoices = [invoice];
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canCorrectFinance: true })}
        canViewLeases
        organizationName="IPS"
        view="rent"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    expect(
      within(screen.getByRole("dialog", { name: "Invoice details" }))
        .getByRole("link", { name: "Edit this month's rent" })
        .getAttribute("href"),
    ).toBe(
      `/leases/${invoice.leaseId}?returnTo=%2Ffinance&action=edit-current-rent&invoiceId=${invoice.id}&section=rent`,
    );
  });

  it.each(["property", "unit"] as const)("retains authorized %s record breadcrumbs", (kind) => {
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({})} canViewPropertyRecords
      organizationName="IPS" view="rent"
      scope={{ id: kind === "property" ? "property-1" : "unit-1", kind,
        label: "Finance scope", propertyId: "property-1", propertyLabel: "Riverside" }}
    />);
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    const hrefs = Array.from(breadcrumb.querySelectorAll("a[href]"), (link) => link.getAttribute("href"));
    expect(hrefs).toContain("/properties");
    expect(hrefs).toContain("/properties/property-1");
    if (kind === "unit") expect(hrefs).toContain("/units/unit-1");
  });

  it.each(["transactions", "account"] as const)("keeps the filtered property register through %s breadcrumbs and activity", (view) => {
    const origin = "/properties?query=Central&page=2&status=active";
    navigation.searchParams = new URLSearchParams({ returnTo: `${origin}&action=delete` });
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({})} canViewPropertyRecords
      organizationName="IPS" selectedPropertyId="property-1" accountActivityIsRecent view={view}
      scope={{ id: "property-1", kind: "property", label: "Riverside", propertyId: "property-1", propertyLabel: "Riverside" }}
    />);
    const breadcrumb = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(breadcrumb.getByRole("link", { name: "Properties" }).getAttribute("href")).toBe(origin);
    const propertyHref = breadcrumb.getByRole("link", { name: "Riverside" }).getAttribute("href")!;
    expect(new URL(propertyHref, "https://nestory.invalid").searchParams.get("returnTo")).toBe(origin);
    if (view === "account") {
      const href = screen.getByRole("link", { name: "Open Transactions for earlier activity" }).getAttribute("href")!;
      expect(new URL(href, "https://nestory.invalid").searchParams.get("returnTo")).toBe(origin);
    }
  });

  it("shows a renamed archived tenant-recharge category in the queue and review detail", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [
      {
        ...expenseSubmission("submitted"),
        category: "custom_water_recharge_7d1b",
        categoryLabel: "Resident water recharge",
        responsibility: "tenant",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(screen.getByText("Resident water recharge")).not.toBeNull();
    expect(screen.queryByText("Custom water recharge 7d1b")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Review Sokha Repairs" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Resident water recharge")).not.toBeNull();
    expect(within(dialog).queryByText("Custom water recharge 7d1b")).toBeNull();
  });

  it("shows the current renamed label for an archived custom owner category in review", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [
      {
        ...expenseSubmission("submitted"),
        category: "custom_courtyard_4f2a",
        categoryLabel: "Courtyard upkeep",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(screen.getByText("Courtyard upkeep")).not.toBeNull();
    expect(screen.queryByText("Custom courtyard 4f2a")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Review Sokha Repairs" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Courtyard upkeep")).not.toBeNull();
    expect(within(dialog).queryByText("Custom courtyard 4f2a")).toBeNull();
  });

  it("keeps owner-expense and tenant-billing category choices in separate workflows", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseAccounts = [
      {
        accountClass: "expense",
        accountSubtype: "expense",
        displayName: "Landscaping",
        id: "account-owner-landscaping",
        propertyId: null,
      },
    ];
    input.leaseChargeAccounts = [
      {
        accountClass: "income",
        accountSubtype: "income",
        displayName: "Parking",
        id: "account-tenant-parking",
        propertyId: null,
      },
    ];
    input.tenantInvoices = [tenantInvoice()];

    const owner = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    expect(screen.getByRole("option", { name: "Landscaping" })).not.toBeNull();
    expect(screen.queryByRole("option", { name: "Parking" })).toBeNull();
    owner.unmount();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Bill tenant" }));
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    expect(screen.getByRole("option", { name: "Parking" })).not.toBeNull();
    expect(screen.queryByRole("option", { name: "Landscaping" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Manual rent" })).toBeNull();
  });

  it("routes Finance setup to the Chart of Accounts", () => {
    const input = data();

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        canManageFinanceCategories
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Finance categories" }),
    ).toBeNull();
    const setup = screen.getByRole("region", { name: "Finance setup" });
    expect(within(setup).getByText("Chart of accounts")).not.toBeNull();
    const trigger = within(setup).getByRole("link", {
      name: "Open Chart of Accounts",
    });
    expect(trigger.getAttribute("data-size")).toBe("sm");
    expect(trigger.getAttribute("href")).toBe("/finance/accounts");
    expect(screen.queryByRole("dialog", { name: "Finance categories" })).toBeNull();
  });

  it.each([false, true])(
    "describes an empty work queue without assuming account or opening readiness (accounts configured: %s)",
    (accountsConfigured) => {
      const input = data();
      input.leases = [];
      input.positions = [];
      if (!accountsConfigured) {
        input.expenseAccounts = [];
        input.financeCategories = [];
        input.leaseChargeAccounts = [];
        input.leaseDepositAccounts = [];
        input.payFromAccounts = [];
        input.peopleOptions = [];
        input.propertyOptions = [];
        input.reconciliationSources = [];
        input.unitOptions = [];
      }

      navigation.searchParams.set("view", "items");
      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="work"
        />,
      );

      const status = screen.getByRole("status");
      expect(within(status).getByRole("heading", { name: "No finance work" })).not.toBeNull();
      expect(status.textContent).toContain(
        "Lease billing setup and unpaid invoices will appear here when there is work to review.",
      );
      expect(status.getAttribute("aria-live")).toBe("polite");
      expect(screen.getByLabelText("Finance work summary").textContent).toContain("0 open items");
      expect(screen.queryByText("Billing and balances are up to date.")).toBeNull();
      expect(screen.getByRole("link", { name: "Open Chart of Accounts" }).getAttribute("href")).toBe("/finance/accounts");
    },
  );

  it("describes configured billing with settled invoices as an empty work queue", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [{
      ...tenantInvoice(),
      balanceDue: 0,
      collectedByOwner: 640,
      paymentStatus: "paid",
    }];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const status = screen.getByRole("status");
    expect(within(status).getByRole("heading", { name: "No finance work" })).not.toBeNull();
    expect(status.textContent).toContain("No billing setup issues or unpaid invoices need review.");
    expect(screen.getByLabelText("Finance work summary").textContent).toContain("0 open items");
    expect(screen.queryByText("Billing and balances are up to date.")).toBeNull();
  });

  it("keeps filtered-out finance work distinct from an empty queue", async () => {
    const user = userEvent.setup();
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [tenantInvoice()];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Filter work queue" }));
    await user.click(screen.getByRole("option", { name: "Setup & exceptions" }));

    const status = screen.getByRole("status");
    expect(within(status).getByRole("heading", { name: "No matching work" })).not.toBeNull();
    expect(status.textContent).toContain("Choose another work type to continue.");
    expect(screen.getByLabelText("Finance work summary").textContent).toContain("1 open item");
    expect(screen.queryByRole("heading", { name: "No finance work" })).toBeNull();
  });

  it("reconciles Finance setup with the grouped portfolio work queue", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T05:00:00Z"));
    try {
      const input = data();
      input.leases[0].billing = billing();
      input.ownerInvoices = [];
      input.tenantInvoices = [
        {
          ...tenantInvoice(),
          dueDate: "2026-08-20",
          invoiceNumber: "INV-RECONCILED",
        },
      ];

      navigation.searchParams.set("view", "items");
      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="work"
        />,
      );

      expect(screen.getByRole("region", { name: "Finance setup" })).not.toBeNull();
      expect(screen.getByRole("combobox", { name: "Group work queue" })).not.toBeNull();
      expect(screen.getByRole("combobox", { name: "Sort work queue" })).not.toBeNull();
      expect(screen.getByText("Overdue")).not.toBeNull();
      expect(
        screen.getByRole("row", { name: /INV-RECONCILED/ }),
      ).not.toBeNull();
      expect(
        screen.getByRole("link", { name: "Review tenant payment" }),
      ).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses shared gutters and keeps compact totals scoped to rent", () => {
    const input = data();
    navigation.searchParams.set("view", "items");
    const { container, rerender } = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const workSurface = container.querySelector<HTMLElement>(
      '[data-slot="finance-work-surface"]',
    );
    const pageHeader = container
      .querySelector('[data-slot="page-header-primary-row"]')
      ?.closest("header");
    expect(pageHeader?.className).toContain("px-4");
    expect(pageHeader?.className).toContain("sm:px-6");
    expect(pageHeader?.className).toContain("2xl:px-8");
    const workLayout = workSurface?.parentElement;
    expect(workLayout?.className).toContain("px-4");
    expect(workLayout?.className).toContain("sm:px-6");
    expect(workLayout?.className).toContain("2xl:px-8");
    expect(workLayout?.className).toContain("gap-3");
    const workSummary = screen.getByLabelText("Finance work summary");
    expect(workSummary.className).not.toContain("rounded-xl");
    expect(workSummary.className).not.toContain("bg-card");
    expect(workSummary.className).not.toContain("shadow-sm");

    rerender(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    const rentSurface = container.querySelector<HTMLElement>(
      '[data-slot="rent-invoices-surface"]',
    );
    expect(rentSurface?.closest(".workspace-gutter-x")?.className).toContain("px-4");
    expect(rentSurface?.closest(".workspace-gutter-x")?.className).toContain("sm:px-6");
    expect(rentSurface?.closest(".workspace-gutter-x")?.className).toContain("2xl:px-8");
    const rentSummary = screen.getByRole("region", {
      name: "Finance summary",
    });
    expect(rentSummary.firstElementChild?.className).toContain("py-2.5");
    expect(rentSummary.className).toContain("border-y");
    expect(rentSummary.className).toContain("bg-background");
    expect(rentSummary.className).not.toContain("shadow-sm");
  });

  it("keeps the work queue summary focused on open items and payment ownership", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [tenantInvoice()];
    input.ownerInvoices = [
      {
        balanceDue: 200,
        dueDate: "2026-08-10",
        id: "owner-invoice-summary",
        invoiceNumber: "OWNER-SUMMARY",
        ownerLabel: "Sokha Owner",
        ownerPersonId: "person-owner",
        paidByOwner: 0,
        paidFromHeldCash: 0,
        paymentStatus: "unpaid",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        totalAmount: 200,
      },
    ];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const summary = screen.getByLabelText("Finance work summary");
    expect(summary.textContent).toContain("2 open items");
    expect(summary.textContent).toContain("1 tenant payment");
    expect(summary.textContent).toContain("1 owner invoice payment");
    expect(summary.className).not.toContain("rounded-xl");
    expect(screen.queryByText("Needs setup")).toBeNull();
    expect(screen.queryByText("Rent exceptions")).toBeNull();
  });

  it("uses a borderless top-level work register with an attached result count", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [tenantInvoice()];

    navigation.searchParams.set("view", "items");
    const { container } = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const workSurface = container.querySelector<HTMLElement>(
      '[data-slot="finance-work-surface"]',
    );
    const tableFrame = within(workSurface!).getByRole("region", {
      name: "Finance records",
    });

    expect(tableFrame.className).not.toContain("rounded-xl");
    expect(tableFrame.className).not.toContain("border");
    expect(tableFrame.className).not.toContain("shadow-sm");
    expect(screen.getByText(/Showing/).textContent).toBe("Showing 1-1 of 1");
    expect(screen.queryByText("Page 1 of 1")).toBeNull();
  });

  it("paginates the filtered Finance work queue at 25 rows", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = Array.from({ length: 26 }, (_, index) => ({
      ...tenantInvoice(),
      id: `invoice-${index + 1}`,
      invoiceNumber: `INV-PAGE-${String(index + 1).padStart(2, "0")}`,
      lines: [
        {
          ...tenantInvoice().lines[0],
          id: `line-${index + 1}`,
        },
      ],
    }));
    navigation.searchParams = new URLSearchParams("page=2");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const rows = within(
      screen.getByRole("region", { name: "Finance records" }),
    ).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(screen.getByText(/INV-PAGE-26/)).not.toBeNull();
    expect(screen.getByText(/Showing/).textContent).toBe(
      "Showing 26-26 of 26",
    );
    expect(screen.getByText("Page 2 of 2")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/finance?view=items");
  });

  it("resets Finance work pagination when the queue filter changes", async () => {
    const user = userEvent.setup();
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [tenantInvoice()];
    navigation.searchParams = new URLSearchParams("page=2");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    await user.click(
      screen.getByRole("combobox", { name: "Filter work queue" }),
    );
    await user.click(
      screen.getByRole("option", { name: "Tenant payments" }),
    );

    expect(navigation.replace).toHaveBeenCalledWith("/finance?view=items", {
      scroll: false,
    });
  });

  it("keeps queue actions compact and promotes only work that needs attention", () => {
    const input = data();
    input.tenantInvoices = [{ ...tenantInvoice(), dueDate: "2028-09-05" }];
    input.ownerInvoices = [
      {
        balanceDue: 200,
        dueDate: "2028-09-16",
        id: "owner-invoice-actions",
        invoiceNumber: "OWNER-ACTIONS",
        ownerLabel: "Sokha Owner",
        ownerPersonId: "person-owner",
        paidByOwner: 0,
        paidFromHeldCash: 0,
        paymentStatus: "unpaid",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        totalAmount: 200,
      },
    ];
    input.rentGenerationExceptions = [
      {
        attemptCount: 2,
        billingPeriodStart: "2026-09-01",
        code: "billing_recipient_invalid",
        id: "exception-actions",
        lastAttemptAt: "2026-09-01T01:00:00Z",
        leaseId: "lease-1",
        message: "Select an active billing recipient for the lease.",
        propertyId: "property-1",
      },
    ];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({
          canConfigureRent: true,
          canRetryCurrentRent: true,
        })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const workSurface = screen.getByRole("region", { name: "Finance records" });
    const actions = [
      {
        action: within(workSurface).getByRole("button", { name: "Set up" }),
        variant: "outline",
      },
      {
        action: within(workSurface).getByRole("button", {
          name: "Generate missing rent for Sep 2026",
        }),
        variant: "default",
      },
      {
        action: within(workSurface).getByRole("link", {
          name: "Review tenant payment",
        }),
        variant: "outline",
      },
      {
        action: within(workSurface).getByRole("link", {
          name: "Review owner account",
        }),
        variant: "outline",
      },
    ];

    for (const { action, variant } of actions) {
      expect(action.getAttribute("data-variant")).toBe(variant);
      expect(action.getAttribute("data-size")).toBe("sm");
      if (variant === "outline") expect(action.className).toContain("border");
    }
  });

  it("keeps portfolio review free of transaction creation actions", () => {
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Record tenant payment" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Bill tenant" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Review tenant payment" }),
    ).not.toBeNull();
  });

  it.each([true, false])("shows expiry review without amount or generation, lease access=%s", canViewLeases => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-15T05:00:00Z"));
    const input = data();
    input.leases[0].billing = null;
    input.rentGenerationExceptions = [{
      attemptCount: 5, billingPeriodStart: "2026-09-01", code: "billing_setup_missing",
      id: "expired", lastAttemptAt: "2026-09-15T01:00:00Z", leaseId: "lease-1",
      message: "Review billing setup", propertyId: "property-1", expiredTermEndDate: "2026-08-31",
    }];
    navigation.searchParams.set("view", "items");
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canConfigureRent: true, canRetryCurrentRent: true })}
      canViewLeases={canViewLeases} organizationName="IPS" view="work" />);
    const row = screen.getByText("Review lease renewal or move-out").closest("tr")!;
    const details = row.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toContain("Term ended");
    expect(details.textContent).toContain("Confirm renewal or move-out before billing Sep 2026.");
    expect(within(row).getAllByRole("cell")[2].textContent).toBe("—");
    expect(screen.queryByRole("button", { name: /Generate missing rent/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    if (canViewLeases) expect(screen.getByRole("link", { name: "Review lease" }).getAttribute("href")).toBe("/leases/lease-1");
    else {
      expect(screen.queryByRole("link", { name: "Review lease" })).toBeNull();
      expect(screen.getByText("Ask a lease administrator to review")).not.toBeNull();
    }
    vi.useRealTimers();
  });

  it("opens lease billing for missing setup and shows the property when the lease is absent from the work list", () => {
    const input = data();
    input.leases = [];
    input.propertyOptions = [{ id: "property-1", label: "Riverside" }];
    input.rentGenerationExceptions = [{
      attemptCount: 23, billingPeriodStart: "2026-10-01", code: "billing_setup_missing",
      id: "needs-setup", lastAttemptAt: "2026-10-26", leaseId: "lease-1",
      message: "Complete lease billing setup.", propertyId: "property-1",
    }];
    navigation.searchParams.set("view", "items");
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRetryCurrentRent: true })}
      canViewLeases organizationName="IPS" view="work" />);
    const row = within(screen.getByText("Review rent billing setup").closest("tr")!);
    expect(row.getByText("Riverside")).not.toBeNull();
    expect(row.getByRole("link", { name: "Review lease billing" }).getAttribute("href")).toBe("/leases/lease-1?section=rent");
    expect(row.queryByRole("button", { name: /generate/i })).toBeNull();
  });

  it("keeps current renewal setup visible alongside an expired historical month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-15T05:00:00Z"));
    const input = data();
    input.leases[0].billing = null;
    input.rentGenerationExceptions = [{
      attemptCount: 5, billingPeriodStart: "2026-09-01", code: "billing_setup_missing",
      id: "expired", lastAttemptAt: "2026-09-15T01:00:00Z", leaseId: "lease-1",
      message: "Review billing setup", propertyId: "property-1", expiredTermEndDate: "2026-08-31",
    }];
    navigation.searchParams.set("view", "items");
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canConfigureRent: true, canRetryCurrentRent: true })}
      canViewLeases organizationName="IPS" view="work" />);
    expect(screen.getByRole("button", { name: "Set up" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "Review lease" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Generate missing rent/ })).toBeNull();
    vi.useRealTimers();
  });

  it.each([true, false])("replaces retired policy instructions with current lease guidance, billing ready=%s", ready => {
    const input = data();
    input.leases[0].billing = ready ? billing() : null;
    input.rentGenerationExceptions = [{ attemptCount: 2, billingPeriodStart: "2026-09-01", code: "rent_policy_missing", id: "legacy-policy", lastAttemptAt: "2026-09-01", leaseId: "lease-1", message: "Approve the monthly rent policy for this organization.", propertyId: "property-1" }];
    navigation.searchParams.set("view", "items");
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRetryCurrentRent: true })} canViewLeases organizationName="IPS" view="work" />);
    expect(screen.getByRole("link", { name: "Review lease billing" }).getAttribute("href")).toBe("/leases/lease-1?section=rent");
    expect(screen.getByText("Approve the monthly rent policy for this organization.").closest("details")).not.toBeNull();
    if (ready) {
      expect(screen.getByText(/Recheck this earlier exception against the current lease billing rules/)).not.toBeNull();
      expect(screen.getByRole("button", { name: "Recheck and generate missing rent for Sep 2026" })).not.toBeNull();
    } else {
      expect(screen.getByText(/Set up the lease billing rules before rechecking/)).not.toBeNull();
      expect(screen.queryByRole("button", { name: /Recheck and generate/ })).toBeNull();
    }
  });

  it("shows automatic-rent exceptions without restoring a manual invoice path", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.rentGenerationExceptions = [
      {
        attemptCount: 2,
        billingPeriodStart: "2026-09-01",
        code: "billing_recipient_invalid",
        id: "exception-1",
        lastAttemptAt: "2026-09-01T01:00:00Z",
        leaseId: "lease-1",
        message: "Select an active billing recipient for the lease.",
        propertyId: "property-1",
      },
    ];

    navigation.searchParams.set("view", "items");
    const readOnly = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        canConfigureRent={false}
        canRecoverRent={false}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(screen.getByText("Rent generation needs attention")).not.toBeNull();
    expect(
      screen.getByText("Select an active billing recipient for the lease."),
    ).not.toBeNull();
    expect(screen.getByText("Sep 2026")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
    expect(screen.queryByText("Create rent invoice")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
    readOnly.unmount();

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        canConfigureRent={false}
        canRecoverRent={false}
        canRetryCurrentRent
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Generate missing rent for Sep 2026",
      }),
    ).not.toBeNull();
  });

  it("shows the lease month alongside the charge and leaves proration details in the invoice", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.billingPeriodStart = "2026-08-01";
    invoice.generationSource = "scheduled";
    invoice.isProrated = true;
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        canConfigureRent={false}
        canRecoverRent={false}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.queryByText("Generated automatically")).toBeNull();
    expect(screen.getByText("Rent").parentElement?.textContent).toBe("Rent · August 2026");
    expect(screen.queryByText("Prorated")).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: "View invoice INV-202608-001",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Invoice details" });
    expect(
      within(dialog).getByRole("heading", { name: "Charges" }),
    ).not.toBeNull();
    expect(within(dialog).getByText("Rent")).not.toBeNull();
    expect(within(dialog).getAllByText("USD 640.00").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("August 2026")).not.toBeNull();
    expect(within(dialog).getByText("Prorated")).not.toBeNull();
    expect(
      within(dialog)
        .getByRole("link", { name: "Open Property finance" })
        .getAttribute("href"),
    ).toBe("/properties/property-1/finance?view=rent");
    expect(
      within(dialog)
        .getByRole("link", { name: "Open Unit finance" })
        .getAttribute("href"),
    ).toBe("/units/unit-1/finance?view=rent");
    expect(screen.queryByText(/journal|month close|uuid/i)).toBeNull();
  });

  it.each([true, false])("gates invoice property drilldowns by property access (%s)", async (canViewPropertyRecords) => {
    const user = userEvent.setup(); const input = data();
    input.tenantInvoices = [tenantInvoice()];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })} canViewPropertyRecords={canViewPropertyRecords} organizationName="IPS" view="rent" />);
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    const dialog = screen.getByRole("dialog", { name: "Invoice details" });
    expect(Boolean(within(dialog).queryByRole("link", { name: "Open Property finance" }))).toBe(canViewPropertyRecords);
    expect(Boolean(within(dialog).queryByRole("link", { name: "Open Unit finance" }))).toBe(canViewPropertyRecords);
  });

  it("keeps record links in invoice context and removes the duplicate Close action", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );

    const dialog = screen.getByRole("dialog", { name: "Invoice details" });
    expect(within(dialog).getByText("Records")).not.toBeNull();
    expect(
      within(dialog).getByRole("link", { name: "Open Property finance" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("link", { name: "Open Unit finance" }),
    ).not.toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Record payment" }),
    ).not.toBeNull();
  });

  it("focuses the setup handoff on the exact lease and its first payment", async () => {
    const user = userEvent.setup();
    const input = data();
    const focused = tenantInvoice();
    focused.invoiceNumber = "INV-FOCUSED";
    focused.recipientLabel = "Focused Tenant";
    const unrelated = tenantInvoice();
    unrelated.id = "invoice-2";
    unrelated.invoiceNumber = "INV-UNRELATED";
    unrelated.leaseId = "lease-2";
    unrelated.recipientLabel = "Other Tenant";
    input.tenantInvoices = [focused, unrelated];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        initialRentLeaseId="lease-1"
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.getByText("INV-FOCUSED")).not.toBeNull();
    expect(screen.queryByText("INV-UNRELATED")).toBeNull();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Rent and charges · Dara Tenant",
      }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Recover missed month" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Bill tenant" }),
    ).toBeNull();
    expect(screen.getByText("INV-FOCUSED").closest("tbody")?.rows).toHaveLength(1);

    await user.click(
      screen.getByRole("button", { name: "Record tenant payment" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Confirm owner collection" });
    expect(await within(dialog).findByText("INV-FOCUSED")).not.toBeNull();
    expect(within(dialog).queryByText("INV-UNRELATED")).toBeNull();
  });

  it("asks which month to pay when a lease has two open invoices with the same due date", async () => {
    const user = userEvent.setup();
    const november = { ...tenantInvoice(), billingPeriodStart: "2026-11-01", dueDate: "2026-11-26", invoiceNumber: "INV-NOV", collectionRoute: "through_ips" as const };
    const october = { ...november, id: "invoice-october", invoiceNumber: "INV-OCT", billingPeriodStart: "2026-10-01" };
    const unrelated = { ...october, id: "other-invoice", leaseId: "other-lease", invoiceNumber: "INV-OTHER" };
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canRecordPayments: true })} initialRentLeaseId={november.leaseId}
      organizationName="Pilot" tenantInvoices={[november, unrelated, october]} view="rent" />);
    await user.click(screen.getByRole("button", { name: "Record tenant payment" }));
    const chooser = screen.getByRole("dialog");
    expect(within(chooser).queryByText(/INV-OTHER/)).toBeNull();
    await user.type(within(chooser).getByRole("searchbox", { name: "Search open invoices" }), "Oct 2026");
    expect(within(chooser).queryByRole("button", { name: /INV-NOV/ })).toBeNull();
    await user.click(within(chooser).getByRole("button", { name: /INV-OCT/ }));
    const payment = screen.getByRole("dialog");
    expect(await within(payment).findByText("October 2026")).toBeTruthy();
    expect(within(payment).getByText(november.unitLabel)).toBeTruthy();
    expect(valueOfNamedInput(within(payment).getByRole("button", { name: "Record payment" }).closest("form")!, "invoiceId")).toBe(october.id);
  });

  it("returns from a discarded payment draft to its invoice and filtered source report", async () => {
    const user = userEvent.setup();
    const invoice = { ...tenantInvoice(), collectionRoute: "through_ips" as const };
    const report = "/reports/unit-profit-loss?month=2026-08&unitId=unit-1";
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canRecordPayments: true })} organizationName="Pilot"
      reportReturnHref={report} tenantInvoices={[invoice]} view="rent" />);
    await user.click(screen.getByRole("button", { name: `View invoice ${invoice.invoiceNumber}` }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
    const payment = screen.getByRole("dialog");
    await user.type(await within(payment).findByRole("textbox", { name: "Reference (optional)" }), "unsaved");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    const details = await screen.findByRole("dialog", { name: "Invoice details" });
    expect(within(details).getByText(invoice.invoiceNumber)).toBeTruthy();
    expect(within(details).getByRole("link", { name: "Return to report and recheck" }).getAttribute("href")).toBe(report);
    expect(financeActionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
  });

  it("offers manual billing when the rent register is empty without promising automatic generation", () => {
    const input = data();
    input.tenantInvoices = [];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })}
      organizationName="Pilot" view="rent" />);
    expect(screen.getByText("No rent invoices")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", false);
    expect(screen.getByText("Use Bill tenant to create a charge for a lease and billing month.")).not.toBeNull();
    expect(screen.queryByText(/generated automatically/)).toBeNull();
  });

  it("offers current-month rent generation only in an open manual-billing session", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const input = data(); input.tenantInvoices = [];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })} financialGeneration={1}
        organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    expect(screen.getByText("Use Generate rent invoice to create this month’s rent from the lease terms.")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Generate rent invoice" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    const form = within(dialog).getByRole("button", { name: "Generate selected month" }).closest("form")!;
    expect(new FormData(form).get("__financialGeneration")).toBe("1");
    expect(new FormData(form).get("billingPeriod")).toBe("current");
    expect(within(dialog).queryByRole("button", { name: "Billing month" })).toBeNull();
    expect(within(dialog).getByText(/A Super Admin can generate earlier months/)).not.toBeNull();
  });

  it("pins the first manual rent invoice to the lease from the payment handoff", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const input = data(); input.tenantInvoices = [];
    input.leases = [input.leases[0], { ...input.leases[0], id: "lease-2", propertyId: "property-2", propertyLabel: "Other Property", unitId: "unit-2", unitLabel: "Other Unit", tenantLabel: "Other Tenant" }];
    input.propertyOptions.push({ id: "property-2", label: "Other Property" });
    input.unitOptions.push({ id: "unit-2", label: "Other Unit", propertyId: "property-2" });
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })}
        initialRentLeaseId="lease-1" financialGeneration={1} organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    expect(screen.queryByRole("region", { name: "Units for rent" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Generate rent invoice" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    const form = within(dialog).getByRole("button", { name: "Generate selected month" }).closest("form")!;
    expect(new FormData(form).get("leaseId")).toBe("lease-1");
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(within(dialog).queryByText(/Other Tenant/)).toBeNull();
  });

  it("keeps current-month intent when changing leases with different billing calendars", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const input = data(); input.tenantInvoices = [];
    const firstLease = input.leases[0];
    input.leases = [
      { ...firstLease, billing: { ...firstLease.billing!, rentCalculationTimezone: "Asia/Phnom_Penh" } },
      { ...firstLease, id: "lease-2", tenantLabel: "Other Tenant", billing: { ...firstLease.billing!, rentCalculationTimezone: "America/Los_Angeles" } },
    ];
    input.currentRentStatuses = [{ leaseId: "lease-2", status: "missing", billingPeriodStart: "2026-01-01" }];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true, canRecoverRent: true })}
        financialGeneration={1} organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    await user.click(screen.getByRole("button", { name: "Generate rent invoice" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    const form = within(dialog).getByRole("button", { name: "Generate selected month" }).closest("form")!;
    expect(new FormData(form).get("billingPeriod")).toBe("current");
    expect(within(dialog).getByRole("button", { name: "Generate selected month" })).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("combobox"));
    const search = screen.getByRole("combobox", { name: /search lease/i });
    await user.type(search, "other ten");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.click(screen.getByRole("option", { name: /Other Tenant/ }));
    expect(new FormData(form).get("leaseId")).toBe("lease-2");
    expect(new FormData(form).get("billingPeriod")).toBe("current");
    expect(within(dialog).getByText("Current billing month for the selected lease.")).not.toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "Choose an earlier month" }));
    expect(new FormData(form).get("billingPeriod")).toBe("2025-12");
    await user.click(within(dialog).getByRole("button", { name: "Billing month" }));
    expect(screen.getByRole("button", { name: "Next year" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Dec 2025" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Choose an earlier month" }));
    expect(new FormData(form).get("billingPeriod")).toBe("current");
  });

  it("lists all units, filters rent to generate, and opens only the chosen unit's form", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    navigation.pathname = "/rent-income";
    const user = userEvent.setup();
    const input = data();
    input.unitOptions.push({ id: "unit-2", label: "HOME — Unit 02", propertyId: "property-1" });
    input.unitOptions.push({ id: "unit-3", label: "HOME — Unit 03", propertyId: "property-1" });
    input.leases.push({ ...input.leases[0], id: "lease-2", unitId: "unit-2", unitLabel: "HOME — Unit 02", tenantLabel: "Second Tenant" });
    input.currentRentStatuses = [
      { leaseId: "lease-1", billingPeriodStart: "2026-10-01", status: "posted", invoiceId: "00000000-0000-4000-8000-000000000099" },
      { leaseId: "lease-2", billingPeriodStart: "2026-10-01", status: "missing" },
    ];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })}
        financialGeneration={1} organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    await user.click(screen.getByRole("tab", { name: "Units for rent" }));
    const list = screen.getByRole("region", { name: "Units for rent" });
    expect(within(list).getByText("HOME — Unit 03")).not.toBeNull();
    expect(within(list).getByText(/No current lease/)).not.toBeNull();
    expect(within(list).getByText(/Dara Tenant: Rent posted/)).not.toBeNull();
    expect(within(list).queryByRole("button", { name: "Generate rent invoice for HOME — Unit 01" })).toBeNull();
    expect(within(list).getByRole("link", { name: "View Dara Tenant's invoice" }).getAttribute("href"))
      .toBe("/rent-income?unitRentStatus=all&invoiceId=00000000-0000-4000-8000-000000000099");
    const status = within(list).getByRole("combobox", { name: "Unit rent status" });
    await user.selectOptions(status, "missing");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("HOME — Unit 02")).not.toBeNull();
    await user.selectOptions(status, "all");
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    await user.type(within(list).getByRole("searchbox", { name: "Search units for rent" }), "unit 02");
    expect(within(list).queryByText("HOME — Unit 01")).toBeNull();
    await user.click(within(list).getByRole("button", { name: "Generate rent invoice for HOME — Unit 02" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    const form = within(dialog).getByRole("button", { name: "Generate selected month" }).closest("form")!;
    expect(new FormData(form).get("leaseId")).toBe("lease-2");
    expect(new FormData(form).get("billingPeriod")).toBe("current");
    expect(within(dialog).queryByRole("combobox", { name: "Lease" })).toBeNull();
  });

  it("limits the property-filtered unit list without narrowing the general lease selector", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const input = data();
    input.propertyOptions.push({ id: "property-2", label: "Other Property" });
    input.unitOptions.push({ id: "unit-2", label: "Other Unit", propertyId: "property-2" });
    input.leases.push({ ...input.leases[0], id: "lease-2", propertyId: "property-2", propertyLabel: "Other Property",
      unitId: "unit-2", unitLabel: "Other Unit", tenantLabel: "Other Tenant" });
    input.currentRentStatuses = [
      { leaseId: "lease-1", billingPeriodStart: "2026-10-01", status: "missing" },
      { leaseId: "lease-2", billingPeriodStart: "2026-10-01", status: "missing" },
    ];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })}
        financialGeneration={1} organizationName="Pilot" selectedPropertyId="property-1" view="rent" />
    </FinancialWriteProvider>);
    await user.click(screen.getByRole("tab", { name: "Units for rent" }));
    const list = screen.getByRole("region", { name: "Units for rent" });
    expect(within(list).getByText("HOME — Unit 01")).not.toBeNull();
    expect(within(list).queryByText("Other Unit")).toBeNull();
    expect(within(list).queryByRole("button", { name: "Generate rent invoice for Other Unit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Generate rent invoice" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    await user.click(within(dialog).getByRole("combobox", { name: "Lease" }));
    expect(screen.getByRole("option", { name: /Other Tenant/ })).not.toBeNull();
  });

  it("asks for the lease when a unit has multiple current leases and includes whole-property leases", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const input = data();
    input.leases.push({ ...input.leases[0], id: "lease-2", tenantLabel: "Second Tenant" });
    input.leases.push({ ...input.leases[0], id: "lease-whole", unitId: null, unitLabel: "No unit", tenantLabel: "Whole Tenant" });
    input.currentRentStatuses = [
      { leaseId: "lease-1", billingPeriodStart: "2026-10-01", status: "missing" },
      { leaseId: "lease-2", billingPeriodStart: "2026-10-01", status: "missing" },
      { leaseId: "lease-whole", billingPeriodStart: "2026-10-01", status: "missing" },
    ];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })}
        financialGeneration={1} organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    await user.click(screen.getByRole("tab", { name: "Units for rent" }));
    const list = screen.getByRole("region", { name: "Units for rent" });
    expect(within(list).getByText("Whole property")).not.toBeNull();
    await user.click(within(list).getByRole("button", { name: "Generate rent invoice for HOME — Unit 01" }));
    const dialog = screen.getByRole("dialog", { name: "Generate rent invoice" });
    expect(within(dialog).getByRole("combobox", { name: "Lease" })).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Generate selected month" })).toHaveProperty("disabled", true);
    expect(within(dialog).queryByText("Whole Tenant")).toBeNull();
  });

  it("searches units beyond the initial visible list without using invoice results", async () => {
    const user = userEvent.setup();
    const input = data();
    input.unitOptions = Array.from({ length: 50 }, (_, index) => ({
      id: `unit-${index + 1}`,
      label: `HOME — Unit ${String(index + 1).padStart(2, "0")}`,
      propertyId: "property-1",
    }));
    input.tenantInvoices = [];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })}
      organizationName="Pilot" view="rent" />);
    await user.click(screen.getByRole("tab", { name: "Units for rent" }));
    const list = screen.getByRole("region", { name: "Units for rent" });
    expect(within(list).getByText(/Showing 40 of 50/)).toBeTruthy();
    expect(within(list).getAllByRole("listitem")).toHaveLength(40);
    await user.type(within(list).getByRole("searchbox", { name: "Search units for rent" }), "unit 50");
    expect(within(list).getByText("HOME — Unit 50")).not.toBeNull();
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText(/Showing 1 of 1/)).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Invoices" }));
    expect(screen.getByText("No rent invoices")).not.toBeNull();
  });

  it.each([true, false])("filters units needing setup and respects lease access (%s)", async (canViewLeases) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    navigation.pathname = "/rent-income";
    navigation.searchParams = new URLSearchParams("unitRentStatus=all");
    const input = data();
    input.unitOptions.push(
      { id: "unit-2", label: "HOME — Unit 02", propertyId: "property-1" },
      { id: "unit-3", label: "HOME — Unit 03", propertyId: "property-1" },
      { id: "unit-4", label: "HOME — Unit 04", propertyId: "property-1" },
    );
    input.leases.push(
      { ...input.leases[0], id: "lease-2", unitId: "unit-2", unitLabel: "HOME — Unit 02", tenantLabel: "Second Tenant" },
      { ...input.leases[0], id: "lease-3", unitId: "unit-3", unitLabel: "HOME — Unit 03", tenantLabel: "Third Tenant" },
    );
    input.currentRentStatuses = [
      { leaseId: "lease-1", billingPeriodStart: "2026-10-01", status: "voided", invoiceId: "00000000-0000-4000-8000-000000000099" },
      { leaseId: "lease-2", billingPeriodStart: null, status: "setup_needed" },
      { leaseId: "lease-termless", billingPeriodStart: "2026-10-01", status: "setup_needed" },
    ];
    input.rentUnitTargets = [
      ...input.leases.map(lease => ({ id: lease.id, propertyId: lease.propertyId, unitId: lease.unitId, tenantLabel: lease.tenantLabel })),
      { id: "lease-termless", propertyId: "property-1", unitId: "unit-4", tenantLabel: "Termless Tenant" },
    ];
    render(<FinancialWriteProvider organizationId="org" context={{ generation: 1, status: "open", financial_start_date: "2026-10-01", enforced: true, automatic_rent_enabled: false }}>
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canRetryCurrentRent: true })} canViewLeases={canViewLeases}
        financialGeneration={1} organizationName="Pilot" view="rent" />
    </FinancialWriteProvider>);
    expect(screen.getByRole("tab", { name: "Units for rent" }).getAttribute("aria-selected")).toBe("true");
    const list = screen.getByRole("region", { name: "Units for rent" });
    expect(within(list).getByText(/Dara Tenant: Voided · review invoice/)).not.toBeNull();
    expect(within(list).getByText(/Second Tenant: Billing setup needed/)).not.toBeNull();
    expect(within(list).getByText(/Third Tenant: Rent status unavailable/)).not.toBeNull();
    expect(within(list).getByText(/Termless Tenant: Billing setup needed/)).not.toBeNull();
    expect(within(list).queryByRole("button", { name: /Generate rent invoice for/ })).toBeNull();
    expect(within(list).getByRole("link", { name: "View Dara Tenant's invoice" })).not.toBeNull();
    await user.selectOptions(within(list).getByRole("combobox", { name: "Unit rent status" }), "setup_needed");
    expect(within(list).getByText("Review the lease terms and billing rule for each unit.")).toBeTruthy();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByText(/Third Tenant/)).toBeNull();
    expect(within(list).getByText("Check the signed lease for Termless Tenant. No confirmed term is available.")).toBeTruthy();
    expect(within(list).queryByRole("link", { name: "Review Termless Tenant's lease" })).toBeNull();
    const leaseLink = within(list).queryByRole("link", { name: "Review Second Tenant's lease" });
    if (canViewLeases) {
      expect(leaseLink?.getAttribute("href")).toContain("returnTo=%2Frent-income%3FunitRentStatus%3Dsetup_needed");
    } else {
      expect(leaseLink).toBeNull();
    }
  });

  it("keeps manual tenant charges behind payment-recording authority", async () => {
    const user = userEvent.setup();
    const input = data();

    const leaseTermsOnly = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Bill tenant" }),
    ).toBeNull();
    leaseTermsOnly.unmount();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Bill tenant" }));
    const dialog = screen.getByRole("dialog", { name: "Bill tenant" });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="leaseId"]')?.value,
    ).toBe("");
    expect(
      within(dialog).getByRole("combobox", { name: "Category" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Billing month" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("combobox", { name: "Due date" }),
    ).not.toBeNull();
    const amount = within(dialog).getByLabelText("Amount");
    expect(amount.getAttribute("placeholder")).toBe("0.00");
    expect(amount.className).toContain("text-lg");
    await user.click(
      within(dialog).getByRole("combobox", { name: "Category" }),
    );
    expect(screen.queryByText("Manual rent")).toBeNull();
    expect(screen.getAllByText("Rental income").length).toBeGreaterThan(0);
  });

  it("starts tenant billing without an arbitrary category and offers Cancel", async () => {
    const user = userEvent.setup();

    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Bill tenant" }));
    const dialog = screen.getByRole("dialog", { name: "Bill tenant" });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="categoryAccountId"]')?.value,
    ).toBe("account-income-rent");
    expect(within(dialog).getAllByText("Rental income").length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Bill tenant" })).toBeNull();
  });

  it("distinguishes overdue rent from a payment completed after its due date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-11T05:00:00Z"));

    try {
      const input = data();
      const overdue = tenantInvoice();
      overdue.id = "invoice-overdue";
      overdue.invoiceNumber = "INV-OVERDUE";
      overdue.dueDate = "2026-08-05";
      overdue.paymentStatus = "unpaid";

      const paidLate = tenantInvoice();
      paidLate.id = "invoice-paid-late";
      paidLate.invoiceNumber = "INV-PAID-LATE";
      paidLate.balanceDue = 0;
      paidLate.dueDate = "2026-08-05";
      paidLate.paidThroughIps = 640;
      paidLate.paymentStatus = "paid";
      paidLate.settlements = [
        {
          amount: 640,
          date: "2026-08-09",
          id: "payment-late",
          isReversed: false,
          reference: "Bank receipt",
          receipt: {
            artifactId: null,
            href: null,
            publicationStatus: "not_published",
            publishedAt: null,
          },
          receiptNumber: null,
          reversalReason: null,
          route: "through_ips",
        },
      ];
      const partialOverdue = tenantInvoice();
      partialOverdue.id = "invoice-partial-overdue";
      partialOverdue.invoiceNumber = "INV-PARTIAL-OVERDUE";
      partialOverdue.balanceDue = 25;
      partialOverdue.dueDate = "2026-08-05";
      partialOverdue.paidThroughIps = 615;
      partialOverdue.paymentStatus = "partly_paid";
      input.tenantInvoices = [overdue, partialOverdue, paidLate];

      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="rent"
        />,
      );

      const overdueRow = screen.getByText("INV-OVERDUE").closest("tr");
      const paidLateRow = screen.getByText("INV-PAID-LATE").closest("tr");
      const partialOverdueRow = screen
        .getByText("INV-PARTIAL-OVERDUE")
        .closest("tr");
      expect(overdueRow).not.toBeNull();
      expect(paidLateRow).not.toBeNull();
      expect(partialOverdueRow).not.toBeNull();
      expect(within(overdueRow!).getByText("Overdue")).not.toBeNull();
      expect(
        within(partialOverdueRow!).getByText("Partly paid · overdue"),
      ).not.toBeNull();
      expect(within(paidLateRow!).getByText("Paid late")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not expose missing-rent recovery as a permanent rent action", () => {
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canRecoverRent: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(
      screen.queryByRole("button", { name: /generate missing rent/i }),
    ).toBeNull();
  });

  it("keeps the active lease selected when adding a charge from unit finance", async () => {
    const user = userEvent.setup();
    const input = data();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        scope={{
          id: "unit-1",
          kind: "unit",
          label: "Unit 01",
          propertyId: "property-1",
          propertyLabel: "HOME — Riverside Home",
        }}
        view="rent"
      />,
    );

    expect(
      screen.queryByRole("navigation", { name: "Setup progress" }),
    ).toBeNull();

    await user.click(screen.getByRole("button", { name: "Bill tenant" }));
    const dialog = screen.getByRole("dialog", { name: "Bill tenant" });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="leaseId"]')?.value,
    ).toBe("lease-1");
    expect(
      within(dialog).queryByRole("combobox", { name: "Lease" }),
    ).toBeNull();
    expect(within(dialog).queryByText("HOME — Riverside Home")).toBeNull();
    expect(within(dialog).queryByText("Unit 01")).toBeNull();
    expect(within(dialog).getByText("Dara Tenant")).not.toBeNull();
  });

  it("binds the only active lease when adding a charge from property finance", async () => {
    const user = userEvent.setup();

    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        scope={{
          id: "property-1",
          kind: "property",
          label: "HOME — Riverside Home",
          propertyId: "property-1",
          propertyLabel: "HOME — Riverside Home",
        }}
        view="rent"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Bill tenant" }));
    const dialog = screen.getByRole("dialog", { name: "Bill tenant" });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="leaseId"]')?.value,
    ).toBe("lease-1");
    expect(
      within(dialog).queryByRole("combobox", { name: "Lease" }),
    ).toBeNull();
    expect(within(dialog).queryByText("HOME — Riverside Home")).toBeNull();
    expect(
      within(dialog).getByText("Dara Tenant · HOME — Unit 01"),
    ).not.toBeNull();
  });

  it("does not offer payment recording when the scoped invoices are settled", () => {
    const input = data();
    input.tenantInvoices = [
      {
        ...tenantInvoice(),
        balanceDue: 0,
        paidThroughIps: 640,
        paymentStatus: "paid",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        scope={{
          id: "unit-1",
          kind: "unit",
          label: "Unit 01",
          propertyId: "property-1",
          propertyLabel: "HOME — Riverside Home",
        }}
        view="rent"
      />,
    );

    const payment = screen.getByRole("button", {
      name: "Record tenant payment",
    });
    expect(payment).toHaveProperty("disabled", true);
    expect(screen.getByText("No open tenant invoices")).not.toBeNull();
  });

  it("states the paid amount instead of leading a settled invoice with zero", () => {
    const props = data();
    props.tenantInvoices = [
      {
        ...tenantInvoice(),
        balanceDue: 0,
        paidThroughIps: 785,
        paymentStatus: "paid",
        totalAmount: 785,
      },
    ];

    render(
      <FinanceOperationsScreen
        {...props}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.getByText("Paid USD 785.00")).not.toBeNull();
    expect(screen.queryByText("of USD 785.00")).toBeNull();
  });

  it("opens lease billing as one compact prefilled form", async () => {
    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const financeNavigation = screen.getByRole("navigation", {
      name: "Finance workspace",
    });
    expect(
      within(financeNavigation)
        .getByRole("link", { name: "Portfolio review" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByText("Set up lease billing")).not.toBeNull();
    expect(screen.queryByText("Approve")).toBeNull();
    expect(screen.queryByText("Post")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await screen.findByRole("button", { name: "Save billing rules" });
    expect(
      screen.getByRole("dialog", { name: "Set up lease billing" }),
    ).not.toBeNull();
    expect(screen.getByText("Sokha Owner")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Close drawer" })).not.toBeNull();
    expect(screen.queryByLabelText("Step 1 of 4: Property & owner")).toBeNull();
    expect(
      screen.getByRole("combobox", { name: "Bill to" }).textContent,
    ).toContain("Individual tenant");
    expect(
      screen.getByRole("combobox", { name: "Recipient" }).textContent,
    ).toContain("Dara Tenant");
    expect(screen.queryByLabelText("Billing effective date")).toBeNull();
    expect(screen.getByText("Begins on the lease start date.")).not.toBeNull();
    expect(
      screen.getByRole("region", { name: "Rent preview" }),
    ).not.toBeNull();
    expect(screen.queryByText("Advanced billing rules")).toBeNull();
    expect(screen.queryByText("Calculation timezone")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save billing rules" }),
    ).not.toBeNull();
  });

  it("previews finance billing from the full lease boundary schedule", async () => {
    const input = data();
    Object.assign(input.leases[0]!, {
      billingPreview: {
        endDate: "2026-08-20",
        finalMonthRent: 1000,
        firstMonthRent: 1000,
        startDate: "2026-01-15",
      },
      endDate: "2026-08-20",
      monthlyRent: 3100,
      startDate: "2026-08-10",
    });

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await screen.findByRole("button", { name: "Save billing rules" });
    const dialog = screen.getByRole("dialog", { name: "Set up lease billing" });
    const preview = within(dialog).getByRole("region", { name: "Rent preview" });
    expect(within(preview).getByText(/First month/)).not.toBeNull();
    expect(within(preview).getByText("USD 548.39")).not.toBeNull();
    expect(within(preview).getByText(/Final month/)).not.toBeNull();
    expect(within(preview).getByText("USD 645.16")).not.toBeNull();
    expect(within(preview).queryByText("Lease month")).toBeNull();
  });

  it("submits a legacy snapshot id as the repair token while showing missing authority", async () => {
    const input = data();
    input.leases[0]!.expectedCurrentBillingRuleId = "legacy-snapshot-rule";

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(screen.getByText("Set up lease billing")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await screen.findByRole("button", { name: "Save billing rules" });
    const dialog = screen.getByRole("dialog", { name: "Set up lease billing" });
    expect(
      dialog.querySelector<HTMLInputElement>(
        'input[name="expectedCurrentBillingRuleId"]',
      )?.value,
    ).toBe("legacy-snapshot-rule");
    expect(within(dialog).getByText("Begins on the lease start date.")).not.toBeNull();
  });

  it("keeps the Finance billing queue only as a repair shortcut for incomplete rules", () => {
    const input = data();
    input.leases[0]!.billing = {
      ...billing(),
      billingRecipientKind: null,
      billingRecipientPersonId: null,
      collectionRoute: null,
      managementFeeMode: null,
      managementFeeValue: null,
    };

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(screen.getByText("Repair lease billing")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Repair" })).not.toBeNull();
  });

  it("queues an unsupported legacy stop-before-end rule for repair", () => {
    const input = data();
    input.leases[0]!.billing = {
      ...billing(),
      chargeThroughLeaseEnd: false,
    };
    input.leases[0]!.expectedCurrentBillingRuleId = "legacy-false-rule";

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    expect(screen.getByText("Repair lease billing")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Repair" })).not.toBeNull();
  });

  it("repairs an incomplete company lease with the company tenant selected", async () => {
    const input = data();
    input.leases[0]!.tenantLabel = "Sokha Trading Co.";
    input.leases[0]!.tenantPersonId = "person-company";
    input.leases[0]!.billing = {
      ...billing(),
      billingRecipientKind: null,
      billingRecipientPersonId: null,
    };

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Repair" }));
    await screen.findByRole("button", { name: "Save billing rules" });
    const dialog = screen.getByRole("dialog", { name: "Repair lease billing" });
    expect(
      within(dialog).getByRole("combobox", { name: "Bill to" }).textContent,
    ).toContain("Company");
    expect(
      within(dialog).getByRole("combobox", { name: "Recipient" }).textContent,
    ).toContain("Sokha Trading Co.");
  });

  it("orders outstanding payment work by the oldest due date first", () => {
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [
      {
        ...tenantInvoice(),
        dueDate: "2026-08-20",
        id: "invoice-later",
        invoiceNumber: "INV-LATER",
      },
      {
        ...tenantInvoice(),
        dueDate: "2026-08-05",
        id: "invoice-overdue",
        invoiceNumber: "INV-OVERDUE",
      },
    ];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    const region = screen.getByRole("region", { name: "Finance records" });
    expect(region.textContent!.indexOf("INV-OVERDUE")).toBeLessThan(
      region.textContent!.indexOf("INV-LATER"),
    );
  });

  it("groups payment work by urgency and shows aging with consistent review actions", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T05:00:00Z"));

    try {
      const input = data();
      input.leases[0].billing = billing();
      input.ownerInvoices = [];
      input.tenantInvoices = [
        {
          ...tenantInvoice(),
          balanceDue: 150,
          dueDate: "2026-09-05",
          id: "invoice-upcoming",
          invoiceNumber: "INV-UPCOMING",
        },
        {
          ...tenantInvoice(),
          balanceDue: 300,
          dueDate: "2026-08-30",
          id: "invoice-overdue",
          invoiceNumber: "INV-OVERDUE",
        },
      ];

      navigation.searchParams.set("view", "items");
      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="work"
        />,
      );

      const summary = screen.getByLabelText("Finance work summary");
      expect(summary.textContent).toContain("2 open items");
      expect(summary.textContent).toContain("2 tenant payments");
      expect(summary.textContent).toContain("0 owner invoice payments");
      expect(screen.getByText("Overdue")).not.toBeNull();
      expect(screen.getByText("Upcoming")).not.toBeNull();

      const overdueRow = screen.getByText(/INV-OVERDUE/).closest("tr");
      const upcomingRow = screen.getByText(/INV-UPCOMING/).closest("tr");
      expect(overdueRow).not.toBeNull();
      expect(upcomingRow).not.toBeNull();
      expect(within(overdueRow!).getByText("3 days overdue")).not.toBeNull();
      expect(within(upcomingRow!).getByText("Due in 3 days")).not.toBeNull();
      expect(
        within(overdueRow!)
          .getByRole("link", { name: "Review tenant payment" })
          .getAttribute("data-variant"),
      ).toBe("outline");
      expect(
        within(upcomingRow!)
          .getByRole("link", { name: "Review tenant payment" })
          .getAttribute("data-variant"),
      ).toBe("outline");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets operators group the queue by work type and sort each group by amount", async () => {
    const user = userEvent.setup();
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [
      {
        ...tenantInvoice(),
        balanceDue: 100,
        id: "invoice-low",
        invoiceNumber: "INV-LOW",
      },
      {
        ...tenantInvoice(),
        balanceDue: 500,
        id: "invoice-high",
        invoiceNumber: "INV-HIGH",
      },
    ];
    input.ownerInvoices = [
      {
        balanceDue: 200,
        dueDate: "2026-08-10",
        id: "owner-invoice-grouped",
        invoiceNumber: "OWNER-GROUPED",
        ownerLabel: "Sokha Owner",
        ownerPersonId: "person-owner",
        paidByOwner: 0,
        paidFromHeldCash: 0,
        paymentStatus: "unpaid",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        totalAmount: 200,
      },
    ];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Group work queue" }));
    await user.click(screen.getByRole("option", { name: "Work type" }));
    await user.click(screen.getByRole("combobox", { name: "Sort work queue" }));
    await user.click(screen.getByRole("option", { name: "Amount: high to low" }));

    const region = screen.getByRole("region", { name: "Finance records" });
    expect(within(region).getByText("Tenant payments")).not.toBeNull();
    expect(within(region).getByText("Owner invoice payments")).not.toBeNull();
    expect(region.textContent!.indexOf("INV-HIGH")).toBeLessThan(
      region.textContent!.indexOf("INV-LOW"),
    );
  });

  it.each([
    {
      label: "property",
      scope: {
        id: "property-1",
        kind: "property" as const,
        label: "HOME — Riverside Home",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
      },
    },
    {
      label: "unit",
      scope: {
        id: "unit-1",
        kind: "unit" as const,
        label: "A-01",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
      },
    },
  ])("opens the invoice from the first column in the $label workspace", ({ scope }) => {
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    const { container } = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        scope={scope}
        view="rent"
      />,
    );

    const rentSurface = container.querySelector<HTMLElement>(
      '[data-slot="rent-invoices-surface"]',
    );
    const table = within(rentSurface!).getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
    const preview = within(table).getByRole("button", {
      name: `View invoice ${input.tenantInvoices[0].invoiceNumber}`,
    });
    expect(preview.className).toContain("h-8");
    expect(preview.className).toContain("w-8");
    expect(preview.closest("td")?.cellIndex).toBe(0);
  });

  it("filters the mixed work queue without losing the oldest-first order", async () => {
    const user = userEvent.setup();
    const input = data();
    input.leases[0].billing = billing();
    input.tenantInvoices = [tenantInvoice()];
    input.ownerInvoices = [
      {
        balanceDue: 200,
        dueDate: "2026-08-10",
        id: "owner-invoice-1",
        invoiceNumber: "OWNER-001",
        ownerLabel: "Sokha Owner",
        ownerPersonId: "person-owner",
        paidByOwner: 0,
        paidFromHeldCash: 0,
        paymentStatus: "unpaid",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        totalAmount: 200,
      },
    ];

    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    await user.click(
      screen.getByRole("combobox", { name: "Filter work queue" }),
    );
    await user.click(
      screen.getByRole("option", { name: "Owner invoice payments" }),
    );

    const region = screen.getByRole("region", { name: "Finance records" });
    expect(within(region).getByText("Owner invoice payment")).not.toBeNull();
    expect(within(region).queryByText("Tenant payment")).toBeNull();
  });

  it("keeps tenant context widest beside the invoice number", () => {
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    const { container } = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    const columns = Array.from(
      container.querySelectorAll('[data-slot="rent-invoices-surface"] col'),
    );
    expect(columns.map((column) => column.className)).toEqual([
      "w-[23%]",
      "w-[32%]",
      "w-[13%]",
      "w-[17%]",
      "w-[15%]",
    ]);
  });

  it("shows compact URL-backed rent filters and a named 32px preview target", () => {
    navigation.pathname = "/rent-income";
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.getByRole("textbox", { name: "Search rent invoices" })).not.toBeNull();
    expect(screen.getByText("Filters")).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Property" })).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Invoice status" })).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Due period" })).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Overdue at least" })).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Sort invoices" })).not.toBeNull();
    expect(screen.getByText(/Riverside Home.*Unit 01/)).not.toBeNull();
    expect(screen.getByText("Rent")).not.toBeNull();
    const preview = screen.getByRole("button", {
      name: "View invoice INV-202608-001",
    });
    expect(preview.className).toContain("h-8");
    expect(preview.className).toContain("w-8");
  });

  it("explains where recorded cash went when invoice filters match nothing", () => {
    navigation.pathname = "/rent-income";
    navigation.searchParams = new URLSearchParams("q=0009");
    const input = data();
    input.tenantInvoices = [tenantInvoice()];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="Sokha Property Services" view="rent" />);
    expect(screen.getByText(/Only tenant charges appear here/)).not.toBeNull();
    expect(screen.getByText(/cash already recorded as income is in Transactions/)).not.toBeNull();
  });

  it("applies rent search, property, status, aging, and sort from the URL", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T05:00:00Z"));
    try {
      navigation.pathname = "/rent-income";
      navigation.searchParams = new URLSearchParams(
        "q=tenant&property=property-1&status=open&due=overdue&overdueDays=7&sort=balance_desc",
      );
      const input = data();
      const higherBalance = tenantInvoice();
      higherBalance.id = "invoice-higher";
      higherBalance.invoiceNumber = "INV-HIGHER";
      higherBalance.recipientLabel = "Dara Tenant";
      higherBalance.dueDate = "2026-08-01";
      higherBalance.balanceDue = 500;
      higherBalance.paymentStatus = "unpaid";
      const lowerBalance = tenantInvoice();
      lowerBalance.id = "invoice-lower";
      lowerBalance.invoiceNumber = "INV-LOWER";
      lowerBalance.recipientLabel = "Lina Tenant";
      lowerBalance.dueDate = "2026-08-15";
      lowerBalance.balanceDue = 100;
      lowerBalance.paymentStatus = "partly_paid";
      const tooRecent = tenantInvoice();
      tooRecent.id = "invoice-recent";
      tooRecent.invoiceNumber = "INV-RECENT";
      tooRecent.recipientLabel = "Recent Tenant";
      tooRecent.dueDate = "2026-08-30";
      const otherProperty = tenantInvoice();
      otherProperty.id = "invoice-other-property";
      otherProperty.invoiceNumber = "INV-OTHER";
      otherProperty.recipientLabel = "Other Tenant";
      otherProperty.propertyId = "property-2";
      otherProperty.propertyLabel = "GARDEN — Garden Court";
      otherProperty.dueDate = "2026-07-01";
      input.tenantInvoices = [lowerBalance, otherProperty, tooRecent, higherBalance];

      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="rent"
        />,
      );

      const rows = screen.getAllByRole("row").slice(1);
      expect(rows.map((row) => row.textContent)).toEqual([
        expect.stringContaining("INV-HIGHER"),
        expect.stringContaining("INV-LOWER"),
      ]);
      expect(screen.getByText("Matching 2 of 4 invoices")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats overdue aging as open collection work", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-02T05:00:00Z"));
    try {
      navigation.searchParams = new URLSearchParams("overdueDays=30");
      const input = data();
      const open = tenantInvoice();
      open.id = "invoice-open";
      open.invoiceNumber = "INV-OPEN";
      open.dueDate = "2026-07-01";
      const settled = tenantInvoice();
      settled.id = "invoice-settled";
      settled.invoiceNumber = "INV-SETTLED";
      settled.balanceDue = 0;
      settled.dueDate = "2026-07-01";
      settled.paidThroughIps = 640;
      settled.paymentStatus = "paid";
      input.tenantInvoices = [settled, open];

      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          organizationName="Sokha Property Services"
          view="rent"
        />,
      );

      expect(screen.getByText("INV-OPEN")).not.toBeNull();
      expect(screen.queryByText("INV-SETTLED")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows proration outcomes without technical billing controls", async () => {
    const user = userEvent.setup();
    navigation.searchParams.set("view", "items");
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canConfigureRent: true })}
        organizationName="Sokha Property Services"
        view="work"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Set up" }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("combobox", {
        name: "First or final month rent amount",
      }).textContent,
    ).toContain("Calculate automatically");
    expect(
      screen.queryByRole("textbox", { name: "First month amount (optional)" }),
    ).toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Final month amount (optional)" }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: "Rent preview" }),
    ).not.toBeNull();
    expect(screen.queryByText("Advanced billing rules")).toBeNull();
    expect(screen.queryByText("Calculation timezone")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save billing rules" }),
    ).not.toBeNull();
  });

  it("opens the exact lease billing repair supplied by setup readiness", async () => {
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canConfigureRent: true })}
        initialBillingLeaseId="lease-1"
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    await screen.findByRole("button", { name: "Save billing rules" });
    const drawer = screen.getByRole("dialog", {
      name: "Set up lease billing",
    });
    expect(
      drawer.querySelector<HTMLInputElement>('input[name="leaseId"]')?.value,
    ).toBe("lease-1");
  });

  it.each([true, false])("offers direct owner expense posting only with existing self-approval authority (%s)", (selfApproval) => {
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true, canReviewExpense: true })} canApproveOwnExpense={selfApproval} organizationName="IPS" view="expenses" />);
    fireEvent.click(screen.getByRole("button", { name: "Record property expense" }));
    expect(screen.getByRole("button", { name: selfApproval ? "Post expense" : "Submit for review" })).not.toBeNull();
    const confirmation = screen.queryByRole("checkbox", { name: /I confirm this expense was paid from/ });
    if (selfApproval) {
      expect(confirmation).toHaveProperty("required", true);
      expect(confirmation).toHaveProperty("checked", false);
    } else expect(confirmation).toBeNull();
  });

  it("requires paid-from confirmation again when the account changes", async () => {
    const user = userEvent.setup();
    render(<FinanceOperationsScreen {...data()} {...financeCapabilities({ canSubmitExpense: true, canReviewExpense: true })} canApproveOwnExpense organizationName="IPS" view="expenses" scope={{ id: "property-1", kind: "property", label: "Home", propertyId: "property-1", propertyLabel: "Home" }} />);
    await user.click(screen.getByRole("button", { name: "Record property expense" }));
    await user.click(screen.getByRole("checkbox", { name: /I confirm this expense was paid from/ }));
    expect(screen.getByRole("checkbox", { name: /I confirm this expense was paid from/ })).toHaveProperty("checked", true);
    const submitted = new FormData(screen.getByRole("form", { name: "Record property expense form" }) as HTMLFormElement);
    expect(submitted.get("expenseIntent")).toBe("post");
    expect(submitted.get("confirmedPayFromAccountId")).toBe(submitted.get("payFromAccountId"));
    await user.click(screen.getByLabelText("Pay from"));
    await user.click(await screen.findByRole("option", { name: "Company card" }));
    expect(screen.getByRole("checkbox", { name: /I confirm this expense was paid from Company card/ })).toHaveProperty("checked", false);
    expect(new FormData(screen.getByRole("form", { name: "Record property expense form" }) as HTMLFormElement).get("confirmedPayFromAccountId")).toBeNull();
  });

  it("previews the owner-borne expense before review", async () => {
    const input = data();
    input.reconciliationSources = [];
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Record recoverable cost" }),
    ).toHaveProperty("disabled", true);
    expect(screen.getByText("Needs an open tenant invoice")).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Record property expense" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Close drawer" })).not.toBeNull();
    expect(screen.queryByText("Already paid")).toBeNull();
    const receiptSection = await screen.findByRole("group", {
      name: "Payment",
    });
    expect(receiptSection).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByText("Cost charged to owner")).not.toBeNull();
    expect(within(receiptSection).getByLabelText("Pay from")).not.toBeNull();
    expect(within(receiptSection).getByLabelText("Paid date")).not.toBeNull();
    expect(screen.queryByText("Expense line 1")).toBeNull();
    expect(screen.queryByText("Payment made by")).toBeNull();
    const accountHelp = screen.getByText("How owner cash is applied").closest("details");
    expect(accountHelp).toHaveProperty("open", false);
    expect(screen.queryByText("Tenant or company")).toBeNull();
    expect(screen.getByLabelText("Category")).not.toBeNull();
    expect(screen.getByLabelText("Line amount")).not.toBeNull();
    expect(screen.getByLabelText("Paid date")).not.toBeNull();
    expect(screen.getByLabelText("Pay from")).not.toBeNull();
    expect(screen.queryByText("Who paid?")).toBeNull();
    expect(
      screen.getByText(
        "Available owner cash is applied; the remainder is due from the owner.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/funding source/i)).toBeNull();
    expect(
      screen.getByLabelText("Reference (optional)"),
    ).toHaveProperty("required", false);
    const evidence = screen.getByLabelText("Receipt (optional)");
    const expenseForm = screen.getByRole("form", { name: "Record property expense form" }) as HTMLFormElement;
    expect(evidence).toHaveProperty("required", false);
    expect(new FormData(expenseForm).has("evidenceFile")).toBe(false);
    expect(evidence.getAttribute("accept")).toBe(
      "application/pdf,image/jpeg,image/png,image/webp",
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Line amount"), "30");
    await user.upload(evidence, new File(["receipt"], "receipt.pdf", { type: "application/pdf" }));
    expect(new FormData(expenseForm).has("evidenceFile")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Remove receipt" }));
    expect(new FormData(expenseForm).has("evidenceFile")).toBe(false);
    expect((evidence as HTMLInputElement).files).toHaveLength(0);
    expect(screen.getByLabelText("Line amount")).toHaveProperty("value", "30");
    expect(screen.queryByRole("button", { name: "Remove receipt" })).toBeNull();
    expect(screen.queryByText("Service fee")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).not.toBeNull();
  });

  it("does not choose money-routing defaults outside record context", async () => {
    const user = userEvent.setup();
    const input = data();
    input.reconciliationSources = [
      {
        id: "source-1",
        label: "IPS_COLLECTIONS · IPS collected funds",
        propertyId: "property-1",
      },
    ];
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    const form = screen.getByRole("form", {
      name: "Record property expense form",
    });

    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0]).toMatchObject({ propertyId: "", categoryAccountId: "" });
    expect(valueOfNamedInput(form, "payFromAccountId")).toBe("");
    expect(within(form).getByRole("combobox", { name: "Property" }).textContent).toContain(
      "Choose property",
    );
    expect(within(form).getByLabelText("Category").textContent).toContain(
      "Choose category",
    );
    expect(within(form).getByLabelText("Pay from").textContent).toContain(
      "Choose property first",
    );

    await user.click(within(form).getByRole("combobox", { name: "Property" }));
    await user.click(
      screen.getByRole("option", { name: "HOME — Riverside Home" }),
    );
    await user.click(within(form).getByLabelText("Pay from"));
    expect(
      screen.getByRole("option", { name: "Company-collected funds" }),
    ).not.toBeNull();
    expect(screen.queryByText(/IPS_COLLECTIONS/)).toBeNull();
  });

  it("does not let rent URL filters preselect expense money routing", async () => {
    const user = userEvent.setup();
    navigation.pathname = "/rent-income";
    navigation.searchParams = new URLSearchParams(
      "q=tenant&property=property-1&status=open&due=overdue&sort=balance_desc",
    );

    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    const form = screen.getByRole("form", {
      name: "Record property expense form",
    });
    expect(JSON.parse(valueOfNamedInput(form, "lines")!)[0]).toMatchObject({ propertyId: "", categoryAccountId: "" });
    expect(valueOfNamedInput(form, "payFromAccountId")).toBe("");
  });

  it("previews a recoverable cost without affecting owner profit and loss", () => {
    const input = data();
    input.tenantInvoices = [
      { ...tenantInvoice(), collectionRoute: "through_ips" },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Record recoverable cost" }),
    );
    const drawer = screen.getByRole("dialog", {
      name: "Record recoverable cost",
    });
    expect(within(drawer).getByText("Company cost")).not.toBeNull();
    expect(within(drawer).getByText("Tenant invoice")).not.toBeNull();
    expect(within(drawer).getByText("Service fee")).not.toBeNull();
    expect(within(drawer).getByText("Owner P&L")).not.toBeNull();
    expect(within(drawer).getByText("No impact")).not.toBeNull();
    expect(within(drawer).queryByText("Tenant or company")).toBeNull();
  });

  it.each([false, true])("requires an invoice and preserves tenant posting authority (%s)", async (canPost) => {
    const user = userEvent.setup();
    const input = data();
    input.expenseAccounts = input.expenseAccounts.map(account => ({ ...account, useForLeaseCredits: true }));
    input.tenantInvoices = [
      { ...tenantInvoice(), collectionRoute: "through_ips" },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true, canReviewExpense: false })}
        canPostTenantExpense={canPost}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Record recoverable cost" }),
    );
    const form = screen.getByRole("form", {
      name: "Record recoverable cost form",
    });

    expect(valueOfNamedInput(form, "propertyId")).toBe("");
    expect(valueOfNamedInput(form, "categoryAccountId")).toBe("");
    expect(valueOfNamedInput(form, "payFromAccountId")).toBe("");
    expect(valueOfNamedInput(form, "tenantInvoiceId")).toBe("");
    expect(
      within(form).getByRole("button", { name: "Choose invoice first" }),
    ).not.toBeNull();
    expect(
      within(form).getByText(
        "Choose a property to see its open invoices.",
      ),
    ).not.toBeNull();
    expect(within(form).queryByRole("link", { name: "Open Rent & collections" })).toBeNull();

    await user.click(within(form).getByRole("combobox", { name: "Property" }));
    await user.click(screen.getByRole("option", { name: "HOME — Riverside Home" }));
    await user.click(within(form).getByLabelText("Recharge invoice"));
    await user.click(
      screen.getByRole("option", {
        name: "Sokha Trading Co. · INV-202608-001",
      }),
    );
    expect(
      within(form).getByRole("button", { name: canPost ? "Post expense" : "Submit for review" }),
    ).not.toBeNull();
    const key = valueOfNamedInput(form, "idempotencyKey");

    if (canPost) {
      const lines = JSON.parse(valueOfNamedInput(form, "lines")!);
      expect(lines[0]).toMatchObject({ tenantInvoiceId: "invoice-1", propertyId: "property-1", ownerCashAmount: null });
      expect(valueOfNamedInput(form, "expenseIntent")).toBe("post");
      await user.click(within(form).getByLabelText("Pay from"));
      await user.click(screen.getByRole("option", { name: "Company-collected funds" }));
      const account = valueOfNamedInput(form, "payFromAccountId");
      const confirmation = within(form).getByRole("checkbox", { name: /I confirm this expense was paid from/ });
      expect(confirmation).toHaveProperty("checked", false);
      await user.click(confirmation);
      expect(new FormData(form as HTMLFormElement).get("confirmedPayFromAccountId")).toBe(account);
      await user.click(within(form).getByLabelText("Pay from"));
      await user.click(screen.getByRole("option", { name: "Company card" }));
      expect(within(form).getByRole("checkbox", { name: /I confirm this expense was paid from/ })).toHaveProperty("checked", false);
      expect(valueOfNamedInput(form, "idempotencyKey")).toBe(key);
      fireEvent.change(within(form).getByLabelText("Paid to"), { target: { value: "Tenant repair vendor" } });
      fireEvent.change(within(form).getByLabelText("Amount paid"), { target: { value: "30" } });
      fireEvent.change(within(form).getByLabelText("Reference (optional)"), { target: { value: "7" } });
      fireEvent.change(within(form).getByLabelText("Service fee (optional)"), { target: { value: "5" } });
      await user.click(within(form).getByRole("checkbox", { name: /I confirm this expense was paid from/ }));
      financeActionMocks.submitExpenseAction.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 25));
        return { status: "error", message: "Posting failed. Please retry." };
      }).mockResolvedValueOnce({ status: "success", message: "Expense posted. Reports and balances are updated." });
      expect(Array.from(form.querySelectorAll(":invalid")).map((element) => ({ name: element.getAttribute("name"), label: element.getAttribute("aria-label"), value: (element as HTMLInputElement).value }))).toEqual([]);
      fireEvent.submit(form); fireEvent.submit(form);
      expect(valueOfNamedInput(form, "tenantInvoiceId")).toBe("invoice-1");
      await waitFor(() => expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledTimes(1));
      expect((await screen.findAllByText("Posting failed. Please retry.")).length).toBeGreaterThan(0);
      expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledTimes(1);
      expect(valueOfNamedInput(form, "idempotencyKey")).toBe(key);
      // The error can render before the form's submit lock is released by its
      // effect, so retry the submit until the form accepts it (as a user would).
      await waitFor(() => {
        if (financeActionMocks.submitExpenseAction.mock.calls.length < 2) fireEvent.submit(form);
        expect(financeActionMocks.submitExpenseAction).toHaveBeenCalledTimes(2);
      });
      const retried = financeActionMocks.submitExpenseAction.mock.calls[1][1] as FormData;
      expect(retried.get("idempotencyKey")).toBe(key);
      expect(JSON.parse(String(retried.get("lines")))[0]).toMatchObject({ amount: "30", internalMarkupAmount: "5", description: "Tenant repair vendor", tenantInvoiceId: "invoice-1", ownerCashAmount: null });

    } else {
      expect(form.querySelector('[name="lines"]')).toBeNull();
      expect(within(form).queryByRole("checkbox", { name: /I confirm this expense was paid from/ })).toBeNull();
    }
  });

  it("keeps a property-scoped paid cost inside the finance flow without dirtying an untouched draft", async () => {
    const user = userEvent.setup();
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        scope={{
          id: "property-1",
          kind: "property",
          label: "HOME — Riverside Home",
          propertyId: "property-1",
          propertyLabel: "HOME — Riverside Home",
        }}
        view="expenses"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Record property expense" }),
    );
    const drawer = screen.getByRole("dialog", {
      name: "Record property expense",
    });
    const form = within(drawer).getByRole("form", {
      name: "Record property expense form",
    });

    expect(
      within(form).queryByRole("navigation", { name: "Setup progress" }),
    ).toBeNull();
    expect(
      within(form).queryByRole("combobox", { name: "Property" }),
    ).not.toBeNull();
    expect(within(form).getByRole("combobox", { name: "Property" }).textContent).toContain("Riverside");
    expect(
      within(form).getByRole("heading", { name: "Expense" }),
    ).not.toBeNull();
    expect(
      within(form).getByRole("heading", { name: "Payment" }),
    ).not.toBeNull();
    expect(
      within(form).getByRole("region", { name: "Financial preview" }),
    ).not.toBeNull();

    expect(within(form).getByRole("button", { name: "Cancel" })).not.toBeNull();
    expect(within(form).queryByText("No changes")).not.toBeNull();
    for (const section of form.querySelectorAll('[data-slot="form-section"]')) {
      expect(section.lastElementChild?.className).not.toContain("sm:pl-10");
      expect(section.className).not.toContain("rounded-xl");
      expect(section.className).not.toContain("shadow-sm");
    }

    await user.click(within(form).getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("dialog", { name: "Record property expense" }),
    ).toBeNull();
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  });

  it("lets Finance Members submit paid costs without exposing review controls", () => {
    const input = data();
    input.expenseSubmissions = [expenseSubmission("submitted")];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canSubmitExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Record property expense" }),
    ).not.toBeNull();
    expect(screen.getByRole("tab", { name: /Awaiting approval/ }).getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByRole("button", { name: "View Sokha Repairs" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /approve sokha repairs/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /reject sokha repairs/i }),
    ).toBeNull();
  });

  it("keeps paid-cost rows compact and moves evidence and decisions into details", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [
      {
        ...expenseSubmission("submitted"),
        evidence: {
          documentId: "document-1",
          fileName: "receipt.pdf",
          href: "https://example.test/signed-receipt",
          mimeType: "application/pdf",
          sha256:
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          sizeBytes: 128,
        },
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual([
      "Date",
      "Paid cost",
      "Property / charged to",
      "Amount",
      "Action",
    ]);
    expect(screen.queryByRole("link", { name: "receipt.pdf" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve Sokha Repairs" }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Review Sokha Repairs" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Paid cost details" });
    expect(
      within(dialog).getByRole("link", { name: "receipt.pdf" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Approve Sokha Repairs" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Reject Sokha Repairs" }),
    ).not.toBeNull();
    expect(screen.queryByText("Audit details")).toBeNull();
    expect(screen.queryByText("128 bytes")).toBeNull();
    const approval = within(dialog).getByRole("region", {
      name: "Approve paid cost",
    });
    const rejection = within(dialog).getByRole("region", {
      name: "Reject paid cost",
    });
    expect(
      within(approval).getByText(
        "Confirm the paid-from account before posting the cost and balance effects.",
      ),
    ).not.toBeNull();
    expect(
      within(rejection).getByText(
        "Return this submission without posting financial entries.",
      ),
    ).not.toBeNull();
    expect(
      within(approval).getByRole("button", { name: "Approve Sokha Repairs" }),
    ).not.toBeNull();
    expect(
      within(rejection).getByRole("button", { name: "Reject Sokha Repairs" }),
    ).not.toBeNull();
  });

  it("requires explicit paid-from confirmation for a general expense approval", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [expenseSubmission("submitted")];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Review Sokha Repairs" }),
    );
    const details = screen.getByRole("dialog", { name: "Paid cost details" });
    await user.click(
      within(details).getByRole("button", { name: "Approve Sokha Repairs" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve paid cost" });
    const approve = within(dialog).getByRole("button", {
      name: "Approve paid cost",
    });
    const confirmation = within(dialog).getByRole("checkbox", {
      name: "I confirm BANK - Operating was the account used to pay this cost.",
    });

    expect(approve).toHaveProperty("disabled", true);
    await user.click(confirmation);
    expect(approve).toHaveProperty("disabled", false);
  });

  it("lets Finance Managers approve or reject but not submit or reverse", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [expenseSubmission("submitted")];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Record property expense" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record recoverable cost" }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Review Sokha Repairs" }),
    );
    const details = screen.getByRole("dialog", { name: "Paid cost details" });
    await user.click(
      within(details).getByRole("button", { name: "Reject Sokha Repairs" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Reject paid cost" });
    const rejectButton = within(dialog).getByRole("button", {
      name: "Reject paid cost",
    });
    expect(rejectButton.hasAttribute("disabled")).toBe(true);
    await user.type(
      within(dialog).getByPlaceholderText("Required"),
      "Receipt does not match",
    );
    expect(rejectButton.hasAttribute("disabled")).toBe(false);
  });

  it("requires Finance to choose the paid-from source for maintenance cost approval", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [
      {
        ...expenseSubmission("submitted"),
        evidence: {
          documentId: "document-1",
          fileName: "receipt.pdf",
          href: "https://example.test/signed-receipt",
          mimeType: "application/pdf",
          sha256:
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          sizeBytes: 128,
        },
        fundingSourceLabel: "Choose at approval",
        maintenanceTask: {
          completedAt: "2026-08-08T07:30:00Z",
          description: "Replace the failed pump and verify pressure.",
          href: "/maintenance?archiveState=all&taskId=task-1",
          status: "completed",
          title: "Garden Court pump replacement",
        },
        sourceId: "task-1",
        sourceType: "maintenance_task",
      },
    ];
    input.reconciliationSources = [
      ...input.reconciliationSources,
      {
        id: "source-2",
        label: "CASH · Property cash box",
        propertyId: "property-1",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canReviewExpense: true })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(screen.queryByText("Maintenance source")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Review Sokha Repairs" }),
    );
    const details = screen.getByRole("dialog", { name: "Paid cost details" });
    expect(within(details).getByText("Maintenance source")).not.toBeNull();
    await user.click(
      within(details).getByRole("button", { name: "Approve Sokha Repairs" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Approve paid cost" });
    expect(
      within(dialog).getByRole("link", { name: "receipt.pdf" }),
    ).not.toBeNull();
    expect(
      within(dialog).getByText(
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ),
    ).not.toBeNull();
    expect(within(dialog).getByText("128 bytes")).not.toBeNull();
    expect(within(dialog).getByText("Receipt 42")).not.toBeNull();
    expect(
      within(dialog).getByRole("link", {
        name: "Garden Court pump replacement",
      }),
    ).not.toBeNull();
    expect(
      within(dialog).getByText("Replace the failed pump and verify pressure."),
    ).not.toBeNull();
    expect(within(dialog).getByText("Completed")).not.toBeNull();
    expect(
      within(dialog).getByRole("combobox", { name: "Paid from" }),
    ).not.toBeNull();
    expect(
      within(dialog)
        .getByRole("button", { name: "Approve paid cost" })
        .hasAttribute("disabled"),
    ).toBe(true);
    const paidFrom = within(dialog).getByRole("combobox", {
      name: "Paid from",
    });
    await user.click(paidFrom);
    await user.click(screen.getByRole("option", { name: "Company-collected funds" }));
    const confirmation = within(dialog).getByRole("checkbox", {
      name: "I confirm Company-collected funds was the account used to pay this cost.",
    });
    await user.click(confirmation);
    expect(
      within(dialog)
        .getByRole("button", { name: "Approve paid cost" })
        .hasAttribute("disabled"),
    ).toBe(false);

    await user.click(paidFrom);
    await user.click(
      screen.getByRole("option", { name: "Company card" }),
    );
    expect(
      within(dialog)
        .getByRole("button", { name: "Approve paid cost" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("shows paid-cost reversal only to Super Admin", async () => {
    const user = userEvent.setup();
    const input = data();
    input.expenseSubmissions = [expenseSubmission("approved")];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({
          canReviewExpense: true,
          canReverseExpense: true,
          canSubmitExpense: true,
        })}
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Approved (1)" }));
    expect(
      screen.getByRole("button", { name: "View Sokha Repairs" }),
    ).not.toBeNull();
    await user.click(
      screen.getByRole("button", { name: "View Sokha Repairs" }),
    );
    const details = screen.getByRole("dialog", { name: "Paid cost details" });
    await user.click(
      within(details).getByRole("button", { name: "Reverse expense for Sokha Repairs" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Reverse expense" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Reverse expense" }),
    ).not.toBeNull();
  });

  it("keeps invoice selection inside the record payment modal", async () => {
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    const headerActions = document.querySelector<HTMLElement>(
      '[data-slot="page-header-actions"]',
    );
    expect(headerActions).not.toBeNull();
    fireEvent.click(
      within(headerActions!).getByRole("button", {
        name: "Record tenant payment",
      }),
    );
    const chooser = screen.getByRole("dialog", {
      name: "Record tenant payment",
    });
    fireEvent.click(
      within(chooser).getByText("Sokha Trading Co.").closest("button")!,
    );

    expect(
      screen.getByRole("dialog", { name: "Record tenant payment" }),
    ).not.toBeNull();
    expect(
      await screen.findByRole("button", { name: "Choose another" }),
    ).not.toBeNull();
    expect(screen.getByText("Received into")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Record payment" }),
    ).not.toBeNull();
  });

  it.each([
    [
      "IPS collection with Lease visibility",
      "through_ips",
      true,
      "/leases/lease-1?returnTo=%2Ffinance%3Fview%3Ditems&action=record-payment&invoiceId=invoice-1",
    ],
    [
      "direct owner collection with Lease visibility",
      "direct_to_owner",
      true,
      "/rent-income?leaseId=lease-1",
    ],
    [
      "IPS collection without Lease visibility",
      "through_ips",
      false,
      "/rent-income?leaseId=lease-1",
    ],
  ] as const)(
    "routes %s from the Finance work queue to the authorized handoff",
    (_, collectionRoute, canViewLeases, expectedHref) => {
      const input = data();
      const invoice = tenantInvoice();
      invoice.collectionRoute = collectionRoute;
      input.tenantInvoices = [invoice];

      navigation.searchParams.set("view", "items");
      render(
        <FinanceOperationsScreen
          {...input}
          {...financeCapabilities()}
          canViewLeases={canViewLeases}
          organizationName="Sokha Property Services"
          view="work"
        />,
      );

      const action = screen.getByRole("link", { name: "Review tenant payment" });
      expect(action.getAttribute("href")).toBe(expectedHref);
      expect(action.getAttribute("data-size")).toBe("sm");
    },
  );

  it("shows direct-owner collection without pretending IPS received cash", () => {
    const input = data();
    input.leases[0].billing = {
      ...billing(),
      billingRecipientKind: "company",
      billingRecipientPersonId: "person-company",
      collectionRoute: "direct_to_owner",
      managementFeeMode: "flat",
      managementFeeValue: 65,
    };
    input.tenantInvoices = [tenantInvoice()];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.getByText("Sokha Trading Co.")).not.toBeNull();
    expect(screen.queryByText("Dara Tenant")).toBeNull();
    expect(screen.getByText("Owner")).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    expect(screen.getByText("Dara Tenant")).not.toBeNull();
    expect(
      within(screen.getByRole("dialog", { name: "Invoice details" })).getByRole(
        "button",
        { name: "Confirm collected" },
      ),
    ).not.toBeNull();
  });

  it("keeps invoice PDF publication compact, capability-gated, and focus-safe", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];

    const member = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    expect(
      screen.queryByRole("button", { name: "Publish PDF" }),
    ).toBeNull();
    member.unmount();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    const trigger = within(
      screen.getByRole("dialog", { name: "Invoice details" }),
    ).getByRole("button", { name: "Publish PDF" });
    trigger.focus();
    await user.keyboard("{Enter}");

    const drawer = screen.getByRole("dialog", { name: "Publish invoice PDF" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(drawer).getByLabelText("Payment instructions"),
      ),
    );
    await user.tab();
    expect(drawer.contains(document.activeElement)).toBe(true);
    expect(
      within(drawer)
        .getAllByRole("textbox")
        .map((field) => field.getAttribute("name")),
    ).toEqual(["paymentInstructions", "contactEmail", "contactPhone", "note"]);
    expect(
      within(drawer).getAllByRole("button").map((button) => button.textContent),
    ).toEqual(expect.arrayContaining(["Cancel", "Publish PDF"]));
    expect(within(drawer).queryByText(/this will|use this|choose/i)).toBeNull();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Publish invoice PDF" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    trigger.focus();
    await user.keyboard("{Enter}");
    await user.click(
      within(screen.getByRole("dialog", { name: "Publish invoice PDF" })).getByRole(
        "button",
        { name: "Cancel" },
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Publish invoice PDF" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    financeActionMocks.publishTenantInvoicePdfAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/invoice-artifact",
      message: "Invoice published.",
      publicationStatus: "published",
      status: "success",
    });
    await user.click(trigger);
    const publicationDrawer = screen.getByRole("dialog", {
      name: "Publish invoice PDF",
    });
    await user.type(
      within(publicationDrawer).getByLabelText("Payment instructions"),
      "Bank transfer to IPS operating account.",
    );
    await user.type(
      within(publicationDrawer).getByLabelText("Email"),
      "billing@ips.example",
    );
    await user.type(
      within(publicationDrawer).getByLabelText("Phone"),
      "+855 12 345 678",
    );
    await user.click(
      within(publicationDrawer).getByRole("button", { name: "Publish PDF" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Publish invoice PDF" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(
      financeActionMocks.publishTenantInvoicePdfAction,
    ).toHaveBeenCalledOnce();
    const downloads = screen.getAllByRole("link", { name: "Download PDF" });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toBe(trigger);
    expect(downloads[0]?.getAttribute("href")).toBe(
      "/api/finance/documents/invoice-artifact",
    );
    expect(screen.queryByRole("button", { name: "Publish PDF" })).toBeNull();
  });

  it("keeps publication failures in the drawer with a concise usable error", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];
    financeActionMocks.publishTenantInvoicePdfAction.mockResolvedValueOnce({
      message: "Invoice PDF unavailable.",
      status: "error",
    });

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    await user.click(screen.getByRole("button", { name: "Publish PDF" }));
    const drawer = screen.getByRole("dialog", { name: "Publish invoice PDF" });
    await user.type(
      within(drawer).getByLabelText("Payment instructions"),
      "Bank transfer to IPS operating account.",
    );
    await user.type(
      within(drawer).getByLabelText("Email"),
      "billing@ips.example",
    );
    await user.type(
      within(drawer).getByLabelText("Phone"),
      "+855 12 345 678",
    );
    await user.click(
      within(drawer).getByRole("button", { name: "Publish PDF" }),
    );

    expect((await within(drawer).findByRole("alert")).textContent).toContain(
      "Invoice PDF unavailable.",
    );
    expect(
      (within(drawer).getByLabelText("Note") as HTMLTextAreaElement).disabled,
    ).toBe(false);
  });

  it("keeps a published invoice PDF download-only for a Finance Member", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.pdf = {
      artifactId: "invoice-artifact",
      href: "/api/finance/documents/invoice-artifact",
      publicationStatus: "published",
      publishedAt: "2026-08-08T10:00:00Z",
    };
    invoice.publicationSnapshot = {
      contactEmail: "billing@ips.example",
      contactPhone: "+855 12 345 678",
      note: "Include the invoice number with payment.",
      paymentInstructions: "Bank transfer to IPS operating account.",
    };
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    const drawer = screen.getByRole("dialog", { name: "Invoice details" });
    expect(
      within(drawer).getByRole("link", { name: "Download PDF" }).getAttribute(
        "href",
      ),
    ).toBe("/api/finance/documents/invoice-artifact");
    expect(within(drawer).queryByRole("button", { name: "Publish PDF" })).toBeNull();
    expect(within(drawer).queryByLabelText("Payment instructions")).toBeNull();
    expect(within(drawer).getByText("Published 08 Aug 2026")).not.toBeNull();
    expect(
      within(drawer).getByText("Bank transfer to IPS operating account."),
    ).not.toBeNull();
    expect(within(drawer).getByText("billing@ips.example")).not.toBeNull();
  });

  it("keeps a voided invoice out of Rent & collections", () => {
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.paymentStatus = "voided";
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(screen.queryByText("INV-202608-001")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "View invoice INV-202608-001",
      }),
    ).toBeNull();
  });

  it("shows immutable receipt history and keeps retry limited to payment operators", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.balanceDue = 0;
    invoice.paidThroughIps = 640;
    invoice.paymentStatus = "paid";
    invoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "payment-1",
        isReversed: true,
        receipt: {
          artifactId: "receipt-artifact",
          href: "/api/finance/documents/receipt-artifact",
          publicationStatus: "published",
          publishedAt: "2026-08-08T10:00:00Z",
        },
        receiptNumber: "RCT-2026-0042",
        reference: "Bank transfer",
        reversalReason: "Duplicate payment",
        route: "through_ips",
      },
    ];
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    const details = screen.getByRole("dialog", { name: "Invoice details" });
    expect(within(details).getByText("Removed")).not.toBeNull();
    const receiptDownload = within(details).getByRole("link", {
      name: "Download receipt",
    });
    expect(receiptDownload.getAttribute("href")).toBe(
      "/api/finance/documents/receipt-artifact",
    );
    expect(receiptDownload.getAttribute("data-next-link")).toBeNull();

    const failedInvoice = tenantInvoice();
    failedInvoice.collectionRoute = "through_ips";
    failedInvoice.balanceDue = 0;
    failedInvoice.paidThroughIps = 640;
    failedInvoice.paymentStatus = "paid";
    failedInvoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "payment-failed",
        isReversed: false,
        receipt: {
          artifactId: "failed-artifact",
          href: null,
          publicationStatus: "failed",
          publishedAt: null,
        },
        receiptNumber: null,
        reference: null,
        reversalReason: null,
        route: "through_ips",
      },
    ];
    input.tenantInvoices = [failedInvoice];
    cleanup();
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    expect(screen.getByText("Receipt unavailable")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Create receipt again" })).toBeNull();
    cleanup();
    financeActionMocks.retryTenantReceiptPdfAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/retried-receipt",
      message: "Receipt published.",
      publicationStatus: "published",
      status: "success",
    });
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    await user.click(screen.getByRole("button", { name: "Create receipt again" }));
    await waitFor(() =>
      expect(financeActionMocks.retryTenantReceiptPdfAction).toHaveBeenCalledOnce(),
    );
    const retryFormData = financeActionMocks.retryTenantReceiptPdfAction.mock
      .calls[0]?.[1] as FormData;
    expect(retryFormData.get("paymentId")).toBe("payment-failed");
    expect(
      screen.getByRole("link", { name: "Download receipt" }).getAttribute("href"),
    ).toBe("/api/finance/documents/retried-receipt");
  });

  it("allows an operator to retry a committed IPS payment without a persisted failure artifact", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.balanceDue = 0;
    invoice.paidThroughIps = 640;
    invoice.paymentStatus = "paid";
    invoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "payment-without-failure-artifact",
        isReversed: false,
        receipt: {
          artifactId: null,
          href: null,
          publicationStatus: "not_published",
          publishedAt: null,
        },
        receiptNumber: null,
        reference: "Bank transfer",
        reversalReason: null,
        route: "through_ips",
      },
    ];
    input.tenantInvoices = [invoice];
    financeActionMocks.retryTenantReceiptPdfAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/recovered-receipt",
      message: "Receipt published.",
      publicationStatus: "published",
      status: "success",
    });

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    await user.click(screen.getByRole("button", { name: "Create receipt again" }));

    await waitFor(() =>
      expect(financeActionMocks.retryTenantReceiptPdfAction).toHaveBeenCalledOnce(),
    );
    const retryFormData = financeActionMocks.retryTenantReceiptPdfAction.mock
      .calls[0]?.[1] as FormData;
    expect(retryFormData.get("paymentId")).toBe(
      "payment-without-failure-artifact",
    );
    expect(
      screen.getByRole("link", { name: "Download receipt" }).getAttribute("href"),
    ).toBe("/api/finance/documents/recovered-receipt");
  });

  it.each([
    { requiresReview: false, message: "Receipt PDF unavailable.", label: "keeps an ordinary failure retryable" },
    { requiresReview: true, message: "Receipt history needs finance support review. Retrying cannot resolve the payment order.", label: "stops retries when receipt history requires review" },
  ])("$label with its exact payment", async ({ requiresReview, message }) => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.balanceDue = 0;
    invoice.paidThroughIps = 640;
    invoice.paymentStatus = "paid";
    invoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "payment-retry-failed",
        isReversed: false,
        receipt: {
          artifactId: "failed-artifact",
          href: null,
          publicationStatus: "failed",
          publishedAt: null,
        },
        receiptNumber: null,
        reference: null,
        reversalReason: null,
        route: "through_ips",
      },
    ];
    input.tenantInvoices = [invoice];
    financeActionMocks.retryTenantReceiptPdfAction.mockResolvedValueOnce({
      message,
      ...(requiresReview ? { receiptRequiresReview: true } : {}),
      status: "error",
    });

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    const retry = screen.getByRole("button", { name: "Create receipt again" });
    await user.click(retry);
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    if (requiresReview) {
      expect(screen.queryByRole("button", { name: "Create receipt again" })).toBeNull();
    } else {
      retry.focus();
      expect(document.activeElement).toBe(retry);
    }
    const retryFormData = financeActionMocks.retryTenantReceiptPdfAction.mock
      .calls[0]?.[1] as FormData;
    expect(retryFormData.get("paymentId")).toBe("payment-retry-failed");
  });

  it("confirms payment without offering another receipt attempt when history requires review", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];
    const message = "Payment recorded. Receipt history needs finance support review. Retrying cannot resolve the payment order.";
    financeActionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      message, paymentId: "payment-needs-review", publicationStatus: "failed", receiptRequiresReview: true, status: "success",
    });
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })} organizationName="Fixture" view="rent" />);
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    await user.click(await within(screen.getByRole("dialog", { name: "Record payment" })).findByRole("button", { name: "Record payment" }));
    expect((await screen.findByRole("status")).textContent).toContain(message);
    expect(screen.queryByRole("button", { name: "Create receipt again" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Record payment" })).toBeNull();
    expect(financeActionMocks.recordTenantInvoicePaymentAction).toHaveBeenCalledOnce();
    expect(financeActionMocks.retryTenantReceiptPdfAction).not.toHaveBeenCalled();
  });

  it.each(["payment", "approve", "reject", "cancel", "reverse"] as const)("guards dirty and pending %s dialogs and preserves failed retries", async (kind) => {
    const user = userEvent.setup();
    const input = data();
    const invoice = { ...tenantInvoice(), collectionRoute: "through_ips" as const };
    const expense = editableExpense(kind === "reverse" ? "approved" : "submitted");
    input.tenantInvoices = [invoice]; input.expenseSubmissions = [expense];
    const mock = kind === "payment" ? financeActionMocks.recordTenantInvoicePaymentAction : kind === "cancel" ? financeActionMocks.cancelExpenseAction : kind === "reverse" ? financeActionMocks.reverseExpenseAction : financeActionMocks.reviewExpenseAction;
    let finish!: (value: { status: "error"; message: string }) => void;
    mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ status: "success", message: "Saved safely." });
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true, canSubmitExpense: true, canReviewExpense: true, canReverseExpense: true })} canApproveOwnExpense currentUserId={kind === "cancel" ? "finance-member-user-1" : "reviewer"} initialInvoiceId={kind === "payment" ? invoice.id : undefined} initialExpenseId={kind === "payment" ? undefined : expense.id} organizationName="Fixture" view={kind === "payment" ? "rent" : "expenses"} />);
    const openLabel = kind === "payment" ? "Record payment" : kind === "approve" ? "Approve Sokha Repairs" : kind === "reject" ? "Reject Sokha Repairs" : kind === "cancel" ? "Cancel expense" : "Reverse expense for Sokha Repairs";
    await user.click(screen.getByRole("button", { name: openLabel }));
    const title = kind === "payment" ? "Record payment" : kind === "approve" ? "Approve paid cost" : kind === "reject" ? "Reject paid cost" : kind === "cancel" ? "Cancel expense" : "Reverse expense";
    const dialog = screen.getByRole("dialog", { name: title });
    const field = await within(dialog).findByLabelText(kind === "payment" ? "Reference (optional)" : kind === "approve" ? "Review note" : kind === "reject" ? "Rejection reason" : "Reason");
    fireEvent.change(field, { target: { value: "Keep this draft" } });
    if (kind === "approve") await user.click(within(dialog).getByRole("checkbox"));
    const form = field.closest("form")!;
    const key = valueOfNamedInput(form, "idempotencyKey");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(field).toHaveProperty("value", "Keep this draft");
    fireEvent.submit(form);
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Saving is still in progress" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue waiting" }));
    finish({ status: "error", message: "Try safely again." });
    await screen.findByText("Try safely again.");
    await waitFor(() => {
      expect(field).toHaveProperty("value", "Keep this draft");
      expect(valueOfNamedInput(form, "idempotencyKey")).toBe(key);
    });
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.submit(form);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
    expect(mock).toHaveBeenCalledTimes(2);
    expect((mock.mock.calls[1][1] as FormData).get("idempotencyKey")).toBe(key);
  });

  it("daily workflow opens the exact invoice then records payment from its details and exposes the receipt", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];
    financeActionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/daily-receipt", message: "Payment recorded.", publicationStatus: "published", status: "success",
    });
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })} initialInvoiceId={invoice.id} organizationName="Fixture" view="rent" />);
    const details = screen.getByRole("dialog", { name: "Invoice details" });
    expect(within(details).getByText(invoice.invoiceNumber, { exact: true })).toBeTruthy();
    await user.click(within(details).getByRole("button", { name: "Record payment" }));
    const payment = screen.getByRole("dialog", { name: "Record payment" });
    fireEvent.change(await within(payment).findByLabelText("Amount", { exact: true }), { target: { value: "40" } });
    expect(within(payment).getByRole("combobox", { name: "Received into" })).toBeTruthy();
    const form = within(payment).getByRole("button", { name: "Record payment" }).closest("form")!;
    const settlementDate = form.elements.namedItem("settlementDate");
    const reference = form.elements.namedItem("reference");
    if (!(settlementDate instanceof HTMLInputElement)) throw new Error("Expected settlement date input");
    if (!(reference instanceof HTMLInputElement)) throw new Error("Expected reference input");
    fireEvent.input(settlementDate, { target: { value: "2026-08-08" } });
    fireEvent.change(reference, { target: { value: "DAILY-WORKFLOW-PAYMENT" } });
    await user.click(within(payment).getByRole("button", { name: "Record payment" }));
    expect((await screen.findByRole("link", { name: "Download receipt" })).getAttribute("href")).toBe("/api/finance/documents/daily-receipt");
    const payload = financeActionMocks.recordTenantInvoicePaymentAction.mock.calls[0]![1] as FormData;
    expect(payload.get("invoiceId")).toBe(invoice.id);
    expect(payload.get("amount")).toBe("40");
    expect(payload.get("settlementDate")).toBe("2026-08-08");
    expect(payload.get("reference")).toBe("DAILY-WORKFLOW-PAYMENT");
  });

  it("shows the receipt result immediately after an IPS payment and no receipt for owner collection", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    input.tenantInvoices = [invoice];
    financeActionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/new-receipt",
      message: "Payment recorded.",
      publicationStatus: "published",
      status: "success",
    });

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const paymentDialog = screen.getByRole("dialog", { name: "Record payment" });
    await user.click(
      await within(paymentDialog).findByRole("button", { name: "Record payment" }),
    );
    const immediateReceiptDownload = await screen.findByRole("link", {
      name: "Download receipt",
    });
    expect(immediateReceiptDownload.getAttribute("href")).toBe(
      "/api/finance/documents/new-receipt",
    );
    expect(immediateReceiptDownload.getAttribute("data-next-link")).toBeNull();

    cleanup();
    financeActionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      message: "Payment recorded. Receipt unavailable.",
      paymentId: "payment-immediate-failed",
      publicationStatus: "failed",
      status: "success",
    });
    financeActionMocks.retryTenantReceiptPdfAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/immediate-retried-receipt",
      message: "Receipt published.",
      publicationStatus: "published",
      status: "success",
    });
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    await user.click(
      await within(screen.getByRole("dialog", { name: "Record payment" })).findByRole(
        "button",
        { name: "Record payment" },
      ),
    );
    expect(await screen.findByText("Receipt unavailable")).not.toBeNull();
    const immediateRetry = screen.getByRole("button", { name: "Create receipt again" });
    await user.click(immediateRetry);
    const immediateRetryFormData = financeActionMocks.retryTenantReceiptPdfAction.mock
      .calls[0]?.[1] as FormData;
    expect(immediateRetryFormData.get("paymentId")).toBe("payment-immediate-failed");
    expect(
      (await screen.findByRole("link", { name: "Download receipt" })).getAttribute(
        "href",
      ),
    ).toBe("/api/finance/documents/immediate-retried-receipt");
    expect(screen.queryByText("Receipt unavailable")).toBeNull();
    expect((await screen.findByRole("status")).textContent).toContain(
      "Receipt published.",
    );

    const ownerInvoice = tenantInvoice();
    ownerInvoice.collectionRoute = "direct_to_owner";
    ownerInvoice.balanceDue = 0;
    ownerInvoice.collectedByOwner = 640;
    ownerInvoice.paymentStatus = "paid";
    ownerInvoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "owner-confirmation",
        isReversed: false,
        receipt: null,
        receiptNumber: null,
        reference: "Owner transfer",
        reversalReason: null,
        route: "direct_to_owner",
      },
    ];
    cleanup();
    input.tenantInvoices = [ownerInvoice];
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    expect(screen.queryByRole("link", { name: "Download receipt" })).toBeNull();
    expect(screen.queryByText("Receipt unavailable")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create receipt again" })).toBeNull();
  });

  it("offers the checked rent review for a paid manual charge with a custom label", () => {
    const input = data();
    const invoice = tenantInvoice();
    invoice.generationSource = null;
    invoice.paymentStatus = "paid";
    invoice.collectionRoute = "through_ips";
    invoice.balanceDue = 0;
    invoice.lines = [{ ...invoice.lines[0], balanceDue: 0, lineType: "other", label: "Rent In October" }];
    input.tenantInvoices = [invoice];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true })}
      canGeneratePastRent rentBusinessDate="2026-12-07" initialInvoiceId={invoice.id} selectedTenantInvoice={invoice}
      organizationName="IPS" view="rent" />);
    const dialog = within(screen.getByRole("dialog", { name: "Invoice details" }));
    expect(dialog.getByRole("button", { name: "Review as monthly rent" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Confirm monthly rent" })).toBeNull();
  });

  it("omits correction and routine action groups when a voided invoice has no reversible settlement", async () => {
    const input = data();
    const invoice = tenantInvoice();
    invoice.paymentStatus = "voided";
    invoice.balanceDue = 0;
    invoice.settlements = [];
    input.tenantInvoices = [invoice];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true })} initialInvoiceId={invoice.id} selectedTenantInvoice={invoice} organizationName="Sokha Property Services" view="rent" />);
    const dialog = screen.getByRole("dialog", { name: "Invoice details" });
    expect(within(dialog).queryByRole("region", { name: "Invoice corrections" })).toBeNull();
    expect(within(dialog).queryByRole("group", { name: "Invoice payment and documents" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Void invoice|Reverse payment record/ })).toBeNull();
  });

  it("keeps the fix popup open when the fixed bill leaves the current list", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.balanceDue = 0;
    invoice.paymentStatus = "paid";
    invoice.settlements = [{ amount: 640, date: "2026-08-08", id: "payment-1", isReversed: false, reference: null, receipt: null, receiptNumber: null, reversalReason: null, route: "through_ips" }];
    input.tenantInvoices = [invoice];
    const view = render(
      <FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true, canRecordPayments: true })} organizationName="Sokha Property Services" view="rent" />,
    );
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    await user.click(screen.getByRole("button", { name: "Fix payment of USD 640.00 on 08 Aug 2026" }));
    expect(screen.getByRole("dialog", { name: "Fix payment" })).toBeTruthy();

    view.rerender(
      <FinanceOperationsScreen {...input} tenantInvoices={[]} {...financeCapabilities({ canCorrectFinance: true, canRecordPayments: true })} organizationName="Sokha Property Services" view="rent" />,
    );
    expect(screen.getByRole("dialog", { name: "Fix payment" })).toBeTruthy();
  });

  it("offers a date-only correction for a company-collected payment", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.balanceDue = 0;
    invoice.collectionRoute = "through_ips";
    invoice.paymentStatus = "paid";
    invoice.settlements = [{ amount: 640, date: "2026-08-08", id: "payment-1", isReversed: false, reference: "Bank receipt", receipt: null, receiptNumber: null, reversalReason: null, route: "through_ips" }];
    input.tenantInvoices = [invoice];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true, canRecordPayments: true })} canChangeRentReceiptDate organizationName="IPS" view="rent" />);
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    await user.click(screen.getByRole("button", { name: "Change date of payment of USD 640.00 on 08 Aug 2026" }));
    const dialog = screen.getByRole("dialog", { name: "Change payment date" });
    expect(within(dialog).getByRole("combobox", { name: "Received date" })).toBeTruthy();
    expect(within(dialog).queryByRole("textbox", { name: "Amount" })).toBeNull();
    expect(within(dialog).queryByRole("textbox", { name: "Reference (optional)" })).toBeNull();
    expect(valueOfNamedInput(dialog, "amount")).toBe("640.00");
    expect(valueOfNamedInput(dialog, "reference")).toBe("Bank receipt");
    expect(within(dialog).getByRole("button", { name: "Save date" })).toBeTruthy();
  });

  it("keeps append-only settlement correction separate from ordinary payment authority", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.balanceDue = 0;
    invoice.collectedByOwner = 640;
    invoice.paymentStatus = "paid";
    invoice.settlements = [
      {
        amount: 640,
        date: "2026-08-08",
        id: "confirmation-1",
        isReversed: false,
        reference: "Owner transfer",
        receipt: null,
        receiptNumber: null,
        reversalReason: null,
        route: "direct_to_owner",
      },
    ];
    input.tenantInvoices = [invoice];

    const readOnly = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    expect(screen.queryByRole("button", { name: /Fix a payment|^Fix payment of/ })).toBeNull();
    readOnly.unmount();

    const paymentOnly = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    expect(screen.queryByRole("button", { name: /Fix a payment|^Fix payment of/ })).toBeNull();
    paymentOnly.unmount();

    // Fix records a new payment, so it also needs the record-payment permission; Remove does not.
    const correctionOnly = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canCorrectFinance: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(screen.getByRole("button", { name: "View invoice INV-202608-001" }));
    const correctionOnlyDialog = screen.getByRole("dialog", { name: "Invoice details" });
    expect(within(correctionOnlyDialog).queryByRole("group", { name: "Invoice payment and documents" })).toBeNull();
    expect(within(correctionOnlyDialog).queryByRole("button", { name: /Fix a payment|^Fix payment of/ })).toBeNull();
    expect(within(correctionOnlyDialog).getByRole("button", { name: "Remove payment of USD 640.00 on 08 Aug 2026" })).toBeTruthy();
    correctionOnly.unmount();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canCorrectFinance: true, canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View invoice INV-202608-001" }),
    );
    const invoiceDialog = screen.getByRole("dialog", { name: "Invoice details" });
    const corrections = within(invoiceDialog).getByRole("region", { name: "Invoice corrections" });
    expect(within(corrections).getByText("Corrections retain the original records in history.")).toBeTruthy();
    expect(within(corrections).getByRole("button", { name: "Fix a payment" })).toBeTruthy();
    const fixButton = within(invoiceDialog).getByRole("button", { name: "Fix payment of USD 640.00 on 08 Aug 2026" });
    expect(fixButton.getAttribute("type")).toBe("button");
    fixButton.focus();
    await user.keyboard("{Enter}");

    const dialog = screen.getByRole("dialog", { name: "Fix payment" });
    // One payment is chosen already; the old values are filled in and there is no reason box or second date.
    expect(within(dialog).queryByRole("combobox", { name: "Which payment?" })).toBeNull();
    expect(valueOfNamedInput(dialog, "originalDate")).toBe("2026-08-08");
    expect(valueOfNamedInput(dialog, "settlementId")).toBe("confirmation-1");
    expect(within(dialog).queryByText(/Reason/i)).toBeNull();
    expect(within(dialog).getByText("Change the date, amount or reference to save.")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const amount = within(dialog).getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "700");
    expect(within(dialog).getByText("This bill can take at most USD 640.00.")).toBeTruthy();
    expect(save.disabled).toBe(true);
    await user.clear(amount);
    await user.type(amount, "600");
    expect(save.disabled).toBe(false);
  });

  it("removes a rent payment with a picked reason dated on the payment day", async () => {
    const user = userEvent.setup();
    const input = data();
    const invoice = tenantInvoice();
    invoice.balanceDue = 0;
    invoice.paymentStatus = "paid";
    invoice.collectionRoute = "through_ips";
    invoice.settlements = [{ amount: 640, date: "2026-10-05", id: "payment-1", isReversed: false, reference: "ABA 1", receipt: null, receiptNumber: "RCT-1", reversalReason: null, route: "through_ips" }];
    input.tenantInvoices = [invoice];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true })} organizationName="IPS" view="rent" initialInvoiceId={invoice.id} selectedTenantInvoice={invoice} />);
    await user.click(within(screen.getByRole("dialog", { name: "Invoice details" })).getByRole("button", { name: "Remove payment of USD 640.00 on 05 Oct 2026" }));
    const dialog = screen.getByRole("dialog", { name: "Remove payment" });
    expect(valueOfNamedInput(dialog, "reversalDate")).toBe("2026-10-05");
    expect(within(dialog).getByText("Choose why to remove it.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Remove payment" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens the payment form for the invoice selected in the rent register", async () => {
    const invoice = tenantInvoice();
    const input = { ...data(), tenantInvoices: [invoice, { ...invoice, id: "other-invoice", invoiceNumber: "INV-OTHER" }] };
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })} organizationName="Pilot" view="rent" />);
    await userEvent.setup().click(screen.getByRole("button", { name: `Confirm collection for ${invoice.invoiceNumber}` }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(valueOfNamedInput(dialog, "invoiceId")).toBe(invoice.id));
    expect(within(dialog).queryByText("INV-OTHER")).toBeNull();
  });

  it.each([true, false])("shows the exact fee correction in the property account only for an authorized admin: %s", async (isSuperAdmin) => {
    const invoiceId = "30000000-0000-4000-8000-000000000001";
    const input = data();
    input.accountEntries = [{ id: "fee", source: { kind: "lease", id: "lease-1", invoiceId, reference: null }, amount: 25, category: "management_fee", createdAt: "2026-09-01", date: "2026-09-01", label: "Management fee", note: null, propertyId: "property-1", runningBalance: 50, sourceType: "management_fee_occurrence" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canCorrectFinance: true })} isSuperAdmin={isSuperAdmin} canViewLeases selectedPropertyId="property-1" organizationName="Pilot" view="account" />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Actions for Management fee/ }));
    if (isSuperAdmin) {
      const href = new URL(screen.getByRole("menuitem", { name: "Correct management fee" }).getAttribute("href")!, "http://localhost");
      expect(href.pathname).toBe("/leases/lease-1");
      expect(href.searchParams.get("invoiceId")).toBe(invoiceId);
      expect(href.searchParams.get("action")).toBe("correct-management-fee");
    } else {
      expect(screen.queryByRole("menuitem", { name: "Correct management fee" })).toBeNull();
      expect(screen.getByRole("menuitem", { name: "Open lease" })).toBeTruthy();
    }
  });

  it("offers property contribution and corrects the mapped withdrawal source", async () => {
    const user = userEvent.setup();
    const input = data();
    input.positions[0].availableWithdrawal = 0;
    input.accountEntries = [{ id: "composite-row", sourceWithdrawalId: "actual-withdrawal", source: { kind: "distribution", id: "actual-withdrawal", reference: null }, amount: 50, category: "withdrawal", createdAt: "2026-09-01", date: "2026-09-01", label: "Owner distribution", note: null, propertyId: "property-1", runningBalance: 0, sourceType: "property_withdrawal" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordOwnerCash: true, canCorrectFinance: true })} organizationName="Sokha Property Services" selectedPropertyId="property-1" view="account" />);
    expect(screen.getByRole("button", { name: "Record owner contribution" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /Actions for Owner distribution/ }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    await user.clear(screen.getByRole("textbox", { name: "Amount (USD)" }));
    await user.type(screen.getByRole("textbox", { name: "Amount (USD)" }), "45");
    await user.type(screen.getByRole("textbox", { name: "Reason for correction" }), "Correct amount recorded");
    await user.click(screen.getByRole("button", { name: "Review correction" }));
    expect(screen.getByRole("button", { name: "Confirm correction" })).toBeTruthy();
    expect(valueOfNamedInput(screen.getByRole("dialog"), "originalId")).toBe("actual-withdrawal");
  });

  it.each(["distribution", "contribution"] as const)("does not offer %s correction without payment permission", async kind => {
    const user = userEvent.setup();
    const input = data();
    input.accountEntries = [{ id: "source", source: { kind, id: "source", reference: null }, amount: 50, category: kind, createdAt: "2026-09-01", date: "2026-09-01", label: "Owner transaction", note: null, propertyId: "property-1", runningBalance: 0, sourceType: kind === "distribution" ? "property_withdrawal" : "owner_contribution" }];
    render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordOwnerCash: false, canCorrectFinance: true })} organizationName="Sokha Property Services" selectedPropertyId="property-1" view="account" />);
    await user.click(screen.getByRole("button", { name: /Actions for Owner transaction/ }));
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "View transaction" })).toBeTruthy();
  });

  it("summarizes owner balances in four columns and opens the full position on demand", async () => {
    const user = userEvent.setup();
    const input = data();
    const partialInvoice = tenantInvoice();
    partialInvoice.balanceDue = 540;
    partialInvoice.collectedByOwner = 0;
    partialInvoice.collectionRoute = "through_ips";
    partialInvoice.paidThroughIps = 100;
    partialInvoice.paymentStatus = "partly_paid";
    input.tenantInvoices = [partialInvoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="balances"
      />,
    );

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(["Property / owner", "Owner funds held by Sokha Property Services", "Available", "Action"]);
    expect(
      screen
        .getByRole("link", { name: "HOME — Riverside Home" })
        .getAttribute("href"),
    ).toBe("/properties/property-1/account");
    expect(
      screen.queryByRole("button", { name: "Owner invoice payment" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Pay owner" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "View balance for Sokha Owner" }),
    );
    const readOnlyDialog = screen.getByRole("dialog", {
      name: "Owner balance details",
    });
    expect(within(readOnlyDialog).getByText("Owner balance")).not.toBeNull();
    expect(
      within(readOnlyDialog).getByText("Owner owes Sokha Property Services"),
    ).not.toBeNull();
    expect(
      within(readOnlyDialog).getByRole("link", {
        name: "Open property account",
      }),
    ).not.toBeNull();
    await user.click(
      within(readOnlyDialog).getByRole("button", { name: "Close" }),
    );
    await user.click(screen.getByRole("tab", { name: "Tenants & companies" }));
    expect(screen.getByText("Partly paid")).not.toBeNull();

    cleanup();
    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordOwnerCash: true })}
        organizationName="Sokha Property Services"
        view="balances"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "View balance for Sokha Owner" }),
    );
    const balanceDialog = screen.getByRole("dialog", {
      name: "Owner balance details",
    });
    await user.click(
      within(balanceDialog).getByRole("button", {
        name: "Pay owner",
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Pay owner",
    });
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="ownerPersonId"]')
        ?.value,
    ).toBe("person-owner");
  });

  it("opens the paid-cost drawer from the workspace create intent", () => {
    render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities({ canSubmitExpense: true })}
        initialExpenseIntent="owner"
        organizationName="Sokha Property Services"
        view="expenses"
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Record property expense" }),
    ).not.toBeNull();
  });

  it("separates finance records with a restrained bordered surface", () => {
    const { container } = render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="balances"
      />,
    );

    const tableFrame = container.querySelector<HTMLElement>(
      '[data-slot="finance-table-frame"]',
    );

    expect(tableFrame).not.toBeNull();
    expect(tableFrame?.className).toContain("rounded-lg");
    expect(tableFrame?.className).toContain("border");
    expect(tableFrame?.className).toContain("bg-card");
    expect(tableFrame?.className).not.toContain("shadow-sm");
    expect(within(tableFrame!).getByRole("table")).not.toBeNull();
    expect(
      within(tableFrame!).getByRole("row", { name: /Riverside Home/ })
        .className,
    ).toContain("border-b");
  });

  it("lets the finance table scroll horizontally without an inner clipping layer", () => {
    const { container } = render(
      <FinanceOperationsScreen
        {...data()}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="balances"
      />,
    );

    const tableFrame = container.querySelector<HTMLElement>(
      '[data-slot="finance-table-frame"]',
    );

    expect(tableFrame).not.toBeNull();
    const table = within(tableFrame!).getByRole("table");
    expect(table.parentElement?.className).toContain("overflow-x-auto");
    expect(tableFrame?.className).not.toContain("overflow-auto");
    expect(tableFrame?.className).not.toContain("overflow-hidden");
    expect(table.parentElement?.getAttribute("aria-label")).toBe("Finance records");
    expect(table.parentElement?.getAttribute("tabindex")).toBe("0");
    expect(table.parentElement?.getAttribute("data-slot")).toBe(
      "table-container",
    );
    expect(table.parentElement?.parentElement).toBe(tableFrame);
  });

  it("names the property account activity scroll region for keyboard users", () => {
    const input = data();
    input.accountEntries = [
      {
        amount: 780,
        category: "rent_income",
        createdAt: "2026-08-05T08:00:00Z",
        date: "2026-08-05",
        id: "entry-1",
        label: "Rent income",
        note: "August rent",
        propertyId: "property-1",
        runningBalance: 780,
        sourceType: "tenant_invoice_payment",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        selectedPropertyId="property-1"
        view="account"
      />,
    );

    expect(
      screen.getByRole("region", { name: "Property account activity" }),
    ).not.toBeNull();
  });

  it("keeps the rent decision columns visible and removes repeated row metadata", () => {
    const input = data();
    const invoice = tenantInvoice();
    invoice.collectionRoute = "through_ips";
    invoice.occupantLabels = [invoice.recipientLabel];
    input.tenantInvoices = [invoice];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual([
      "Invoice",
      "Tenant / property",
      "Collected by",
      "Balance",
      "Status",
    ]);
    expect(screen.queryByText("Occupants: Sokha Trading Co.")).toBeNull();
    expect(screen.queryByText("Generated automatically")).toBeNull();
    expect(screen.getByLabelText("Sokha Property Services").textContent).toBe(
      "Sokha",
    );
  });

  it("keeps one invoice entry point per rent row", () => {
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordPayments: true })}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    const row = screen.getByRole("row", { name: /INV-202608-001/ });
    expect(within(row).getAllByRole("button", { name: /View invoice/ })).toHaveLength(1);
    expect(within(row).getByRole("button", { name: "Confirm collection for INV-202608-001" })).toBeTruthy();
    expect(
      within(row).getByRole("button", { name: "View invoice INV-202608-001" }),
    ).not.toBeNull();
  });

  it("uses one flat summary strip instead of card containers in finance registers", () => {
    const input = data();
    input.tenantInvoices = [tenantInvoice()];

    const { container } = render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        view="rent"
      />,
    );

    expect(
      screen.getByRole("region", { name: "Finance summary" }),
    ).not.toBeNull();
    expect(container.querySelector('[data-slot="card"]')).toBeNull();
  });

  it("orders same-day account entries by their balance calculation sequence", () => {
    const input = data();
    input.accountEntries = [
      {
        amount: 100,
        category: "rent_income",
        createdAt: "2026-08-13T09:00:00Z",
        date: "2026-08-13",
        id: "rent-1",
        label: "Rent received first",
        note: "Collected by IPS",
        propertyId: "property-1",
        runningBalance: 100,
        sourceType: "tenant_invoice_payment",
      },
      {
        amount: 50,
        category: "owner_expense",
        createdAt: "2026-08-13T10:00:00Z",
        date: "2026-08-13",
        id: "expense-1",
        label: "Cleaning recorded later",
        note: "Vendor",
        propertyId: "property-1",
        runningBalance: 50,
        sourceType: "ips_expense_responsibility",
      },
    ] as FinanceOperationsData["accountEntries"];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        selectedPropertyId="property-1"
        view="account"
      />,
    );

    const rows = screen.getAllByRole("row").map((row) => row.textContent ?? "");
    expect(
      rows.findIndex((row) => row.includes("Cleaning recorded later")),
    ).toBeLessThan(
      rows.findIndex((row) => row.includes("Rent received first")),
    );
  });

  it("separates account money in from money out with semantic color", () => {
    const input = data();
    input.accountEntries = [
      {
        amount: 825,
        category: "rent_income",
        createdAt: "2026-08-13T09:00:00Z",
        date: "2026-08-13",
        id: "rent-1",
        label: "Rent",
        note: "Collected by IPS",
        propertyId: "property-1",
        runningBalance: 1000,
        sourceType: "tenant_invoice_payment",
      },
      {
        amount: 125,
        category: "owner_expense",
        createdAt: "2026-08-12T09:00:00Z",
        date: "2026-08-12",
        id: "expense-1",
        label: "Repairs and maintenance",
        note: "Khmer Home Services",
        propertyId: "property-1",
        runningBalance: 175,
        sourceType: "ips_expense_responsibility",
      },
    ];

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        selectedPropertyId="property-1"
        view="account"
      />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Show correction history" }));
    expect(
      screen.getByRole("columnheader", { name: "Money in" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Money out" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Balance after" }),
    ).not.toBeNull();

    const rentRow = screen.getByRole("row", {
      name: /Rent Collected by IPS/,
    });
    const rentCells = within(rentRow).getAllByRole("cell");
    expect(rentCells[2].textContent).toContain("USD 825.00");
    expect(rentCells[2].querySelector(".text-success")).not.toBeNull();
    expect(rentCells[3].textContent).toContain("—");

    const expenseRow = screen.getByRole("row", {
      name: /Repairs and maintenance Khmer Home Services/,
    });
    const expenseCells = within(expenseRow).getAllByRole("cell");
    expect(expenseCells[2].textContent).toContain("—");
    expect(expenseCells[3].textContent).toContain("USD 125.00");
    expect(expenseCells[3].querySelector(".text-destructive")).not.toBeNull();
    expect(expenseCells[3].textContent).not.toContain("-");
  });

  it("distinguishes the owner balance from cash available to distribute", async () => {
    const user = userEvent.setup();
    const input = data();

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities({ canRecordOwnerCash: true })}
        canViewPropertyRecords
        organizationName="Sokha Property Services"
        selectedPropertyId="property-1"
        view="account"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Owner account" }),
    ).not.toBeNull();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb)
        .getByRole("link", { name: "Properties" })
        .getAttribute("href"),
    ).toBe("/properties");
    expect(
      within(breadcrumb)
        .getByRole("link", { name: "HOME — Riverside Home" })
        .getAttribute("href"),
    ).toBe("/properties/property-1");
    expect(within(breadcrumb).getByText("Owner account")).not.toBeNull();

    const summary = screen.getByRole("region", { name: "Account position" });
    expect(summary.className).toContain("pt-5");
    expect(summary.className).toContain("rounded-xl");
    expect(summary.className).toContain("bg-card");
    expect(summary.className).toContain("shadow-sm");
    expect(within(summary).getByText("Owner balance")).not.toBeNull();
    expect(
      within(summary).getByText("Money held for the owner minus what the owner still owes"),
    ).not.toBeNull();
    expect(within(summary).getByText("Ready to pay owner")).not.toBeNull();
    expect(
      within(summary).getByText("The most you can pay the owner now"),
    ).not.toBeNull();
    expect(within(summary).queryByText("Running balance")).toBeNull();
    expect(within(summary).queryByText("Owner funds held")).toBeNull();
    expect(within(summary).queryByText("Owner owes Sokha Property Services")).toBeNull();

    const action = within(summary).getByRole("button", {
      name: "Pay owner",
    });
    await user.click(action);
    const dialog = screen.getByRole("dialog", {
      name: "Pay owner",
    });
    expect(
      within(dialog).queryByRole("navigation", { name: "Setup progress" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).not.toBeNull();
  });

  it("surfaces a nonzero owner amount due as an account warning", () => {
    const input = data();
    input.positions[0].ownerOwesIps = 125;

    render(
      <FinanceOperationsScreen
        {...input}
        {...financeCapabilities()}
        organizationName="Sokha Property Services"
        selectedPropertyId="property-1"
        view="account"
      />,
    );

    const warning = screen.getByRole("status", { name: "Owner owes Sokha Property Services" });
    expect(within(warning).getByText("Owner owes Sokha Property Services")).not.toBeNull();
    expect(within(warning).getByText("USD 125.00")).not.toBeNull();
  });
});

function valueOfNamedInput(container: Element, name: string) {
  return container.querySelector<HTMLInputElement>(`input[name="${name}"]`)
    ?.value;
}

function data(): FinanceOperationsData {
  return {
    accountEntries: [],
    expenseAccounts: [
      {
        accountClass: "expense",
        accountSubtype: "expense",
        displayName: "Cleaning",
        id: "account-expense-cleaning",
        propertyId: null,
      },
    ],
    expenseSubmissions: [],
    financeCategories: [
      {
        archivedAt: null,
        code: "cleaning",
        displayLabel: "Cleaning",
        id: "category-owner-cleaning",
        isActive: true,
        isDefault: true,
        namespace: "owner_expense",
        reportingGroup: "maintenance",
        sortOrder: 10,
      },
      {
        archivedAt: null,
        code: "utilities",
        displayLabel: "Utilities",
        id: "category-owner-utilities",
        isActive: true,
        isDefault: true,
        namespace: "owner_expense",
        reportingGroup: "utilities",
        sortOrder: 20,
      },
      {
        archivedAt: null,
        code: "repairs_maintenance",
        displayLabel: "Repairs and maintenance",
        id: "category-owner-repairs",
        isActive: true,
        isDefault: true,
        namespace: "owner_expense",
        reportingGroup: "maintenance",
        sortOrder: 30,
      },
      {
        archivedAt: null,
        code: "other",
        displayLabel: "Other",
        id: "category-owner-other",
        isActive: true,
        isDefault: true,
        namespace: "owner_expense",
        reportingGroup: "other",
        sortOrder: 40,
      },
      {
        archivedAt: null,
        code: "cleaning",
        displayLabel: "Cleaning",
        id: "category-tenant-cleaning",
        isActive: true,
        isDefault: true,
        namespace: "tenant_billing",
        reportingGroup: "other",
        sortOrder: 10,
      },
      {
        archivedAt: null,
        code: "utilities",
        displayLabel: "Utilities",
        id: "category-tenant-utilities",
        isActive: true,
        isDefault: true,
        namespace: "tenant_billing",
        reportingGroup: "utility_reimbursement",
        sortOrder: 20,
      },
      {
        archivedAt: null,
        code: "repairs_maintenance",
        displayLabel: "Repairs and maintenance",
        id: "category-tenant-repairs",
        isActive: true,
        isDefault: true,
        namespace: "tenant_billing",
        reportingGroup: "other",
        sortOrder: 30,
      },
      {
        archivedAt: null,
        code: "other",
        displayLabel: "Other",
        id: "category-tenant-other",
        isActive: true,
        isDefault: true,
        namespace: "tenant_billing",
        reportingGroup: "other",
        sortOrder: 40,
      },
    ],
    leases: [
      {
        billing: null,
        endDate: "2027-07-31",
        expectedCurrentBillingRuleId: null,
        id: "lease-1",
        monthlyRent: 780,
        ownerLabel: "Sokha Owner",
        ownerPersonId: "person-owner",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        startDate: "2026-08-01",
        status: "active",
        tenantLabel: "Dara Tenant",
        tenantPersonId: "person-tenant",
        unitId: "unit-1",
        unitLabel: "HOME — Unit 01",
      },
    ],
    ownerInvoices: [],
    leaseChargeAccounts: [
      {
        accountClass: "income",
        accountSubtype: "other_income",
        defaultRoleCodes: [],
        displayName: "Other tenant income",
        id: "account-income-other",
        propertyId: null,
        systemRoleCode: null,
      },
      {
        accountClass: "income",
        accountSubtype: "income",
        defaultRoleCodes: ["rental_income"],
        displayName: "Rental income",
        id: "account-income-rent",
        propertyId: null,
        systemRoleCode: "rental_income",
      },
    ],
    leaseDepositAccounts: [
      {
        accountClass: "liability",
        accountSubtype: "current_liability",
        displayName: "Security deposits",
        id: "account-liability-deposits",
        propertyId: null,
      },
    ],
    peopleOptions: [
      {
        id: "person-tenant",
        label: "Dara Tenant",
        partyType: "individual",
      },
      {
        id: "person-company",
        label: "Sokha Trading Co.",
        partyType: "company",
      },
    ],
    positions: [
      {
        availableWithdrawal: 502,
        cashHeldByIps: 502,
        ownerLabel: "Sokha Owner",
        ownerOwesIps: 0,
        ownerPersonId: "person-owner",
        propertyId: "property-1",
        propertyLabel: "HOME — Riverside Home",
        runningBalance: 502,
      },
    ],
    payFromAccounts: [
      {
        accountClass: "asset",
        accountSubtype: "bank",
        displayName: "Company-collected funds",
        id: "account-bank-operating",
        propertyId: "property-1",
      },
      {
        accountClass: "liability",
        accountSubtype: "credit_card",
        displayName: "Company card",
        id: "account-card-company",
        propertyId: null,
      },
    ],
    propertyOptions: [{ id: "property-1", label: "HOME — Riverside Home" }],
    reconciliationSources: [
      { id: "source-1", label: "BANK · Operating", propertyId: "property-1" },
    ],
    rentGenerationExceptions: [],
    tenantInvoices: [],
    unitOptions: [
      { id: "unit-1", label: "HOME — Unit 01", propertyId: "property-1" },
    ],
  };
}

function tenantInvoice(): FinanceOperationsData["tenantInvoices"][number] {
  return {
    balanceDue: 640,
    billingPeriodEnd: "2026-08-31",
    billingPeriodStart: "2026-08-01",
    collectedByOwner: 0,
    collectionRoute: "direct_to_owner",
    dueDate: "2026-08-05",
    id: "invoice-1",
    generationSource: "scheduled",
    invoiceNumber: "INV-202608-001",
    isProrated: false,
    issueDate: "2026-08-01",
    leaseId: "lease-1",
    lines: [
      {
        amount: 640,
        balanceDue: 640,
        id: "line-1",
        label: "Rent",
        lineType: "rent",
      },
    ],
    occupantLabels: ["Dara Tenant"],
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
    propertyLabel: "HOME — Riverside Home",
    recipientLabel: "Sokha Trading Co.",
    settlements: [],
    totalAmount: 640,
    unitId: "unit-1",
    unitLabel: "HOME — Unit 01",
  };
}

function financeCapabilities(
  overrides: Partial<{
    canConfigureRent: boolean;
    canCorrectFinance: boolean;
    canRecordOwnerCash: boolean;
    canRecordPayments: boolean;
    canRecoverRent: boolean;
    canReviewExpense: boolean;
    canReverseExpense: boolean;
    canRetryCurrentRent: boolean;
    canSubmitExpense: boolean;
  }> = {},
) {
  return {
    canConfigureRent: false,
    canCorrectFinance: false,
    canRecordOwnerCash: false,
    canRecordPayments: false,
    canRecoverRent: false,
    canReviewExpense: false,
    canReverseExpense: false,
    canRetryCurrentRent: false,
    canSubmitExpense: false,
    ...overrides,
  };
}

function billing(): NonNullable<
  FinanceOperationsData["leases"][number]["billing"]
> {
  return {
    billingRecipientKind: "individual",
    billingRecipientPersonId: "person-tenant",
    chargeManagementFeeWhenActive: true,
    chargeThroughLeaseEnd: true,
    collectionRoute: "through_ips",
    effectiveFrom: "2026-08-01",
    effectiveTo: "2027-07-31",
    finalPeriodProratedAmount: null,
    firstPeriodProratedAmount: null,
    fullManagementFeeDuringProration: true,
    id: "billing-1",
    leaseEndProrationRule: "actual_days",
    leaseStartProrationRule: "actual_days",
    managementFeeMode: "percentage",
    managementFeeValue: 10,
    midPeriodRentChangeRule: "next_full_month",
    rentCalculationTimezone: "Asia/Bangkok",
    shortMonthDueDayRule: "last_calendar_day",
  };
}

function editableExpense(status: "approved" | "submitted") {
  const base = expenseSubmission(status);
  return { ...base, transactionId: "transaction-1", externalPayeeLabel: base.vendorLabel, payFromAccountId: "account-operating", lines: [{
    amount: base.internalCost, internalMarkup: base.internalMarkup, customerTotal: base.customerTotal,
    category: base.category, categoryAccountId: "account-expense-cleaning", description: "Original repair description",
    ownerCashAmount: null, propertyId: base.propertyId, propertyLabel: base.propertyLabel,
    submissionId: base.id, unitId: base.unitId, unitLabel: base.unitLabel,
  }] };
}

function expenseSubmission(
  status: FinanceOperationsData["expenseSubmissions"][number]["status"],
): FinanceOperationsData["expenseSubmissions"][number] {
  return {
    category: "repairs_maintenance",
    customerTotal: 220,
    date: "2026-08-08",
    fundingSourceLabel: "BANK - Operating",
    id: "expense-submission-1",
    internalCost: 200,
    internalMarkup: 20,
    propertyId: "property-1",
    propertyLabel: "HOME - Riverside Home",
    reference: "Receipt 42",
    responsibility: "owner",
    reviewedAt: null,
    reviewReason: null,
    reversalReason: null,
    sourceId: null,
    sourceType: "general",
    status,
    submittedAt: "2026-08-08T08:00:00Z",
    submittedByLabel: "finance.member@nestory.com",
    submittedByUserId: "finance-member-user-1",
    unitId: "unit-1",
    unitLabel: "HOME - Unit 01",
    vendorLabel: "Sokha Repairs",
  };
}

it("shows full-result totals and pagination while rendering only the current invoice page", () => {
  const input = data();
  input.tenantInvoices = [tenantInvoice()];
  input.tenantInvoicePage = {
    pagination: { page: 26, pageSize: 50, from: 1251, to: 1251, totalCount: 1251, totalPages: 26 },
    totalVisibleCount: 1251, totalsByCurrency: [{ currency: "USD", collected: 3075, outstanding: 12822.75 }],
    propertyOptions: [{ id: "property-1", label: "Home" }, { id: "property-2", label: "Other home" }],
  };
  navigation.pathname = "/rent-income";
  navigation.searchParams = new URLSearchParams("page=26&status=open&q=Morgan");
  render(<FinanceOperationsScreen {...input} {...financeCapabilities()} organizationName="IPS" view="rent" />);
  const summary = screen.getByRole("region", { name: "Finance summary" });
  expect(summary.textContent).toContain("USD 12,822.75");
  expect(summary.textContent).toContain("USD 3,075.00");
  expect(screen.getByText("Page 26 of 26")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/rent-income?page=25&status=open&q=Morgan");
  expect(screen.getAllByRole("button", { name: /View invoice/ })).toHaveLength(1);
});

it("keeps an off-page report selection current after refresh and hides it after scope navigation", () => {
  const input = data();
  input.tenantInvoices = [];
  input.selectedTenantInvoice = { ...tenantInvoice(), id: "report-invoice" };
  const element = () => <FinanceOperationsScreen {...input} {...financeCapabilities()} initialInvoiceId="report-invoice" organizationName="IPS" view="rent" />;
  const view = render(element());
  expect(screen.getByRole("dialog").textContent).toContain("INV-202608-001");
  input.selectedTenantInvoice = { ...input.selectedTenantInvoice, balanceDue: 0, paymentStatus: "paid", collectedByOwner: 640 };
  view.rerender(element());
  expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /Record tenant payment/ })).toBeNull();
  input.selectedTenantInvoice = undefined;
  view.rerender(element());
  expect(screen.queryByRole("dialog")).toBeNull();
});

const manualChargeContextMock = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../manual-charge-invoice-context", () => ({ loadManualChargeInvoiceContext: manualChargeContextMock.load }));

it("verifies an invoice outside the filtered page before allowing a manual charge and inherits its future due date", async () => {
  const user = userEvent.setup();
  const financialContext = { generation: 3, status: "open" as const, financial_start_date: "2026-10-01", enforced: true };
  vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context: financialContext }) } as Response);
  let resolveInvoice!: (value: { id: string; invoiceNumber: string; dueDate: string; hasRentLine: boolean }) => void;
  manualChargeContextMock.load.mockReturnValueOnce(new Promise(resolve => { resolveInvoice = resolve; }));
  const input = data();
  input.tenantInvoices = [];
  input.tenantInvoicePage = {
    pagination: { page: 1, pageSize: 50, from: 0, to: 0, totalCount: 0, totalPages: 1 },
    totalVisibleCount: 1251, totalsByCurrency: [], propertyOptions: [],
  };
  navigation.pathname = "/rent-income";
  navigation.searchParams = new URLSearchParams("page=27&status=open&q=no-match");
  render(<FinancialWriteProvider organizationId="org" context={financialContext}>
    <FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })}
      organizationName="IPS" scope={{ id: "property-1", kind: "property", label: "Home", propertyId: "property-1", propertyLabel: "Home" }} view="rent" />
  </FinancialWriteProvider>);
  await user.click(screen.getByRole("button", { name: "Bill tenant" }));
  const dialog = screen.getByRole("dialog", { name: "Bill tenant" });
  expect(within(dialog).getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", true);
  expect(dialog.querySelector('input[name="dueDate"]')).toBeNull();
  expect(manualChargeContextMock.load).toHaveBeenLastCalledWith({ leaseId: "lease-1", billingPeriod: getBusinessDateValue().slice(0, 7) }, expect.any(FormData));
  expect(manualChargeContextMock.load.mock.lastCall?.[1].get("__financialGeneration")).toBe("3");
  resolveInvoice({ id: "outside-page-paid", invoiceNumber: "OLD-PAID-INVOICE", dueDate: "2099-12-25", hasRentLine: true });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", false));
  const dueDate = dialog.querySelector<HTMLInputElement>('input[name="dueDate"]');
  expect(dueDate?.type).toBe("hidden");
  expect(dueDate?.value).toBe("2099-12-25");
  expect(within(dialog).getByText(/OLD-PAID-INVOICE/)).toBeTruthy();
});

it("sends rent to a rent bill instead of saving it as another charge", async () => {
  const user = userEvent.setup();
  const month = getBusinessDateValue().slice(0, 7);
  const scope = { id: "property-1", kind: "property" as const, label: "Riverside", propertyId: "property-1", propertyLabel: "Riverside" };
  const input = data();
  input.tenantInvoices = [];
  const view = render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })}
    organizationName="IPS" view="transactions" scope={scope} />);
  await user.click(screen.getByRole("button", { name: "Add charge" }));
  let dialog = screen.getByRole("dialog");
  expect(dialog.querySelector<HTMLInputElement>('input[name="categoryAccountId"]')?.value).toBe("account-income-rent");
  const warning = within(dialog).getByRole("alert");
  expect(warning.textContent).toContain("has no rent bill for");
  expect(warning.textContent).toContain("For another charge, choose another category.");
  expect(within(warning).getByRole("link", { name: "Open lease rent" }).getAttribute("href")).toBe("/leases/lease-1?section=rent");
  expect(within(dialog).getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", true);
  await user.click(within(dialog).getByRole("combobox", { name: "Category" }));
  await user.click(screen.getByRole("option", { name: "Other tenant income" }));
  expect(within(dialog).queryByRole("alert")).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", false);
  view.unmount();

  input.tenantInvoices = [{ ...tenantInvoice(), billingPeriodStart: `${month}-01`, billingPeriodEnd: `${month}-28` }];
  render(<FinanceOperationsScreen {...input} {...financeCapabilities({ canRecordPayments: true })}
    organizationName="IPS" view="transactions" scope={scope} />);
  await user.click(screen.getByRole("button", { name: "Add charge" }));
  dialog = screen.getByRole("dialog");
  expect(dialog.querySelector<HTMLInputElement>('input[name="categoryAccountId"]')?.value).toBe("account-income-rent");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Bill tenant" })).toHaveProperty("disabled", false);
});
