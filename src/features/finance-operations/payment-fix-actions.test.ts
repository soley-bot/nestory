import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  operate: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
  tables: {} as Record<string, unknown>,
  record: vi.fn(),
  confirm: vi.fn(),
  pdf: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceCorrectionContext: mocks.context, requireFinanceOperationContext: mocks.operate }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc, from: (table: string) => {
  const result = () => { const value = mocks.tables[table]; return { data: (typeof value === "function" ? value() : value) ?? null, error: null }; };
  const query = { select: () => query, eq: () => query, is: () => query, in: () => query,
    maybeSingle: async () => result(), then: (resolve: (value: unknown) => void) => resolve(result()) };
  return query;
} }) }));
vi.mock("./actions", () => ({ recordTenantInvoicePaymentAction: mocks.record, confirmOwnerCollectionAction: mocks.confirm, retryTenantReceiptPdfAction: mocks.pdf }));

import { fixTenantPaymentAction, removeTenantPaymentAction } from "./payment-fix-actions";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";
import { NOT_CLEAR_SAVE_FAILED_MESSAGE } from "./not-clear";

const settlementId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "00000000-0000-4000-8000-000000000002";
const accountId = "00000000-0000-4000-8000-000000000003";
const otherAccountId = "00000000-0000-4000-8000-000000000009";

function form(overrides: Record<string, string | undefined> = {}) {
  const data = new FormData();
  const values: Record<string, string | undefined> = {
    route: "through_ips", settlementId, invoiceId,
    originalDate: "2026-11-03", originalAmount: "500.00", originalReference: "ABA 1",
    amount: "500.00", settlementDate: "2026-10-28", reference: "ABA 1",
    receivingAccountId: otherAccountId, idempotencyKey: "payment-fix-test", oldCancelled: "0",
    [FINANCIAL_GENERATION_FIELD]: "7",
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) if (value !== undefined) data.set(key, value);
  return data;
}

