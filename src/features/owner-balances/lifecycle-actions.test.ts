import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectedReportCommandError } from "@/features/reports/report-command-result";
import { FINANCE_ERROR_FALLBACK } from "@/lib/finance/finance-error-message";

const mocks = vi.hoisted(() => ({
  requireCorrection: vi.fn(),
  requireOwnerClose: vi.fn(),
  requireOperation: vi.fn(),
  requireSuperAdmin: vi.fn(),
  revalidatePath: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/context", () => ({
  requireFinanceCorrectionContext: mocks.requireCorrection,
  requireFinanceOperationContext: mocks.requireOperation,
  requireOwnerCloseContext: mocks.requireOwnerClose,
  requireSuperAdminContext: mocks.requireSuperAdmin,
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}));

import {
  allocateOwnerEventAction,
  generateOwnerBalancePeriodAction,
  prepareOwnerStatementDraftAction,
  recordOwnerCashEventAction,
  recordOwnerDistributionAction,
  reverseOwnerInvoicePaymentAction,
  reversePropertyWithdrawalAction,
  transferOwnerBalanceComponentAction,
} from "@/features/owner-balances/lifecycle-actions";

const organizationId = "00000000-0000-4000-8000-000000000001";
const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";
const toOwnerId = "00000000-0000-4000-8000-000000000004";
const sourceLineId = "00000000-0000-4000-8000-000000000005";
const paymentId = "00000000-0000-4000-8000-000000000006";
const withdrawalId = "00000000-0000-4000-8000-000000000007";

