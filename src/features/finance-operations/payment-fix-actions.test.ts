import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  operate: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
  record: vi.fn(),
  confirm: vi.fn(),
  pdf: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceCorrectionContext: mocks.context, requireFinanceOperationContext: mocks.operate }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("./actions", () => ({ recordTenantInvoicePaymentAction: mocks.record, confirmOwnerCollectionAction: mocks.confirm, retryTenantReceiptPdfAction: mocks.pdf }));

import { fixTenantPaymentAction, removeTenantPaymentAction } from "./payment-fix-actions";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";

const settlementId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "00000000-0000-4000-8000-000000000002";
const replacement = "00000000-0000-4000-8000-000000000010";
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
    vi.resetAllMocks();
    mocks.context.mockResolvedValue({ organizationId: "org" });
    mocks.rpc.mockResolvedValue({ data: replacement, error: null });
    mocks.pdf.mockResolvedValue({ status: "success", publicationStatus: "published" });
  });

  describe("Pilot rent date corrections", () => {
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

  it.each(["through_ips", "direct_to_owner"])("saves a combined edit as one checked command for %s", async route => {
    const result = await fixTenantPaymentAction({}, form({ route, amount: "411.05", reference: "correct reference" }));
    expect(result).toMatchObject({ status: "success", paymentId: replacement });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("correct_rent_payment", {
      p_organization_id: "org", p_route: route, p_invoice_id: invoiceId, p_payment_id: settlementId,
      p_original_date: "2026-11-03", p_original_amount: 500, p_original_reference: "ABA 1",
      p_corrected_date: "2026-10-28", p_amount: 411.05, p_reference: "correct reference",
      p_idempotency_key: "payment-fix-test",
    });
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.pdf).toHaveBeenCalledTimes(route === "through_ips" ? 1 : 0);
    expect(mocks.revalidate).toHaveBeenCalledWith("/balances", "layout");
    expect(mocks.revalidate).toHaveBeenCalledWith("/reports", "layout");
  });

  it("uses the guarded Pilot date command even without a shortcut marker", async () => {
    mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID });
    await fixTenantPaymentAction({}, form());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("change_tenant_rent_receipt_date", expect.any(Object));
  });

  it.each([
    { oldCancelled: "1" }, { amount: "0" }, { amount: "5.201" }, { settlementDate: "2026-02-30" },
    { reference: "x".repeat(161) }, { settlementDate: "2026-11-03" }, { invoiceId: "bad" },
  ])("does not start an invalid, stale or unchanged correction %o", async overrides => {
    expect(await fixTenantPaymentAction({}, form(overrides))).toMatchObject({ status: "error" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it.each([
    ["payment_correction_source_changed", "payment changed"],
    ["payment_correction_exceeds_paid_lines", "original charges"],
    ["payment_correction_funding_review", "later charge"],
    ["payment_correction_unsupported", "between charges"],
    ["tenant_rent_date_account_review", "receiving account"],
    ["tenant_rent_date_owner_roster_changed", "owner record"],
    ["financial_generation_stale", "earlier financial session"],
    ["tenant_rent_date_owner_period_closed", "closed"],
    ["tenant_rent_date_before_payment_required", "on or before"],
    ["tenant_rent_date_funding_mismatch", "Nothing changed"],
    ["owner_money_already_paid_out", "Remove that payment to owner first"],
    ["dependent_owner_cash", "funds another payment"],
  ])("never falls back to separate cancellation or recording on %s", async (message, text) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message } });
    const result = await fixTenantPaymentAction({}, form({ amount: "475" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining(text) });
    expect(result).not.toHaveProperty("oldCancelled");
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.pdf).not.toHaveBeenCalled();
  });

  it("retries an interrupted edit with the same original identity and request key", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("Lost connection"));
    const data = form({ amount: "475" });
    expect(await fixTenantPaymentAction({}, data)).toMatchObject({ status: "error", message: expect.stringContaining("check payment history") });
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(await fixTenantPaymentAction({}, data)).toMatchObject({ status: "success", paymentId: replacement });
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
    expect(mocks.pdf).toHaveBeenCalledOnce();
  });

  it("does not repeat a payment on a receipt upload error", async () => {
    mocks.pdf.mockRejectedValueOnce(new Error("Storage unavailable"));
    const result = await fixTenantPaymentAction({}, form({ amount: "475" }));
    expect(result).toMatchObject({ status: "success", paymentId: replacement, publicationStatus: "failed" });
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each([null, "no-id", settlementId])("requires a new payment or reversal ID, received %s", async data => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    const result = await fixTenantPaymentAction({}, form({ amount: "475" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("check payment history") });
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(await removeTenantPaymentAction({}, form({ reversalDate: "2026-11-03", reason: "Entered twice" })))
      .toMatchObject({ status: "error", message: expect.stringContaining("check payment history") });
  });

  it("removes a payment on its own date with the picked reason", async () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ route: "through_ips", settlementId, reversalDate: "2026-10-05", reason: "Entered twice", idempotencyKey: "remove-test" })) data.set(key, value);
    expect(await removeTenantPaymentAction({}, data)).toEqual({ status: "success", message: "Payment removed. It stays in history." });
    expect(mocks.rpc).toHaveBeenCalledWith("reverse_rent_payment", expect.objectContaining({ p_route: "through_ips", p_payment_id: settlementId, p_reversal_date: "2026-10-05", p_reason: "Entered twice" }));
  });

  it("does not remove without a reason", async () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ route: "through_ips", settlementId, reversalDate: "2026-10-05", reason: "", idempotencyKey: "remove-test" })) data.set(key, value);
    expect(await removeTenantPaymentAction({}, data)).toMatchObject({ status: "error", message: "Choose why to remove it." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