describe("fix tenant payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.context.mockResolvedValue({ organizationId: "org" });
    mocks.rpc.mockResolvedValue({ data: "reversal", error: null });
    mocks.record.mockResolvedValue({ status: "success", message: "Payment recorded.", paymentId: "new" });
    mocks.confirm.mockResolvedValue({ status: "success", message: "Owner collection confirmed." });
    mocks.tables = {
      tenant_invoice_payments: { reconciliation_source_id: "source-1" },
      finance_account_source_links: [{ account_id: accountId }],
      finance_accounts: { archived_at: null },
      financial_reconciliation_sources: { archived_at: null },
      tenant_invoice_payment_allocations: [{ invoice_line_id: "line-rent", amount: "500.00", allocation_order: 1 }],
      owner_collection_confirmation_allocations: [{ invoice_line_id: "line-rent", amount: "500.00", allocation_order: 1 }],
    };
  });

  describe("Pilot rent date corrections", () => {
    const replacement = "00000000-0000-4000-8000-000000000010";
    beforeEach(() => {
      mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID });
      mocks.rpc.mockResolvedValue({ data: replacement, error: null });
      mocks.pdf.mockResolvedValue({ status: "success", publicationStatus: "published" });
    });

    it("uses a single checked save, then publishes only the replacement receipt", async () => {
      const result = await fixTenantPaymentAction({}, form({ intent: "dateOnly" }));
      expect(result).toMatchObject({ status: "success", paymentId: replacement, publicationStatus: "published" });
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("change_tenant_rent_receipt_date", {
        p_organization_id: PILOT_ORGANIZATION_ID, p_invoice_id: invoiceId, p_payment_id: settlementId,
        p_original_date: "2026-11-03", p_corrected_date: "2026-10-28", p_idempotency_key: "payment-fix-test",
      });
      expect(mocks.operate).toHaveBeenCalledOnce();
      expect(mocks.record).not.toHaveBeenCalled();
      expect(Object.fromEntries(mocks.pdf.mock.calls[0][1])).toEqual({
        paymentId: replacement, [FINANCIAL_GENERATION_FIELD]: "7",
      });
      for (const path of ["/balances", "/reports", "/rent-income"]) {
        expect(mocks.revalidate).toHaveBeenCalledWith(path, "layout");
      }
    });

    it.each([
      ["financial_month_locked", "closed"],
      ["financial_generation_stale", "earlier financial session"],
      ["tenant_rent_date_dependent_cash", "funds another payment"],
      ["tenant_rent_date_owner_roster_changed", "owner record"],
      ["tenant_rent_date_source_changed", "payment changed"],
      ["tenant_rent_date_account_review", "receiving account"],
      ["tenant_rent_date_unsupported", "other charges"],
      ["tenant_rent_date_owner_period_closed", "owner statement is closed"],
      ["tenant_rent_date_fee_changed", "owner deduction"],
      ["tenant_rent_date_intervening_deduction", "before the new date"],
    ])("does not fall back to cancel and re-enter on %s", async (message, operatorText) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { message } });
      expect(await fixTenantPaymentAction({}, form({ intent: "dateOnly" }))).toMatchObject({
        status: "error", message: expect.stringContaining(operatorText),
      });
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.record).not.toHaveBeenCalled();
      expect(mocks.pdf).not.toHaveBeenCalled();
    });

    it.each([{ amount: "400" }, { reference: "edited" }, { route: "direct_to_owner" },
      { oldCancelled: "1" }, { settlementDate: "2026-11-03" }])("rejects date-only changes with %o", async override => {
      expect(await fixTenantPaymentAction({}, form({ intent: "dateOnly", ...override }))).toMatchObject({ status: "error" });
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.record).not.toHaveBeenCalled();
    });

    it("rejects the Pilot shortcut in another organization", async () => {
      mocks.context.mockResolvedValue({ organizationId: "other" });
      expect(await fixTenantPaymentAction({}, form({ intent: "dateOnly" }))).toMatchObject({ status: "error" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("does not invite a second posting if the PDF fails after saving", async () => {
      mocks.pdf.mockResolvedValue({ status: "error", message: "Receipt PDF unavailable." });
      expect(await fixTenantPaymentAction({}, form({ intent: "dateOnly" }))).toMatchObject({
        status: "success", paymentId: replacement, publicationStatus: "failed", message: expect.stringContaining("date saved"),
      });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    });
  });

  it("cancels the old payment on its own date, then records the new one", async () => {
    const result = await fixTenantPaymentAction({}, form());
    expect(result).toMatchObject({ status: "success", message: "Payment fixed. The old payment is kept in history.", paymentId: "new" });
    expect(mocks.rpc).toHaveBeenCalledWith("reverse_tenant_invoice_payment", {
      p_organization_id: "org", p_payment_id: settlementId, p_reversal_date: "2026-11-03",
      p_reason: "Payment fixed: date 2026-11-03 to 2026-10-28", p_idempotency_key: "payment-fix-test:cancel",
    });
    const recorded = mocks.record.mock.calls[0][1] as FormData;
    expect(Object.fromEntries(recorded)).toEqual({
      [FINANCIAL_GENERATION_FIELD]: "7", invoiceId, amount: "500.00", settlementDate: "2026-10-28",
      reference: "ABA 1", idempotencyKey: "payment-fix-test:new", receivingAccountId: accountId,
      "allocation:line-rent": "500.00",
    });
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.record.mock.invocationCallOrder[0]);
  });

  it("shares the new payment to the owner when staff had shared the old one", async () => {
    const sets = vi.fn()
      .mockReturnValueOnce([{ source_line_id: "alloc-1", idempotency_key: "owner-accounts:alloc-1" }])
      .mockReturnValue([]);
    mocks.tables.tenant_invoice_payment_allocations = [{ id: "alloc-1", invoice_line_id: "line-rent", amount: "500.00", allocation_order: 1 }];
    mocks.tables.tenant_invoice_lines = [{ id: "line-rent", line_type: "rent" }];
    mocks.tables.owner_event_allocation_sets = sets;

    const result = await fixTenantPaymentAction({}, form());
    expect(result).toMatchObject({ status: "success", message: "Payment fixed. The old payment is kept in history." });
    expect(mocks.rpc).toHaveBeenLastCalledWith("allocate_owner_event", {
      p_organization_id: "org", p_source_type: "tenant_rent_receipt", p_source_line_id: "alloc-1",
      p_idempotency_key: "payment-fix-test:new:owner:alloc-1",
    });
    expect(mocks.record.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder.at(-1)!);
  });

  it("shares only the lines that staff had shared before", async () => {
    mocks.tables.tenant_invoice_payment_allocations = [
      { id: "alloc-a", invoice_line_id: "line-a", amount: "300.00", allocation_order: 1 },
      { id: "alloc-b", invoice_line_id: "line-b", amount: "200.00", allocation_order: 2 },
    ];
    mocks.tables.tenant_invoice_lines = [{ id: "line-a", line_type: "rent" }, { id: "line-b", line_type: "rent" }];
    mocks.tables.owner_event_allocation_sets = vi.fn()
      .mockReturnValueOnce([{ source_line_id: "alloc-a", idempotency_key: "owner-accounts:alloc-a" }])
      .mockReturnValue([]);

    await fixTenantPaymentAction({}, form({ reference: "ABA 2" }));
    const shares = mocks.rpc.mock.calls.filter(call => call[0] === "allocate_owner_event");
    expect(shares).toEqual([["allocate_owner_event", expect.objectContaining({ p_source_line_id: "alloc-a", p_source_type: "tenant_rent_receipt" })]]);
  });

  it("registers owner-collected rent on the owner's account when the fix replaces a registered one", async () => {
    mocks.confirm.mockResolvedValue({ status: "success", message: "Owner collection confirmed.", paymentId: "new-confirmation" });
    mocks.tables.owner_collection_confirmation_allocations = [{ id: "oc-1", invoice_line_id: "line-rent", amount: "500.00", allocation_order: 1 }];
    mocks.tables.owner_event_allocation_sets = vi.fn()
      .mockReturnValueOnce([{ source_line_id: "oc-1", idempotency_key: "owner-accounts:oc-1" }])
      .mockReturnValue([]);

    await fixTenantPaymentAction({}, form({ route: "direct_to_owner", reference: "Cash" }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("allocate_owner_event", {
      p_organization_id: "org", p_source_type: "owner_direct_rent_receipt", p_source_line_id: "oc-1",
      p_idempotency_key: "payment-fix-test:new:owner:oc-1",
    });
  });

  it("checks the record-payment permission before cancelling anything", async () => {
    mocks.operate.mockRejectedValueOnce(new Error("NEXT_REDIRECT /no-access"));
    await expect(fixTenantPaymentAction({}, form({ reference: "ABA 2" }))).rejects.toThrow("no-access");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not cancel anything when the old account is closed", async () => {
    mocks.tables.finance_accounts = { archived_at: "2026-12-01T00:00:00Z" };
    const result = await fixTenantPaymentAction({}, form({ reference: "ABA 2" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("account this payment went into is closed") });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("does not cancel anything when the owner share cannot be read", async () => {
    mocks.tables.tenant_invoice_payment_allocations = null;
    const result = await fixTenantPaymentAction({}, form({ reference: "ABA 2" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("could not read the old payment") });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("moves an open Not clear mark to the new payment", async () => {
    mocks.tables.finance_entry_flags = { note: "Ask Thida which month", day_unknown: true };
    await fixTenantPaymentAction({}, form({ originalDate: "2026-11-01", settlementDate: "2026-11-01", reference: "ABA 2" }));
    const recorded = Object.fromEntries(mocks.record.mock.calls[0][1] as FormData);
    expect(recorded).toMatchObject({ notClear: "1", notClearNote: "Ask Thida which month", dayUnknown: "1" });
  });

  it("keeps the warning when the new payment could not be added to Not clear", async () => {
    mocks.tables.finance_entry_flags = { note: "Ask Thida which month", day_unknown: false };
    mocks.record.mockResolvedValueOnce({ status: "success", paymentId: "new", message: `Payment recorded. ${NOT_CLEAR_SAVE_FAILED_MESSAGE}` });
    const result = await fixTenantPaymentAction({}, form({ reference: "ABA 2" }));
    expect(result).toMatchObject({ status: "success", message: expect.stringContaining(NOT_CLEAR_SAVE_FAILED_MESSAGE) });
    expect(result.message).toContain("Payment fixed.");
  });

  it("drops the day-not-known mark when the date is changed, but keeps the note", async () => {
    mocks.tables.finance_entry_flags = { note: "Ask Thida which month", day_unknown: true };
    await fixTenantPaymentAction({}, form({ originalDate: "2026-11-01", settlementDate: "2026-11-14" }));
    const recorded = Object.fromEntries(mocks.record.mock.calls[0][1] as FormData);
    expect(recorded).toMatchObject({ notClear: "1", notClearNote: "Ask Thida which month" });
    expect(recorded.dayUnknown).toBeUndefined();
  });

  it("keeps the old payment marked as cancelled when a retry fails validation", async () => {
    const result = await fixTenantPaymentAction({}, form({ oldCancelled: "1", reference: "x".repeat(161) }));
    expect(result).toMatchObject({ status: "error", oldCancelled: true });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not share the new payment when only the fix itself shared the old one", async () => {
    mocks.tables.tenant_invoice_payment_allocations = [{ id: "alloc-1", invoice_line_id: "line-rent", amount: "500.00", allocation_order: 1 }];
    mocks.tables.tenant_invoice_lines = [{ id: "line-rent", line_type: "rent" }];
    mocks.tables.owner_event_allocation_sets = [{ source_line_id: "alloc-1", idempotency_key: "payment-fix-test:cancel:owner:alloc-1" }];

    await fixTenantPaymentAction({}, form({ oldCancelled: "1" }));
    expect(mocks.rpc).not.toHaveBeenCalledWith("allocate_owner_event", expect.anything());
  });

  it("uses the owner collection commands for owner-collected rent", async () => {
    await fixTenantPaymentAction({}, form({ route: "direct_to_owner", receivingAccountId: undefined, amount: "450" }));
    expect(mocks.rpc).toHaveBeenCalledWith("reverse_owner_collection_confirmation", expect.objectContaining({ p_confirmation_id: settlementId, p_reversal_date: "2026-11-03" }));
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("refuses to save when nothing changed", async () => {
    const result = await fixTenantPaymentAction({}, form({ settlementDate: "2026-11-03", amount: "500" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("Nothing changed") });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("stops before recording when the old payment cannot be cancelled", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Financial month is locked" } });
    const result = await fixTenantPaymentAction({}, form());
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("month is closed") });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("says the old payment is cancelled when the new one fails, and the retry only records", async () => {
    mocks.record.mockResolvedValueOnce({ status: "error", message: "This bill is already paid." });
    const first = await fixTenantPaymentAction({}, form());
    expect(first).toMatchObject({ status: "error", oldCancelled: true });
    expect(first.message).toContain("The old payment is cancelled, but the new one was not saved. This bill is already paid.");

    mocks.rpc.mockClear();
    const retry = await fixTenantPaymentAction({}, form({ oldCancelled: "1" }));
    expect(retry.status).toBe("success");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("keeps the original account and the charges it paid, even if another account is sent", async () => {
    mocks.tables.tenant_invoice_payment_allocations = [
      { invoice_line_id: "line-rent", amount: "300.00", allocation_order: 1 },
      { invoice_line_id: "line-water", amount: "200.00", allocation_order: 2 },
    ];
    await fixTenantPaymentAction({}, form({ amount: "450" }));
    const recorded = mocks.record.mock.calls[0][1] as FormData;
    expect(recorded.get("receivingAccountId")).toBe(accountId);
    expect(recorded.get("allocation:line-rent")).toBe("300.00");
    expect(recorded.get("allocation:line-water")).toBe("150.00");
  });

  it("stops before cancelling when the old payment's account is unclear", async () => {
    mocks.tables.finance_account_source_links = [{ account_id: accountId }, { account_id: otherAccountId }];
    const result = await fixTenantPaymentAction({}, form());
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("which account") });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("removes a payment on its own date with the picked reason", async () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ route: "through_ips", settlementId, reversalDate: "2026-10-05", reason: "Entered twice", idempotencyKey: "remove-test" })) data.set(key, value);
    expect(await removeTenantPaymentAction({}, data)).toEqual({ status: "success", message: "Payment removed. It stays in history." });
    expect(mocks.rpc).toHaveBeenCalledWith("reverse_tenant_invoice_payment", expect.objectContaining({ p_payment_id: settlementId, p_reversal_date: "2026-10-05", p_reason: "Entered twice" }));
  });

  it("does not remove without a reason", async () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ route: "through_ips", settlementId, reversalDate: "2026-10-05", reason: "", idempotencyKey: "remove-test" })) data.set(key, value);
    expect(await removeTenantPaymentAction({}, data)).toMatchObject({ status: "error", message: "Choose why to remove it." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