describe("owner balance lifecycle actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireOperation.mockResolvedValue({ organizationId });
    mocks.requireOwnerClose.mockResolvedValue({ organizationId });
    mocks.requireCorrection.mockResolvedValue({ organizationId });
    mocks.requireSuperAdmin.mockResolvedValue({ organizationId });
    mocks.rpc.mockResolvedValue({ data: { status: "completed" }, error: null });
  });

  it("only returns a prepared statement when the checked monthly balance is ready", async () => {
    const fields = { currency: "USD", idempotencyKey: "prepare-period-0001", monthStart: "2026-10-01", ownerPersonId: ownerId, propertyId };
    mocks.rpc.mockResolvedValueOnce({ data: { status: "blocked" }, error: null });
    await expect(prepareOwnerStatementDraftAction(form(fields))).rejects.toThrow("owner_statement_draft_source_unresolved");
    mocks.rpc.mockResolvedValueOnce({ data: { status: "ready" }, error: null });
    await prepareOwnerStatementDraftAction(form(fields));
    expect(mocks.rpc).toHaveBeenLastCalledWith("prepare_pilot_owner_statement_draft", {
      p_organization_id: organizationId, p_property_id: propertyId, p_owner_person_id: ownerId,
      p_month_start: fields.monthStart, p_idempotency_key: fields.idempotencyKey,
    });
  });

  it("directs preparation to the earlier month when the database blocks a dependent draft", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "owner_statement_draft_earlier_month_unresolved" } });
    const error = await prepareOwnerStatementDraftAction(form({ currency: "USD", idempotencyKey: "prepare-dependent-0001",
      monthStart: "2026-10-01", ownerPersonId: ownerId, propertyId })).catch(error => error);
    expect(expectedReportCommandError(error)).toEqual({ status: "error",
      message: "An earlier month needs preparation. Open Manage statement, then Review earlier month to resolve it." });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("separates source allocation from close-period generation authority", async () => {
    await allocateOwnerEventAction(form({
      idempotencyKey: "allocate-source-0001",
      sourceLineId,
      sourceType: "owner_paid_cost",
    }));
    await generateOwnerBalancePeriodAction(form({
      currency: "USD",
      idempotencyKey: "generate-period-0001",
      monthStart: "2026-08-01",
      ownerPersonId: ownerId,
      propertyId,
    }));

    expect(mocks.requireOperation).toHaveBeenCalledOnce();
    expect(mocks.requireOwnerClose).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "allocate_owner_event", {
      p_idempotency_key: "allocate-source-0001",
      p_organization_id: organizationId,
      p_source_line_id: sourceLineId,
      p_source_type: "owner_paid_cost",
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "generate_owner_balance_period", {
      p_currency: "USD",
      p_idempotency_key: "generate-period-0001",
      p_month_start: "2026-08-01",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_property_id: propertyId,
    });
  });

  it("passes owner cash and distribution amounts as canonical decimal strings", async () => {
    await recordOwnerCashEventAction(form({
      amount: "900719925474.09",
      currency: "USD",
      eventDate: "2026-08-10",
      eventType: "owner_contribution",
      idempotencyKey: "owner-cash-event-0001",
      ownerPersonId: ownerId,
      propertyId,
      reason: "Owner funded reserve",
    }));
    await recordOwnerDistributionAction(form({
      amount: "40.01",
      currency: "USD",
      distributionDate: "2026-08-20",
      idempotencyKey: "owner-distribution-0001",
      ownerPersonId: ownerId,
      propertyId,
      reference: "BANK-40-01",
    }));

    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "record_owner_cash_event", {
      p_amount: "900719925474.09",
      p_currency: "USD",
      p_event_date: "2026-08-10",
      p_event_type: "owner_contribution",
      p_idempotency_key: "owner-cash-event-0001",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_property_id: propertyId,
      p_reason: "Owner funded reserve",
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "record_owner_distribution", {
      p_amount: "40.01",
      p_currency: "USD",
      p_distribution_date: "2026-08-20",
      p_idempotency_key: "owner-distribution-0001",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_property_id: propertyId,
      p_reference: "BANK-40-01",
    });
    expect(mocks.requireOperation).toHaveBeenCalledTimes(2);
  });

  it("saves an old payment through the command that checks its month", async () => {
    await recordOwnerDistributionAction(form({
      amount: "40.01", currency: "USD", distributionDate: "2026-08-20", idempotencyKey: "owner-distribution-0002",
      oldPaymentMonth: "2026-08", ownerPersonId: ownerId, propertyId, reference: "BANK-40-01",
    }));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_old_owner_payment", expect.objectContaining({
      p_distribution_date: "2026-08-20", p_old_month: "2026-08-01",
    }));
  });

  it("uses canCorrectFinance authority for both safe reversal paths", async () => {
    await reverseOwnerInvoicePaymentAction(form({
      idempotencyKey: "reverse-owner-payment-0001",
      ownerPaymentId: paymentId,
      reason: "Duplicate bank receipt",
      reversalDate: "2026-08-21",
    }));
    await reversePropertyWithdrawalAction(form({
      idempotencyKey: "reverse-withdrawal-0001",
      reason: "Bank transfer returned",
      reversalDate: "2026-08-22",
      withdrawalId,
    }));

    expect(mocks.requireCorrection).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "reverse_owner_invoice_payment", {
      p_idempotency_key: "reverse-owner-payment-0001",
      p_organization_id: organizationId,
      p_owner_payment_id: paymentId,
      p_reason: "Duplicate bank receipt",
      p_reversal_date: "2026-08-21",
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "reverse_property_withdrawal", {
      p_idempotency_key: "reverse-withdrawal-0001",
      p_organization_id: organizationId,
      p_reason: "Bank transfer returned",
      p_reversal_date: "2026-08-22",
      p_withdrawal_id: withdrawalId,
    });
  });

  it("keeps explicit component transfer behind Super Admin authority and exact evidence", async () => {
    await transferOwnerBalanceComponentAction(form({
      amount: "25.25",
      component: "ips_held_owner_cash",
      currency: "USD",
      effectiveDate: "2026-08-23",
      evidenceReference: "SIGNED-TRANSFER-001",
      evidenceSha256: "a".repeat(64),
      fromOwnerPersonId: ownerId,
      idempotencyKey: "owner-transfer-0001",
      propertyId,
      reason: "Signed beneficial ownership transfer",
      toOwnerPersonId: toOwnerId,
    }));

    expect(mocks.requireSuperAdmin).toHaveBeenCalledOnce();
    expect(mocks.requireOperation).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("transfer_owner_balance_component", {
      p_amount: "25.25",
      p_component: "ips_held_owner_cash",
      p_currency: "USD",
      p_effective_date: "2026-08-23",
      p_evidence_reference: "SIGNED-TRANSFER-001",
      p_evidence_sha256: "a".repeat(64),
      p_from_owner_person_id: ownerId,
      p_idempotency_key: "owner-transfer-0001",
      p_organization_id: organizationId,
      p_property_id: propertyId,
      p_reason: "Signed beneficial ownership transfer",
      p_to_owner_person_id: toOwnerId,
    });
  });

  it("rejects noncanonical money before resolving authority or invoking an RPC", async () => {
    await expect(recordOwnerCashEventAction(form({
      amount: "1.001",
      currency: "USD",
      eventDate: "2026-08-10",
      eventType: "owner_contribution",
      idempotencyKey: "owner-cash-event-0001",
      ownerPersonId: ownerId,
      propertyId,
      reason: "Owner funded reserve",
    }))).rejects.toThrow(/nonnegative amount/i);

    expect(mocks.requireOperation).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("explains a guarded reversal failure in plain words", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: {
        message: `dependent_owner_cash:[{"consumer_source_type":"owner_distribution","consumer_source_id":"${withdrawalId}","consumer_source_line_id":"${withdrawalId}","consumed_amount":"40.01"}]`,
      },
    });

    await expect(reverseOwnerInvoicePaymentAction(form({
      idempotencyKey: "reverse-owner-payment-0001",
      ownerPaymentId: paymentId,
      reason: "Duplicate bank receipt",
      reversalDate: "2026-08-21",
    }))).rejects.toThrow("This money was already used by a later Pay owner or expense. Reverse that one first, then try again.");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("revalidates the authoritative route only after a checked command succeeds", async () => {
    await allocateOwnerEventAction(form({
      idempotencyKey: "allocate-source-0001",
      sourceLineId,
      sourceType: "owner_paid_cost",
    }));

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/balances");
  });
});

function form(values: Record<string, string>) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}


describe("owner lifecycle form recovery", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.requireOperation.mockResolvedValue({ organizationId }); mocks.requireCorrection.mockResolvedValue({ organizationId }); mocks.requireSuperAdmin.mockResolvedValue({ organizationId }); mocks.rpc.mockResolvedValue({data: null, error: null}); });
  it("returns an inline amount error without attempting a financial write", async () => {
    const { recordOwnerCashEventFormAction } = await import("./lifecycle-form-actions");
    const result = await recordOwnerCashEventFormAction(form({amount: "0", currency: "USD", eventDate: "2026-10-01", eventType: "owner_contribution", idempotencyKey: "synthetic-amount-test", ownerPersonId: ownerId, propertyId, reason: "Synthetic test"}));
    expect(result).toMatchObject({status: "error", message: "Enter an amount greater than zero."});
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("keeps reversal authorization and exposes a recoverable business rejection", async () => {
    const { reversePropertyWithdrawalFormAction } = await import("./lifecycle-form-actions");
    mocks.rpc.mockResolvedValue({data: null, error: {message: "owner_distribution_already_reversed"}});
    const result = await reversePropertyWithdrawalFormAction(form({withdrawalId, reversalDate: "2026-10-02", reason: "Synthetic reversal", idempotencyKey: "synthetic-reversal-test"}));
    expect(mocks.requireCorrection).toHaveBeenCalledOnce();
    expect(result).toMatchObject({status: "error", message: expect.stringContaining("already been reversed")});
  });
});

describe("owner lifecycle form redirects", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("lets a sign-in redirect navigate instead of showing an error message", async () => {
    const { redirect } = await import("next/navigation");
    mocks.requireOperation.mockImplementation(async () => redirect("/login"));
    const { recordOwnerDistributionFormAction } = await import("./lifecycle-form-actions");
    await expect(recordOwnerDistributionFormAction(form({amount: "10", currency: "USD", distributionDate: "2026-10-01", idempotencyKey: "synthetic-redirect-test", ownerPersonId: ownerId, propertyId, reference: "R1"})))
      .rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("owner money errors staff see", () => {
  const draft = { currency: "USD", idempotencyKey: "prepare-pilot-0001", monthStart: "2026-11-01", ownerPersonId: ownerId, propertyId };
  const allocate = { idempotencyKey: "allocate-pilot-0001", sourceLineId, sourceType: "owner_paid_cost" };
  beforeEach(() => { vi.clearAllMocks(); mocks.requireOperation.mockResolvedValue({ organizationId }); mocks.requireOwnerClose.mockResolvedValue({ organizationId }); mocks.requireCorrection.mockResolvedValue({ organizationId }); });

  async function shown(promise: Promise<unknown>) {
    const error = await promise.then(() => null, (caught: unknown) => caught);
    const result = expectedReportCommandError(error);
    expect(result?.status).toBe("error");
    const message = (result as { message: string }).message;
    expect(message).not.toMatch(/[a-z]+_[a-z_]+/);
    return message;
  }

  it("Prepare draft: held money below zero tells staff what to check", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "insufficient_authoritative_held_cash" } });
    const error = await prepareOwnerStatementDraftAction(form(draft)).catch(error => error);
    expect(expectedReportCommandError(error)).toEqual({
      status: "error", nextStep: "reviewDeductions",
      message: "The owner had too little money on a deduction date. Check the existing receipts and deductions under Review payment timing.",
    });
  });

  it("Prepare draft: unknown database text gives the draft fallback", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "unexpected_internal_state: relation x" } });
    expect(await shown(prepareOwnerStatementDraftAction(form(draft)))).toBe(
      "The draft was not prepared. Refresh the page and click Prepare draft again, or ask a finance admin.");
  });

  it("Assign to owner balance: no finance access is explained", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "owner_allocation_queue_forbidden" } });
    expect(await shown(allocateOwnerEventAction(form(allocate)))).toBe(
      "You cannot see the money for this property, so this was not saved. Ask a finance admin.");
  });

  it("unknown errors use the shared fallback and busy errors ask to try again", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "brand_new_guard_failed" } });
    expect(await shown(allocateOwnerEventAction(form(allocate)))).toBe(FINANCE_ERROR_FALLBACK);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    expect(await shown(allocateOwnerEventAction(form(allocate)))).toMatch(/busy/i);
  });

  it("Pay owner and reversal forms return plain messages", async () => {
    const { recordOwnerDistributionFormAction, reverseOwnerInvoicePaymentFormAction } = await import("./lifecycle-form-actions");
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "insufficient_authoritative_held_cash" } });
    const pay = await recordOwnerDistributionFormAction(form({ amount: "10.00", currency: "USD", distributionDate: "2026-11-20", idempotencyKey: "pay-owner-pilot-0001", ownerPersonId: ownerId, propertyId, reference: "Bank 1" }));
    expect(pay).toEqual({ status: "error", message: "There is not enough owner money to pay this amount on this date. Check the amount and the date." });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "financial_month_locked" } });
    const reversal = await reverseOwnerInvoicePaymentFormAction(form({ idempotencyKey: "reverse-pilot-0001", ownerPaymentId: paymentId, reason: "Wrong date", reversalDate: "2026-11-21" }));
    expect(reversal).toMatchObject({ status: "error", message: expect.stringContaining("This month is closed.") });
  });
});
