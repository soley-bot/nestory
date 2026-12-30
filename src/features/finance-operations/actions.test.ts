import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TenantReceiptHistoryReviewRequiredError,
  tenantReceiptHistoryReviewMessage,
} from "@/features/finance-operations/documents/tenant-receipt-publication-error";

const {
  adminDownload,
  adminFrom,
  adminRpc,
  adminUpload,
  markReceiptPublicationFailed,
  publishTenantInvoiceArtifact,
  publishTenantReceiptArtifact,
  requireCurrentRentRetryContext,
  requireFinanceCorrectionContext,
  requireFinanceOperationContext,
  requireSuperAdminContext,
  requireFinanceReviewContext,
  requireFinancePostingContext,
  requireExpenseCorrectionContext,
  requireFinanceReversalContext,
  requireFinanceSubmissionContext,
  requireHistoricalRentRecoveryContext,
  requirePermission,
  requirePrivilegedStepUp,
  redirectInterrupt,
  revalidatePath,
  rpc,
  unstableRethrow,
  financialContext,
} = vi.hoisted(() => ({
  adminDownload: vi.fn(),
  adminFrom: vi.fn(),
  adminRpc: vi.fn(),
  adminUpload: vi.fn(),
  markReceiptPublicationFailed: vi.fn(),
  publishTenantInvoiceArtifact: vi.fn(),
  publishTenantReceiptArtifact: vi.fn(),
  requireCurrentRentRetryContext: vi.fn(),
  requireFinanceCorrectionContext: vi.fn(),
  requireFinanceOperationContext: vi.fn(),
  requireSuperAdminContext: vi.fn(),
  requireFinanceReviewContext: vi.fn(),
  requireFinancePostingContext: vi.fn(),
  requireExpenseCorrectionContext: vi.fn(),
  requireFinanceReversalContext: vi.fn(),
  requireFinanceSubmissionContext: vi.fn(),
  requireHistoricalRentRecoveryContext: vi.fn(),
  requirePermission: vi.fn(),
  requirePrivilegedStepUp: vi.fn(),
  redirectInterrupt: Object.assign(new Error("NEXT_REDIRECT"), {
    digest: "NEXT_REDIRECT;replace;/login;307;",
  }),
  revalidatePath: vi.fn(),
  rpc: vi.fn(),
  unstableRethrow: vi.fn(),
  financialContext: vi.fn(),
}));

vi.mock("./retain-expense-evidence", () => ({ retainExpenseEvidence: vi.fn().mockResolvedValue(null) }));

const findCostWarning = vi.hoisted(() => vi.fn());
vi.mock("./cost-warnings", () => ({ findCostWarning, readMonthCosts: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ unstable_rethrow: unstableRethrow }));
vi.mock("@/lib/auth/context", () => ({
  requireCurrentRentRetryContext,
  requireFinanceCorrectionContext,
  requireFinanceOperationContext,
  requireSuperAdminContext,
  requireFinanceReviewContext,
  requireFinancePostingContext,
  requireExpenseCorrectionContext,
  requireFinanceReversalContext,
  requireFinanceSubmissionContext,
  requireHistoricalRentRecoveryContext,
  requirePermission,
}));
vi.mock("@/lib/auth/privileged-step-up-guard", () => ({
  requirePrivilegedStepUp,
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: async () => ({ rpc }),
}));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ getFinancialWriteContext: financialContext }));
vi.mock("@/lib/db/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: adminRpc,
    storage: { from: adminFrom },
  }),
}));
vi.mock("@/features/finance-operations/documents/commercial-document-artifacts", () => ({
  markReceiptPublicationFailed,
  publishTenantInvoiceArtifact,
  publishTenantReceiptArtifact,
}));

import {
  createFinanceCategoryAction,
  confirmOwnerCollectionAction,
  createManualTenantChargeAction,
  publishTenantInvoicePdfAction,
  recordOwnerPaymentAction,
  recordTenantInvoicePaymentAction,
  recordWithdrawalAction,
  recoverLeaseRentPeriodAction,
  recoverRentGenerationExceptionAction,
  reverseOwnerCollectionConfirmationAction,
  reverseTenantInvoicePaymentAction,
  reverseExpenseAction,
  reviewExpenseAction,
  retryTenantReceiptPdfAction,
  saveLeaseBillingAction,
  submitExpenseAction,
  cancelExpenseAction,
  setFinanceCategoryArchivedAction,
  updateFinanceCategoryAction,
} from "@/features/finance-operations/actions";
import { validPdfBytes, validPdfFile } from "@/test-utils/upload-content";
import { FINANCE_BUSY_MESSAGE, FINANCE_ERROR_FALLBACK } from "@/lib/finance/finance-error-message";

const organizationId = "00000000-0000-4000-8000-000000000001";
const exceptionId = "00000000-0000-4000-8000-000000000002";
const invoiceId = exceptionId;
const leaseId = "00000000-0000-4000-8000-000000000006";
const propertyId = "00000000-0000-4000-8000-000000000003";
const sourceId = "00000000-0000-4000-8000-000000000004";
const submissionId = "00000000-0000-4000-8000-000000000005";
const actorId = "00000000-0000-4000-8000-000000000007";
const evidenceDocumentId = "00000000-0000-4000-8000-000000000008";
const evidenceObjectId = "00000000-0000-4000-8000-000000000009";
const foreignOrganizationId = "00000000-0000-4000-8000-000000000012";
const foreignInvoiceId = "00000000-0000-4000-8000-000000000013";
const secondPropertyId = "00000000-0000-4000-8000-000000000014";
const vendorPersonId = "00000000-0000-4000-8000-000000000015";

describe("rent generation recovery action", () => {
  beforeEach(() => {
    adminDownload.mockReset();
    adminFrom.mockReset();
    adminRpc.mockReset();
    adminUpload.mockReset();
    requireCurrentRentRetryContext.mockReset();
    requireFinanceOperationContext.mockReset();
    requireSuperAdminContext.mockReset();
    requireFinanceReviewContext.mockReset();
    requireFinancePostingContext.mockReset();
    requireExpenseCorrectionContext.mockReset();
    requireFinanceReversalContext.mockReset();
    requireFinanceSubmissionContext.mockReset();
    requireHistoricalRentRecoveryContext.mockReset();
    requirePermission.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requirePermission.mockResolvedValue({ organizationId });
    requireCurrentRentRetryContext.mockResolvedValue({ organizationId });
    requireFinanceOperationContext.mockResolvedValue({ organizationId, userId: actorId });
    requireFinanceSubmissionContext.mockResolvedValue({ organizationId, userId: actorId });
    requireHistoricalRentRecoveryContext.mockResolvedValue({ organizationId });
    requireFinanceReviewContext.mockResolvedValue({ organizationId });
    requireFinanceReversalContext.mockResolvedValue({ organizationId });
  });

  it("adds a manual tenant charge through the canonical checked invoice RPC", async () => {
    requirePermission.mockResolvedValue({ organizationId });
    rpc.mockResolvedValueOnce({
      data: { invoiceId: sourceId, leaseId, lineId: submissionId },
      error: null,
    });
    const formData = new FormData();
    formData.set("amount", "75.50");
    formData.set("billingPeriod", "2026-08");
    formData.set("chargeType", "utilities");
    formData.set("categoryAccountId", sourceId);
    formData.set("description", "Water bill");
    formData.set("dueDate", "2026-08-20");
    formData.set("idempotencyKey", "manual-charge-v1");
    formData.set("leaseId", leaseId);

    await expect(createManualTenantChargeAction({}, formData)).resolves.toMatchObject({
      message: "Charge added.",
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("create_manual_tenant_charge_with_account", {
      p_amount: 75.5,
      p_billing_period_start: "2026-08-01",
      p_category_account_id: sourceId,
      p_description: "Water bill",
      p_due_date: "2026-08-20",
      p_idempotency_key: "manual-charge-v1",
      p_lease_id: leaseId,
      p_organization_id: organizationId,
    });
    expect(requirePermission).toHaveBeenCalledWith("finance.record_payments");
    expect(revalidatePath).toHaveBeenCalledWith("/properties/[propertyId]/finance", "page");
    expect(revalidatePath).toHaveBeenCalledWith("/units/[unitId]/finance", "page");
  });

  it("passes an organization tenant-billing category code to the checked charge RPC", async () => {
    requirePermission.mockResolvedValue({ organizationId });
    rpc.mockResolvedValueOnce({
      data: { invoiceId: sourceId, leaseId, lineId: submissionId },
      error: null,
    });
    const formData = new FormData();
    formData.set("amount", "75.50");
    formData.set("billingPeriod", "2026-08");
    formData.set("categoryAccountId", sourceId);
    formData.set("description", "Reserved parking");
    formData.set("dueDate", "2026-08-20");
    formData.set("idempotencyKey", "custom-charge-v1");
    formData.set("leaseId", leaseId);

    await expect(createManualTenantChargeAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith(
      "create_manual_tenant_charge_with_account",
      expect.objectContaining({ p_category_account_id: sourceId }),
    );
  });

  it("uses the current-rent retry context and retries only the selected exception", async () => {
    rpc.mockResolvedValue({
      data: { invoiceId: "invoice-1", status: "generated" },
      error: null,
    });
    const formData = new FormData();
    formData.set("exceptionId", exceptionId);

    await expect(
      recoverRentGenerationExceptionAction({}, formData),
    ).resolves.toEqual({
      message: "Rent generation retried.",
      status: "success",
    });
    expect(requireCurrentRentRetryContext).toHaveBeenCalledOnce();
    expect(requirePermission).not.toHaveBeenCalled();
    expect(requireSuperAdminContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("recover_rent_generation_exception", {
      p_exception_id: exceptionId,
      p_organization_id: organizationId,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/rent-income");
  });

  it("returns the database-approved safe message when setup still blocks rent", async () => {
    rpc.mockResolvedValue({
      data: {
        code: "billing_recipient_invalid",
        message: "Select an active billing recipient for the lease.",
        status: "failed",
      },
      error: null,
    });
    const formData = new FormData();
    formData.set("exceptionId", exceptionId);

    await expect(
      recoverRentGenerationExceptionAction({}, formData),
    ).resolves.toEqual({
      message: "Select an active billing recipient for the lease.",
      status: "error",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("generates only the selected historical lease month", async () => {
    rpc.mockResolvedValue({
      data: { invoiceId: "invoice-1", status: "generated" },
      error: null,
    });
    const formData = new FormData();
    formData.set("billingPeriod", "2026-07");
    formData.set("leaseId", leaseId);

    await expect(recoverLeaseRentPeriodAction({}, formData)).resolves.toEqual({
      message: "Rent invoice ready for the selected month.",
      status: "success",
    });
    expect(requireHistoricalRentRecoveryContext).toHaveBeenCalledOnce();
    expect(requirePermission).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("recover_lease_rent_period", {
      p_billing_period_start: "2026-07-01",
      p_lease_id: leaseId,
      p_organization_id: organizationId,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/rent-income");
  });

  it.each(["Asia/Phnom_Penh", "America/Los_Angeles"])("leaves the selected lease's current month to the database when the organization uses %s", async (operationalTimezone) => {
    requireCurrentRentRetryContext.mockResolvedValue({ organizationId, operationalTimezone });
    financialContext.mockResolvedValue({ generation: 1, status: "open", automatic_rent_enabled: false });
    rpc.mockResolvedValue({ data: { status: "generated", invoiceId: "invoice-1" }, error: null });
    const form = new FormData(); form.set("billingPeriod", "current"); form.set("leaseId", leaseId); form.set("__financialGeneration", "1");
    expect(await recoverLeaseRentPeriodAction({}, form)).toMatchObject({ status: "success", message: "Rent invoice ready for the selected month." });
    expect(requireHistoricalRentRecoveryContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("generate_current_lease_rent", {
      p_organization_id: organizationId, p_lease_id: leaseId,
    });
  });

  it("only confirms a ready rent invoice when the generator identifies it", async () => {
    const form = new FormData();
    form.set("billingPeriod", "2026-07");
    form.set("leaseId", leaseId);
    for (const data of [null, { status: "skipped" }, { status: "generated", invoiceId: null }]) {
      rpc.mockResolvedValueOnce({ data, error: null });
      expect((await recoverLeaseRentPeriodAction({}, form)).status).toBe("error");
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not use current-month permission for automatic billing, stale forms or historical months", async () => {
    requireCurrentRentRetryContext.mockResolvedValue({ organizationId, operationalTimezone: "Asia/Phnom_Penh" });
    const form = new FormData(); form.set("billingPeriod", "current"); form.set("leaseId", leaseId); form.set("__financialGeneration", "1");
    for (const latest of [{ generation: 1, status: "open", automatic_rent_enabled: true }, { generation: 2, status: "open", automatic_rent_enabled: false }, { generation: 1, status: "frozen", automatic_rent_enabled: false }]) {
      financialContext.mockResolvedValue(latest);
      expect((await recoverLeaseRentPeriodAction({}, form)).status).toBe("error");
    }
    expect(rpc).not.toHaveBeenCalled();
    form.set("billingPeriod", "2026-01"); requireHistoricalRentRecoveryContext.mockRejectedValueOnce(Error("historical authority required"));
    await expect(recoverLeaseRentPeriodAction({}, form)).rejects.toThrow("historical authority required");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires historical authority for an explicit month even when it matches the organization calendar", async () => {
    const form = new FormData(); form.set("billingPeriod", new Date().toISOString().slice(0, 7)); form.set("leaseId", leaseId);
    requireHistoricalRentRecoveryContext.mockRejectedValueOnce(Error("historical authority required"));
    await expect(recoverLeaseRentPeriodAction({}, form)).rejects.toThrow("historical authority required");
    expect(requireCurrentRentRetryContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an invalid recovery month before authorization", async () => {
    const formData = new FormData();
    formData.set("billingPeriod", "July 2026");
    formData.set("leaseId", leaseId);

    await expect(
      recoverLeaseRentPeriodAction({}, formData),
    ).resolves.toMatchObject({
      message: "Choose a historical rent month.",
      status: "error",
    });
    expect(requireCurrentRentRetryContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an invalid exception identity before authorization or RPC access", async () => {
    const formData = new FormData();
    formData.set("exceptionId", "not-a-record");

    await expect(
      recoverRentGenerationExceptionAction({}, formData),
    ).resolves.toMatchObject({ status: "error" });
    expect(requirePermission).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects lease billing when explicit fee choices are missing", async () => {
    const formData = new FormData();
    formData.set("billingRecipientKind", "individual");
    formData.set("billingRecipientPersonId", actorId);
    formData.set("collectionRoute", "through_ips");
    formData.set("effectiveFrom", "2026-08-11");
    formData.set("idempotencyKey", "billing-test-key");
    formData.set("leaseId", leaseId);
    formData.set("managementFeeMode", "percentage");
    formData.set("managementFeeValue", "10");

    await expect(saveLeaseBillingAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requirePermission).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps explicit lease billing fee choices to authoritative booleans", async () => {
    rpc.mockResolvedValue({ data: "billing-1", error: null });
    const formData = new FormData();
    formData.set("billingRecipientKind", "individual");
    formData.set("billingRecipientPersonId", actorId);
    formData.set("chargeManagementFeeWhenActive", "yes");
    formData.set("chargeThroughLeaseEnd", "yes");
    formData.set("collectionRoute", "through_ips");
    formData.set("expectedCurrentBillingRuleId", "billing-current");
    formData.set("fullManagementFeeDuringProration", "no");
    formData.set("idempotencyKey", "billing-test-key");
    formData.set("leaseEndProrationRule", "actual_days");
    formData.set("leaseId", leaseId);
    formData.set("leaseStartProrationRule", "actual_days");
    formData.set("managementFeeMode", "percentage");
    formData.set("managementFeeValue", "10");
    formData.set("midPeriodRentChangeRule", "next_full_month");
    formData.set("rentCalculationTimezone", "Asia/Bangkok");
    formData.set("shortMonthDueDayRule", "last_calendar_day");

    await expect(saveLeaseBillingAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith(
      "save_lease_billing_rules",
      expect.objectContaining({
        p_billing_rule: expect.objectContaining({
          chargeManagementFeeWhenActive: true,
          chargeThroughLeaseEnd: true,
          fullManagementFeeDuringProration: false,
          rentCalculationTimezone: "Asia/Bangkok",
        }),
        p_expected_current_billing_rule_id: "billing-current",
      }),
    );
    expect(requirePermission).toHaveBeenCalledWith("leases.change_terms");
  });
});

describe("ordinary finance operation actions", () => {
  beforeEach(() => {
    requireFinanceCorrectionContext.mockReset();
    requireFinanceOperationContext.mockReset();
    requireFinanceReversalContext.mockReset();
    requireSuperAdminContext.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requireFinanceOperationContext.mockResolvedValue({ organizationId, userId: actorId });
    requireFinanceCorrectionContext.mockResolvedValue({ organizationId });
    requireFinanceReversalContext.mockResolvedValue({ organizationId });
    adminFrom.mockReturnValue({
      download: adminDownload,
      upload: adminUpload,
    });
    adminUpload.mockResolvedValue({ data: {}, error: null });
    adminDownload.mockResolvedValue({
      data: new Blob([validPdfBytes()], { type: "application/pdf" }),
      error: null,
    });
    adminRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({
      data:
        name === "get_paid_cost_evidence_object"
          ? {
              content_type: "application/pdf",
              metadata_size_bytes: validPdfBytes().byteLength,
              storage_object_id: evidenceObjectId,
              storage_object_version: "paid-cost-object-v1",
            }
          : {
              content_sha256:
                "50dc246b4ff9509811a23d9fcf7d6c8465ed2b4eed08aa049d9feae8e8afd526",
              document_id: evidenceDocumentId,
              size_bytes: validPdfBytes().byteLength,
              status: "registered",
              storage_path: args.p_storage_path,
            },
      error: null,
    }));
    rpc.mockResolvedValue({ data: "operation-id", error: null });
  });

  it.each([
    [recordTenantInvoicePaymentAction, tenantPaymentForm(), "record_tenant_invoice_payment_with_account"],
    [confirmOwnerCollectionAction, ownerCollectionForm(), "confirm_owner_collected_rent"],
    [recordOwnerPaymentAction, ownerPaymentForm(), "record_owner_invoice_payment"],
    [recordWithdrawalAction, withdrawalForm(), "record_owner_distribution"],
  ] as const)(
    "uses operation authority for %s",
    async (action, formData, rpcName) => {
      await expect(action({}, formData)).resolves.toMatchObject({ status: "success" });
      expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
      expect(requireSuperAdminContext).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith(rpcName, expect.objectContaining({
        p_organization_id: organizationId,
      }));
    },
  );

  it("records a withdrawal through the explicit-owner authoritative command", async () => {
    await expect(recordWithdrawalAction({}, withdrawalForm())).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("record_owner_distribution", {
      p_amount: "50.00",
      p_currency: "USD",
      p_distribution_date: "2026-08-09",
      p_idempotency_key: "owner-withdrawal-1",
      p_organization_id: organizationId,
      p_owner_person_id: sourceId,
      p_property_id: propertyId,
      p_reference: "Owner transfer",
    });
  });

  it.each([
    ["the month still has no payment", [{ month_start: "2026-08-01", answer: "already_paid" }], "2026-08", "success", "Payment to owner recorded."],
    ["someone already recorded it", [{ month_start: "2026-07-01", answer: null }], "2026-08", "error", "A payment to this owner is already recorded for August 2026. This payment was not saved again."],
    ["the date is in another month", [{ month_start: "2026-07-01", answer: null }], "2026-07", "error", "Choose a Payment date in July 2026."],
  ])("checks an old payment again before saving when %s", async (_name, months, oldPaymentMonth, status, message) => {
    rpc.mockImplementation(async (name: string) => ({ data: name === "list_owner_months_without_payment" ? months : "operation-id", error: null }));
    const formData = withdrawalForm();
    formData.set("oldPaymentMonth", oldPaymentMonth);
    await expect(recordWithdrawalAction({}, formData)).resolves.toMatchObject({ message, status });
    expect(rpc.mock.calls.filter(([name]) => name === "record_owner_distribution")).toHaveLength(status === "success" ? 1 : 0);
  });

  it("does not save an old payment when its month cannot be checked", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "private_database_detail" } });
    const formData = withdrawalForm();
    formData.set("oldPaymentMonth", "2026-08");
    const result = await recordWithdrawalAction({}, formData);
    expect(result.status).toBe("error");
    expect(result.message).not.toContain("private_database_detail");
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("records a payment to the owner for a month only and adds it to Not clear", async () => {
    const withdrawalId = "11111111-2222-4333-8444-555555555555";
    rpc.mockResolvedValueOnce({ data: { property_withdrawal_id: withdrawalId, status: "recorded" }, error: null });
    rpc.mockResolvedValueOnce({ data: "flag-id", error: null });
    const formData = withdrawalForm();
    formData.set("withdrawalDate", "2026-08-01");
    formData.set("dayUnknown", "1");
    formData.set("notClear", "1");
    formData.set("notClearNote", "Which bank account?");
    await expect(recordWithdrawalAction({}, formData)).resolves.toEqual({
      message: "Payment to owner recorded. Added to Not clear.", status: "success",
    });
    expect(rpc).toHaveBeenLastCalledWith("flag_finance_entry_not_clear", {
      p_day_unknown: true,
      p_note: "Which bank account?",
      p_organization_id: organizationId,
      p_source_id: withdrawalId,
      p_source_type: "property_withdrawal",
    });
  });

  it("refuses a month-only payment to the owner that is not on the 1st", async () => {
    const formData = withdrawalForm();
    formData.set("dayUnknown", "1");
    await expect(recordWithdrawalAction({}, formData)).resolves.toEqual({
      message: "Choose the month. The entry is saved on the 1st of that month.", status: "error",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["owner_cash_source_remediation_required", "Older owner money records for this property must be fixed first"],
    ["insufficient_authoritative_held_cash", "There is not enough owner money on this Payment date"],
    ["owner_distribution_exceeds_owner_balance", "more than the owner's balance"],
    ["backdated_owner_cash_consumer", "A later payment to owner or a closed month already uses this money"],
    ["financial_month_locked", "This month is closed"],
    ["owner_roster_missing", "No owner is set for this property"],
    ["owner_share_total_not_100", "do not add up to 100%"],
    ["owner_person_inactive", "One owner of this property is not active"],
    ["explicit_owner_not_in_effective_roster", "not an owner of this property on this Payment date"],
  ])("explains distribution failure %s without exposing database details", async (code, expected) => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: `${code}: private_database_detail`, details: "secret owner cash rows" } });
    const result = await recordWithdrawalAction({}, withdrawalForm());
    expect(result.status).toBe("error");
    expect(result.message).toContain(expected);
    expect(JSON.stringify(result)).not.toMatch(/private_database_detail|secret owner cash rows/);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("uses the first day with enough money when the payment day is not known", async () => {
    const withdrawalId = "11111111-2222-4333-8444-555555555555";
    rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "insufficient_authoritative_held_cash" } });
    rpc.mockResolvedValueOnce({ data: "2026-08-14", error: null });
    rpc.mockResolvedValueOnce({ data: { property_withdrawal_id: withdrawalId, status: "recorded" }, error: null });
    rpc.mockResolvedValueOnce({ data: "flag-id", error: null });
    const formData = withdrawalForm();
    formData.set("withdrawalDate", "2026-08-01");
    formData.set("dayUnknown", "1");
    const result = await recordWithdrawalAction({}, formData);
    expect(result.status).toBe("success");
    expect(result.message).toContain("the first day with enough owner money. Added to Not clear.");
    expect(rpc).toHaveBeenNthCalledWith(3, "record_owner_distribution", expect.objectContaining({ p_distribution_date: "2026-08-14" }));
    expect(rpc).toHaveBeenLastCalledWith("flag_finance_entry_not_clear", expect.objectContaining({
      p_day_unknown: false, p_note: "Payment day not known", p_source_id: withdrawalId,
    }));
  });

  it("says so when no day of the month has enough money", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "owner_distribution_exceeds_owner_balance" } });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    const formData = withdrawalForm();
    formData.set("withdrawalDate", "2026-08-01");
    formData.set("dayUnknown", "1");
    await expect(recordWithdrawalAction({}, formData)).resolves.toEqual({
      message: "There is not enough owner money in this month for this amount. Check the Amount and the month.",
      status: "error",
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each(["unknown_database_error: private_detail", "constructor"])("keeps unknown distribution failure %s generic", async (message) => {
    rpc.mockResolvedValueOnce({ data: null, error: { message } });
    expect(await recordWithdrawalAction({}, withdrawalForm())).toEqual({
      message: FINANCE_ERROR_FALLBACK, status: "error",
    });
  });

  it("does not serialize backend error details to finance clients", async () => {
    const sentinel = "service_role_secret finance_internal_constraint";
    rpc.mockResolvedValueOnce({ data: null, error: { message: sentinel } });

    const result = await recordOwnerPaymentAction({}, ownerPaymentForm());

    expect(result).toEqual({
      message: FINANCE_ERROR_FALLBACK,
      status: "error",
    });
    expect(result.message).not.toContain(sentinel);
    expect(result.message).not.toContain("service role secret");
  });

  it.each([
    ["65", "65.00"],
    ["65.5", "65.50"],
    ["900719925474.09", "900719925474.09"],
  ])(
    "preserves owner invoice payment %s as canonical decimal text",
    async (input, expected) => {
      const formData = ownerPaymentForm();
      formData.set("amount", input);

      await expect(recordOwnerPaymentAction({}, formData)).resolves.toMatchObject({
        status: "success",
      });
      expect(rpc).toHaveBeenCalledWith("record_owner_invoice_payment", {
        p_amount: expected,
        p_idempotency_key: "owner-payment-1",
        p_organization_id: organizationId,
        p_owner_invoice_id: submissionId,
        p_received_date: "2026-08-09",
        p_reference: "Owner transfer",
      });
    },
  );

  it.each(["65.001", "6.5e1", " 65.00 ", "01.00"])(
    "rejects noncanonical owner invoice payment input %s before authorization",
    async (input) => {
      const formData = ownerPaymentForm();
      formData.set("amount", input);

      await expect(recordOwnerPaymentAction({}, formData)).resolves.toMatchObject({
        status: "error",
      });
      expect(requireFinanceOperationContext).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("rejects an over-scale owner distribution before authorization", async () => {
    const formData = withdrawalForm();
    formData.set("amount", "50.001");

    await expect(recordWithdrawalAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requireFinanceOperationContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("explains the missing owner allocation when a rent payment cannot be reversed", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "tenant_payment_owner_allocation_required" } });
    expect(await reverseTenantInvoicePaymentAction({}, settlementReversalForm())).toMatchObject({
      status: "error", message: expect.stringContaining("Open it in Owner accounts first"),
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    [reverseTenantInvoicePaymentAction, "Reversal date cannot be before the payment date", "Choose the payment date"],
    [reverseOwnerCollectionConfirmationAction, "Reversal date cannot be before the confirmation date", "the day the owner got the rent"],
  ] as const)("explains the earliest allowed settlement reversal date", async (action, error, copy) => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: error } });
    expect(await action({}, settlementReversalForm())).toMatchObject({ status: "error", message: expect.stringContaining(copy) });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    [reverseTenantInvoicePaymentAction, "reverse_tenant_invoice_payment"],
    [reverseOwnerCollectionConfirmationAction, "reverse_owner_collection_confirmation"],
  ] as const)(
    "uses guarded ordinary-correction authority for %s",
    async (action, rpcName) => {
      await expect(action({}, settlementReversalForm())).resolves.toMatchObject({
        status: "success",
      });
      expect(requireFinanceCorrectionContext).toHaveBeenCalledOnce();
      expect(requireFinanceReversalContext).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith(rpcName, expect.objectContaining({
        p_organization_id: organizationId,
      }));
    },
  );
});

describe("tenant commercial document publication actions", () => {
  it.each(["100.005", "1e2", "0", "-1", "invalid", "1000000000000"])(
    "rejects an invalid explicit allocation %s instead of choosing automatic allocation", async value => {
      for (const [action, form] of [
        [recordTenantInvoicePaymentAction, tenantPaymentForm()],
        [confirmOwnerCollectionAction, ownerCollectionForm()],
      ] as const) {
        rpc.mockClear();
        form.set(`allocation:${invoiceId}`, value);
        expect(await action({}, form)).toMatchObject({ status: "error" });
        expect(rpc).not.toHaveBeenCalled();
      }
    },
  );

  it("saves early rent on the 1st of its month and keeps the real day in the note", async () => {
    const form = tenantPaymentForm();
    form.set("settlementDate", "2026-12-28");
    form.set("saveInRentMonth", "2027-01-01");
    form.set("reference", "ABA 12");
    await recordTenantInvoicePaymentAction({}, form);
    const saved = rpc.mock.calls.find(([name]) => name === "record_tenant_invoice_payment_with_account")![1];
    expect(saved.p_received_date).toBe("2027-01-01");
    expect(saved.p_reference).toMatch(/^ABA 12 \(paid .*28.*\)$/);
    rpc.mockClear();
    form.set("settlementDate", "2027-01-03");
    await recordTenantInvoicePaymentAction({}, form);
    expect(rpc).toHaveBeenCalledWith("record_tenant_invoice_payment_with_account",
      expect.objectContaining({ p_received_date: "2027-01-03", p_reference: "ABA 12" }));
  });

  it("keeps explicit allocations as exact decimal strings and ignores only blank inputs", async () => {
    const form = tenantPaymentForm();
    form.set(`allocation:${invoiceId}`, "100.00");
    form.set(`allocation:${submissionId}`, "");
    await recordTenantInvoicePaymentAction({}, form);
    expect(rpc).toHaveBeenCalledWith("record_tenant_invoice_payment_with_account",
      expect.objectContaining({ p_allocations: [{ lineId: invoiceId, amount: "100.00" }] }));
  });

  const publishedInvoice = {
    artifactId: "00000000-0000-4000-8000-000000000010",
    documentNumber: "INV-2026-0042",
    href: "/api/finance/documents/00000000-0000-4000-8000-000000000010",
  };
  const publishedReceipt = {
    artifactId: "00000000-0000-4000-8000-000000000011",
    documentNumber: "RCT-2026-0042",
    href: "/api/finance/documents/00000000-0000-4000-8000-000000000011",
  };

  beforeEach(() => {
    markReceiptPublicationFailed.mockReset();
    publishTenantInvoiceArtifact.mockReset();
    publishTenantReceiptArtifact.mockReset();
    requireFinanceOperationContext.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requireFinanceOperationContext.mockResolvedValue({ organizationId, userId: actorId });
    requirePrivilegedStepUp.mockResolvedValue({
      rpc: adminRpc,
      storage: { from: adminFrom },
    });
    rpc.mockResolvedValue({ data: submissionId, error: null });
    publishTenantInvoiceArtifact.mockResolvedValue(publishedInvoice);
    publishTenantReceiptArtifact.mockResolvedValue(publishedReceipt);
    unstableRethrow.mockReset();
    unstableRethrow.mockImplementation((error: unknown) => {
      if (error === redirectInterrupt) throw error;
    });
  });

  it("publishes a valid tenant invoice with the current organization context", async () => {
    await expect(publishTenantInvoicePdfAction({}, invoicePublicationForm())).resolves.toEqual({
      artifactHref: publishedInvoice.href,
      artifactId: publishedInvoice.artifactId,
      message: "Invoice published.",
      publicationStatus: "published",
      status: "success",
    });
    expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
    expect(publishTenantInvoiceArtifact).toHaveBeenCalledWith({
      actorId,
      client: expect.anything(),
      invoiceId: exceptionId,
      organizationId,
      publicationInput: {
        contactEmail: "billing@ips.example",
        contactPhone: "+855 12 345 678",
        note: "Include the invoice number.",
        paymentInstructions: "Bank transfer to IPS operating account.",
      },
    });
  });

  it("accepts Next action metadata without weakening invoice field validation", async () => {
    const formData = invoicePublicationForm();
    formData.set("$ACTION_ID_publish", "framework-action");
    formData.set("$ACTION_REF_publish", "framework-reference");

    await expect(publishTenantInvoicePdfAction({}, formData)).resolves.toMatchObject({
      artifactId: publishedInvoice.artifactId,
      publicationStatus: "published",
      status: "success",
    });
    expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
    expect(publishTenantInvoiceArtifact).toHaveBeenCalledOnce();
  });

  it("rejects invalid invoice publication fields before authorization", async () => {
    const formData = invoicePublicationForm();
    formData.set("contactEmail", "not-an-email");
    formData.set("paymentInstructions", "no");

    await expect(publishTenantInvoicePdfAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requireFinanceOperationContext).not.toHaveBeenCalled();
    expect(publishTenantInvoiceArtifact).not.toHaveBeenCalled();
  });

  it("rejects undeclared invoice publication fields before authorization", async () => {
    const formData = invoicePublicationForm();
    formData.set("organizationId", foreignOrganizationId);
    formData.set("record_tenant_invoice_payment", submissionId);

    await expect(publishTenantInvoicePdfAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requireFinanceOperationContext).not.toHaveBeenCalled();
    expect(publishTenantInvoiceArtifact).not.toHaveBeenCalled();
  });

  it("does not publish when finance context rejects the request", async () => {
    requireFinanceOperationContext.mockRejectedValueOnce(new Error("Forbidden"));

    await expect(
      publishTenantInvoicePdfAction({}, invoicePublicationForm()),
    ).rejects.toThrow("Forbidden");
    expect(publishTenantInvoiceArtifact).not.toHaveBeenCalled();
  });

  it("delegates a foreign invoice organization check to the publisher", async () => {
    const formData = invoicePublicationForm();
    formData.set("invoiceId", foreignInvoiceId);
    publishTenantInvoiceArtifact.mockRejectedValueOnce(
      new Error("Tenant Invoice source is unavailable."),
    );

    await expect(publishTenantInvoicePdfAction({}, formData)).resolves.toEqual({
      message: "Invoice PDF unavailable.",
      status: "error",
    });
    expect(publishTenantInvoiceArtifact).toHaveBeenCalledWith(expect.objectContaining({
      invoiceId: foreignInvoiceId,
      organizationId,
    }));
  });

  it("returns the publisher's existing invoice artifact on duplicate publication", async () => {
    const existingArtifact = { ...publishedInvoice };
    publishTenantInvoiceArtifact
      .mockResolvedValueOnce(publishedInvoice)
      .mockResolvedValueOnce(existingArtifact);

    await expect(publishTenantInvoicePdfAction({}, invoicePublicationForm())).resolves.toMatchObject({
      artifactId: publishedInvoice.artifactId,
      publicationStatus: "published",
    });
    await expect(publishTenantInvoicePdfAction({}, invoicePublicationForm())).resolves.toMatchObject({
      artifactHref: existingArtifact.href,
      artifactId: existingArtifact.artifactId,
      publicationStatus: "published",
    });
    expect(publishTenantInvoiceArtifact).toHaveBeenCalledTimes(2);
  });

  it("returns a concise invoice publication failure without internal details", async () => {
    publishTenantInvoiceArtifact.mockRejectedValueOnce(
      new Error("Storage request failed with service-role-secret"),
    );

    await expect(publishTenantInvoicePdfAction({}, invoicePublicationForm())).resolves.toEqual({
      message: "Invoice PDF unavailable.",
      status: "error",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/finance");
  });

  it("preserves a revoked-session sign-in redirect during invoice publication", async () => {
    publishTenantInvoiceArtifact.mockRejectedValueOnce(redirectInterrupt);

    await expect(
      publishTenantInvoicePdfAction({}, invoicePublicationForm()),
    ).rejects.toBe(redirectInterrupt);
  });

  it("marks a payment Not clear after it is recorded, with the month's 1st as its date", async () => {
    rpc.mockResolvedValueOnce({ data: submissionId, error: null }).mockResolvedValueOnce({ data: exceptionId, error: null });
    const form = tenantPaymentForm();
    form.set("settlementDate", "2026-10-01");
    form.set("dayUnknown", "1");
    form.set("notClear", "1");
    form.set("notClearNote", "Paid by owner or tenant?");

    await expect(recordTenantInvoicePaymentAction({}, form)).resolves.toMatchObject({
      message: "Payment recorded. Added to Not clear.",
      status: "success",
    });
    expect(rpc).toHaveBeenNthCalledWith(1, "record_tenant_invoice_payment_with_account",
      expect.objectContaining({ p_received_date: "2026-10-01" }));
    expect(rpc).toHaveBeenNthCalledWith(2, "flag_finance_entry_not_clear", {
      p_day_unknown: true,
      p_note: "Paid by owner or tenant?",
      p_organization_id: organizationId,
      p_source_id: submissionId,
      p_source_type: "tenant_invoice_payment",
    });
  });

  it("keeps a recorded payment when the Not clear mark fails and says what to do", async () => {
    rpc.mockResolvedValueOnce({ data: submissionId, error: null }).mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    const form = tenantPaymentForm();
    form.set("notClear", "1");

    const result = await recordTenantInvoicePaymentAction({}, form);
    expect(result).toMatchObject({ paymentId: submissionId, status: "success" });
    expect(result.message).toContain("could not add it to the Not clear list");
    expect(rpc).toHaveBeenLastCalledWith("flag_finance_entry_not_clear", expect.objectContaining({
      p_day_unknown: false,
      p_note: "Check this entry",
    }));
  });

  it("still says the Not clear mark failed when the receipt also fails", async () => {
    rpc.mockResolvedValueOnce({ data: submissionId, error: null }).mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    publishTenantReceiptArtifact.mockRejectedValueOnce(new Error("storage down"));
    const form = tenantPaymentForm();
    form.set("notClear", "1");

    const result = await recordTenantInvoicePaymentAction({}, form);
    expect(result).toMatchObject({ paymentId: submissionId, publicationStatus: "failed", status: "success" });
    expect(result.message).toContain("Receipt unavailable.");
    expect(result.message).toContain("could not add it to the Not clear list");
  });

  it("refuses a day-unknown payment that is not dated on the 1st before recording anything", async () => {
    const form = tenantPaymentForm();
    form.set("dayUnknown", "1");

    await expect(recordTenantInvoicePaymentAction({}, form)).resolves.toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("publishes the receipt for the payment UUID returned by financial authority", async () => {
    rpc.mockResolvedValueOnce({ data: submissionId, error: null });

    await expect(recordTenantInvoicePaymentAction({}, tenantPaymentForm())).resolves.toEqual({
      artifactHref: publishedReceipt.href,
      artifactId: publishedReceipt.artifactId,
      message: "Payment recorded.",
      paymentId: submissionId,
      publicationStatus: "published",
      status: "success",
    });
    expect(publishTenantReceiptArtifact).toHaveBeenCalledWith({
      actorId,
      client: expect.anything(),
      organizationId,
      paymentId: submissionId,
    });
    expect(markReceiptPublicationFailed).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/leases");
    expect(revalidatePath).toHaveBeenCalledWith("/timeline");
    expect(revalidatePath).not.toHaveBeenCalledWith("/records");
    expect(rpc).toHaveBeenCalledWith(
      "record_tenant_invoice_payment_with_account",
      expect.objectContaining({ p_invoice_id: invoiceId }),
    );
  });

  it("uses the replayed payment UUID for an idempotent payment receipt", async () => {
    rpc.mockResolvedValueOnce({ data: evidenceDocumentId, error: null });

    await recordTenantInvoicePaymentAction({}, tenantPaymentForm());

    expect(publishTenantReceiptArtifact).toHaveBeenCalledWith(expect.objectContaining({
      paymentId: evidenceDocumentId,
    }));
  });

  it("keeps a committed payment successful when receipt publication fails", async () => {
    publishTenantReceiptArtifact.mockRejectedValueOnce(
      new Error("storage failure with signed-url-token"),
    );

    await expect(recordTenantInvoicePaymentAction({}, tenantPaymentForm())).resolves.toEqual({
      message: "Payment recorded. Receipt unavailable.",
      paymentId: submissionId,
      publicationStatus: "failed",
      status: "success",
    });
    expect(markReceiptPublicationFailed).toHaveBeenCalledWith(
      expect.anything(),
      organizationId,
      submissionId,
      "storage_unavailable",
    );
  });

  it("records receipt recovery before preserving a revoked-session redirect", async () => {
    publishTenantReceiptArtifact.mockRejectedValueOnce(redirectInterrupt);

    await expect(
      recordTenantInvoicePaymentAction({}, tenantPaymentForm()),
    ).rejects.toBe(redirectInterrupt);
    expect(markReceiptPublicationFailed).toHaveBeenCalledWith(
      expect.anything(),
      organizationId,
      submissionId,
      "storage_unavailable",
    );
  });

  it("keeps the payment committed when receipt history needs finance review, even if failure marking fails", async () => {
    publishTenantReceiptArtifact.mockRejectedValueOnce(new TenantReceiptHistoryReviewRequiredError());
    markReceiptPublicationFailed.mockRejectedValueOnce(new Error("marker unavailable"));
    await expect(recordTenantInvoicePaymentAction({}, tenantPaymentForm())).resolves.toEqual({
      message: `Payment recorded. ${tenantReceiptHistoryReviewMessage}`,
      paymentId: submissionId,
      publicationStatus: "failed",
      receiptRequiresReview: true,
      status: "success",
    });
    expect(rpc).toHaveBeenCalledOnce();
    expect(revalidatePath).toHaveBeenCalledWith("/leases");
  });

  it("keeps a committed payment successful when receipt failure marking also fails", async () => {
    publishTenantReceiptArtifact.mockRejectedValueOnce(new Error("provider failed"));
    markReceiptPublicationFailed.mockRejectedValueOnce(new Error("marker failed"));

    await expect(recordTenantInvoicePaymentAction({}, tenantPaymentForm())).resolves.toEqual({
      message: "Payment recorded. Receipt unavailable.",
      paymentId: submissionId,
      publicationStatus: "failed",
      status: "success",
    });
  });

  it("does not publish or mark a receipt when payment authority fails", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "payment rejected" } });

    const result = await recordTenantInvoicePaymentAction({}, tenantPaymentForm());

    expect(result).toMatchObject({
      status: "error",
    });
    expect(result).not.toHaveProperty("paymentId");
    expect(publishTenantReceiptArtifact).not.toHaveBeenCalled();
    expect(markReceiptPublicationFailed).not.toHaveBeenCalled();
  });

  it("never publishes a receipt for a direct owner collection", async () => {
    await expect(confirmOwnerCollectionAction({}, ownerCollectionForm())).resolves.toMatchObject({
      status: "success",
    });
    expect(publishTenantReceiptArtifact).not.toHaveBeenCalled();
    expect(markReceiptPublicationFailed).not.toHaveBeenCalled();
  });

  it("returns an already-published receipt for its original payment without finance authority", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    const existingArtifact = { ...publishedReceipt };
    publishTenantReceiptArtifact.mockResolvedValueOnce(existingArtifact);

    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toEqual({
      artifactHref: existingArtifact.href,
      artifactId: existingArtifact.artifactId,
      message: "Receipt published.",
      publicationStatus: "published",
      status: "success",
    });
    expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
    expect(publishTenantReceiptArtifact).toHaveBeenCalledWith({
      actorId,
      client: expect.anything(),
      organizationId,
      paymentId: submissionId,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts Next action metadata without weakening receipt retry validation", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    formData.set("$ACTION_ID_retry", "framework-action");

    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toMatchObject({
      artifactId: publishedReceipt.artifactId,
      publicationStatus: "published",
      status: "success",
    });
    expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
    expect(publishTenantReceiptArtifact).toHaveBeenCalledOnce();
  });

  it("rejects an invalid receipt retry before authorization", async () => {
    const formData = new FormData();
    formData.set("paymentId", "not-a-payment");

    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requireFinanceOperationContext).not.toHaveBeenCalled();
    expect(publishTenantReceiptArtifact).not.toHaveBeenCalled();
  });

  it("rejects undeclared receipt retry fields before authorization", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    formData.set("organizationId", foreignOrganizationId);
    formData.set("p_allocations", JSON.stringify([{ lineId: exceptionId, amount: 100 }]));

    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toMatchObject({
      status: "error",
    });
    expect(requireFinanceOperationContext).not.toHaveBeenCalled();
    expect(publishTenantReceiptArtifact).not.toHaveBeenCalled();
  });

  it("does not retry a receipt when finance context rejects the request", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    requireFinanceOperationContext.mockRejectedValueOnce(new Error("Forbidden"));

    await expect(retryTenantReceiptPdfAction({}, formData)).rejects.toThrow("Forbidden");
    expect(publishTenantReceiptArtifact).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns a concise error when receipt retry publication fails", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    publishTenantReceiptArtifact.mockRejectedValueOnce(
      new Error("provider failure with token"),
    );

    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toEqual({
      message: "Receipt PDF unavailable.",
      status: "error",
    });
    expect(markReceiptPublicationFailed).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/finance");
  });

  it("preserves a revoked-session sign-in redirect during receipt retry", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    publishTenantReceiptArtifact.mockRejectedValueOnce(redirectInterrupt);

    await expect(retryTenantReceiptPdfAction({}, formData)).rejects.toBe(
      redirectInterrupt,
    );
  });

  it("directs ambiguous receipt history to finance review without asking for another retry", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    publishTenantReceiptArtifact.mockRejectedValueOnce(new TenantReceiptHistoryReviewRequiredError());
    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toEqual({
      message: tenantReceiptHistoryReviewMessage,
      receiptRequiresReview: true,
      status: "error",
    });
    expect(requireFinanceOperationContext).toHaveBeenCalledOnce();
    expect(rpc).not.toHaveBeenCalled();
    expect(markReceiptPublicationFailed).not.toHaveBeenCalled();
  });

  it("does not classify an ordinary error by matching its message alone", async () => {
    const formData = new FormData();
    formData.set("paymentId", submissionId);
    publishTenantReceiptArtifact.mockRejectedValueOnce(new Error("tenant_receipt_snapshot_order_ambiguous"));
    await expect(retryTenantReceiptPdfAction({}, formData)).resolves.toEqual({
      message: "Receipt PDF unavailable.", status: "error",
    });
  });
});

describe("expense approval actions", () => {
  beforeEach(() => {
    adminDownload.mockReset();
    adminFrom.mockReset();
    adminRpc.mockReset();
    adminUpload.mockReset();
    requireFinanceReviewContext.mockReset();
    requireFinancePostingContext.mockReset();
    requireExpenseCorrectionContext.mockReset();
    requireFinanceReversalContext.mockReset();
    requireFinanceSubmissionContext.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requirePrivilegedStepUp.mockReset();
    unstableRethrow.mockReset();
    unstableRethrow.mockImplementation((error: unknown) => {
      if (error === redirectInterrupt) throw error;
    });
    requireFinanceSubmissionContext.mockResolvedValue({ organizationId, userId: actorId });
    requireFinanceReviewContext.mockResolvedValue({ organizationId });
    requireFinanceReversalContext.mockResolvedValue({ organizationId });
    adminFrom.mockReturnValue({
      download: adminDownload,
      upload: adminUpload,
    });
    adminUpload.mockResolvedValue({ data: {}, error: null });
    adminDownload.mockResolvedValue({
      data: new Blob([validPdfBytes()], { type: "application/pdf" }),
      error: null,
    });
    adminRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({
      data:
        name === "get_paid_cost_evidence_object"
          ? {
              content_type: "application/pdf",
              metadata_size_bytes: validPdfBytes().byteLength,
              storage_object_id: evidenceObjectId,
              storage_object_version: "paid-cost-object-v1",
            }
          : {
              content_sha256:
                "50dc246b4ff9509811a23d9fcf7d6c8465ed2b4eed08aa049d9feae8e8afd526",
              document_id: evidenceDocumentId,
              size_bytes: validPdfBytes().byteLength,
              status: "registered",
              storage_path: args.p_storage_path,
            },
      error: null,
    }));
    requirePrivilegedStepUp.mockResolvedValue({
      rpc: adminRpc,
      storage: { from: adminFrom },
    });
  });

  it("submits evidence through the Finance Member capability without recording money", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = new FormData();
    formData.set("category", "cleaning");
    formData.set("categoryAccountId", evidenceDocumentId);
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-submit-1");
    formData.set("internalCost", "200");
    formData.set("internalMarkup", "20");
    formData.set("propertyId", propertyId);
    formData.set("reconciliationSourceId", sourceId);
    formData.set("payFromAccountId", sourceId);
    formData.set("reference", "Receipt 42");
    formData.set("responsibility", "owner");
    formData.set("tenantInvoiceId", "");
    formData.set("unitId", "");
    formData.set("vendorLabel", "Sokha Repairs");
    formData.set(
      "evidenceFile",
      validPdfFile("receipt-42.pdf"),
    );

    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost submitted for Finance review.",
      status: "success",
    });
    expect(requireFinanceSubmissionContext).toHaveBeenCalledOnce();
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("submit_expense_with_accounts", {
      p_currency: "USD",
      p_category_account_id: evidenceDocumentId,
      p_expense_date: "2026-08-08",
      p_idempotency_key: "expense-submit-1",
      p_internal_cost_amount: "200.00",
      p_internal_markup_amount: "20.00",
      p_organization_id: organizationId,
      p_property_id: propertyId,
      p_pay_from_account_id: sourceId,
      p_reference: "Receipt 42",
      p_responsibility: "owner",
      p_source_id: null,
      p_source_type: "general",
      p_supporting_document_id: evidenceDocumentId,
      p_tenant_invoice_id: null,
      p_unit_id: null,
      p_vendor_label: "Sokha Repairs",
      p_vendor_person_id: null,
    });
    expect(adminUpload).toHaveBeenCalledOnce();
    expect(adminRpc).toHaveBeenCalledWith(
      "get_paid_cost_evidence_object",
      expect.objectContaining({
        p_actor_id: actorId,
        p_organization_id: organizationId,
        p_property_id: propertyId,
      }),
    );
    expect(adminRpc).toHaveBeenCalledWith(
      "register_paid_cost_evidence_verified",
      expect.objectContaining({
        p_actor_id: actorId,
        p_content_type: "application/pdf",
        p_file_name: "receipt-42.pdf",
        p_organization_id: organizationId,
        p_property_id: propertyId,
        p_size_bytes: validPdfBytes().byteLength,
        p_storage_object_id: evidenceObjectId,
        p_storage_object_version: "paid-cost-object-v1",
      }),
    );
  });

  it.each(["receipt.pdf", "blob"])("rejects a selected empty PDF named %s", async (name) => {
    const formData = new FormData();
    formData.set("evidenceFile", new File([], name, { type: "application/pdf" }));
    await expect(submitExpenseAction({}, formData)).resolves.toMatchObject({
      status: "error",
      message: "Choose a receipt evidence file.",
    });
    expect(adminUpload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("routes a correction through one atomic RPC with the expected original status", async () => {
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    const form = new FormData();
  form.set("__financialGeneration", "1");
    Object.entries({ expenseDate: "2026-08-08", idempotencyKey: "expense-replacement-1", payeeMode: "external", payeePersonId: "", externalPayeeLabel: "Cleaner", payFromAccountId: sourceId, reference: "", responsibility: "owner", replacementTransactionId: submissionId, expectedStatus: "approved", replacementReason: "Correct wrong amount", reversalDate: "2026-09-10" }).forEach(([key,value]) => form.set(key,value));
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Cleaning", ownerCashAmount: null, propertyId, unitId: null }]));
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "success" });
    expect(requireExpenseCorrectionContext).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("replace_expense_transaction", expect.objectContaining({ p_transaction_id: submissionId, p_expected_status: "approved", p_reason: "Correct wrong amount", p_reversal_date: "2026-09-10", p_supporting_document_id: null }));
  });

  it("routes an approved legacy correction through its atomic RPC", async () => {
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    const form = new FormData();
  form.set("__financialGeneration", "1");
    Object.entries({ expenseDate: "2026-08-08", idempotencyKey: "expense-replacement-1", payeeMode: "external", payeePersonId: "", externalPayeeLabel: "Cleaner", payFromAccountId: sourceId, reference: "", responsibility: "owner", replacementSubmissionId: submissionId, expectedStatus: "approved", replacementReason: "Correct wrong amount", reversalDate: "2026-09-10" }).forEach(([key,value]) => form.set(key,value));
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Cleaning", ownerCashAmount: null, propertyId, unitId: null }]));
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "success" });
    expect(requireExpenseCorrectionContext).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("replace_legacy_expense_submission", expect.objectContaining({ p_submission_id: submissionId, p_reason: "Correct wrong amount", p_reversal_date: "2026-09-10", p_supporting_document_id: null }));
  });

  it.each([
    ["Tenant invoice has an active receipt", "already has a payment or receipt"],
    ["Expense appears in a frozen statement", "finished owner statement"],
    ["Financial period is locked", "This month is closed"],
    ["Financial month is locked", "This month is closed"],
    ["FINANCIAL MONTH IS LOCKED", "This month is closed"],
    ["Reversal date cannot be before the original payment date", "change only the expense Date"],
  ])("explains correction integrity rejection: %s", async (backendMessage, guidance) => {
    rpc.mockResolvedValue({ error: { message: backendMessage } });
    const form = new FormData();
  form.set("__financialGeneration", "1");
    Object.entries({ expenseDate: "2026-08-08", idempotencyKey: "expense-replacement-1", payeeMode: "external", payeePersonId: "", externalPayeeLabel: "Cleaner", payFromAccountId: sourceId, reference: "", responsibility: "owner", replacementTransactionId: submissionId, expectedStatus: "approved", replacementReason: "Correct wrong amount", reversalDate: "2026-09-10" }).forEach(([key,value]) => form.set(key,value));
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Cleaning", ownerCashAmount: null, propertyId, unitId: null }]));
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "error", message: expect.stringContaining(guidance) });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects a replacement without a reason before uploading or writing", async () => {
    const form = new FormData();
  form.set("__financialGeneration", "1");
    Object.entries({ expenseDate: "2026-08-08", idempotencyKey: "expense-replacement-1", payeeMode: "external", payeePersonId: "", externalPayeeLabel: "Cleaner", payFromAccountId: sourceId, reference: "", responsibility: "owner", replacementTransactionId: submissionId, expectedStatus: "approved", replacementReason: "", reversalDate: "2026-09-10" }).forEach(([key,value]) => form.set(key,value));
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Cleaning", ownerCashAmount: null, propertyId, unitId: null }]));
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled(); expect(adminUpload).not.toHaveBeenCalled();
  });

  it("cancels using the authenticated organization and preserves stale-state feedback", async () => {
    const form = new FormData();
  form.set("__financialGeneration", "1");
    form.set("transactionId", submissionId); form.set("idempotencyKey", "cancel-expense-1"); form.set("reason", "Duplicate expense");
    rpc.mockResolvedValue({ error: { message: "Expense status changed; refresh before replacing it" } });
    expect(await cancelExpenseAction({}, form)).toMatchObject({ status: "error", message: "This expense has changed. Refresh the page before trying again." });
    expect(rpc).toHaveBeenCalledWith("cancel_expense_transaction", expect.objectContaining({ p_organization_id: organizationId, p_transaction_id: submissionId }));
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  function directExpenseForm() {
    const form = new FormData();
  form.set("__financialGeneration", "1");
    Object.entries({ reference: "", expenseDate: "2026-08-08", idempotencyKey: "direct-expense-1", payeeMode: "external", externalPayeeLabel: "Repair vendor", payFromAccountId: sourceId, confirmedPayFromAccountId: sourceId, responsibility: "owner", expenseIntent: "post" }).forEach(([key, value]) => form.set(key, value));
    form.set("lines", JSON.stringify([{ amount: "25", categoryAccountId: sourceId, description: "Repair", propertyId, unitId: null, ownerCashAmount: null }]));
    return form;
  }

  it("posts through one atomic RPC after checking submission and responsibility-specific posting authority", async () => {
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    await expect(submitExpenseAction({}, directExpenseForm())).resolves.toEqual({ status: "success", message: "Expense posted. Reports and balances are updated." });
    expect(requireFinanceSubmissionContext).toHaveBeenCalledOnce();
    expect(requireFinancePostingContext).toHaveBeenCalledWith("owner");
    expect(requireFinanceReversalContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("post_expense_transaction", expect.objectContaining({ p_organization_id: organizationId, p_pay_from_account_id: sourceId, p_responsibility: "owner" }));
  });

  it("does not save a cost that probably counts twice until staff confirm it", async () => {
    const warning = "A cost of USD 25.00 for the same unit is already in Nestory.";
    findCostWarning.mockResolvedValue(warning);
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    const form = directExpenseForm();
    await expect(submitExpenseAction({}, form)).resolves.toMatchObject({ costWarning: warning, status: "error" });
    form.set("confirmedCostWarning", "another warning");
    await expect(submitExpenseAction({}, form)).resolves.toMatchObject({ costWarning: warning, status: "error" });
    expect(rpc).not.toHaveBeenCalled();
    form.set("confirmedCostWarning", warning);
    await expect(submitExpenseAction({}, form)).resolves.toMatchObject({ status: "success" });
    findCostWarning.mockReset();
  });

  it("posts a month-only expense on the 1st and lists it as Not clear", async () => {
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    const form = directExpenseForm();
    form.set("expenseDate", "2026-10-01");
    form.set("dayUnknown", "1");
    await expect(submitExpenseAction({}, form)).resolves.toEqual({
      status: "success",
      message: "Expense posted. Reports and balances are updated. Added to Not clear.",
    });
    expect(rpc).toHaveBeenNthCalledWith(1, "post_expense_transaction", expect.objectContaining({ p_expense_date: "2026-10-01" }));
    expect(rpc).toHaveBeenNthCalledWith(2, "flag_finance_entry_not_clear", {
      p_day_unknown: true,
      p_note: null,
      p_organization_id: organizationId,
      p_source_id: submissionId,
      p_source_type: "expense_transaction",
    });
  });

  it("refuses a month-only expense that is not on the 1st before posting", async () => {
    const form = directExpenseForm();
    form.set("dayUnknown", "1");
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([undefined, "another-account"])("rejects missing or stale paid-from confirmation (%s)", async (confirmation) => {
    const form = directExpenseForm();
    form.delete("confirmedPayFromAccountId");
    if (confirmation) form.set("confirmedPayFromAccountId", confirmation);
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "error", message: "Confirm the paid-from account before posting the expense." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["submission", "posting"])("rejects direct posting without %s authority before any RPC", async (missing) => {
    const guard = missing === "submission" ? requireFinanceSubmissionContext : requireFinancePostingContext;
    guard.mockRejectedValueOnce(redirectInterrupt);
    await expect(submitExpenseAction({}, directExpenseForm())).rejects.toBe(redirectInterrupt);
    expect(rpc).not.toHaveBeenCalled();
    expect(adminUpload).not.toHaveBeenCalled();
  });

  it.each(["replacement", "legacy"])("does not extend direct posting to %s expenses", async (kind) => {
    const form = directExpenseForm();
    if (kind === "replacement") form.set("replacementTransactionId", submissionId);
    if (kind === "legacy") form.delete("lines");
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires explicit tenant posting context and retains tenant attribution", async () => {
    rpc.mockResolvedValue({ data: { transaction_id: submissionId }, error: null });
    const form = directExpenseForm(); form.set("responsibility", "tenant");
    form.set("lines", JSON.stringify([{ amount: "30", internalMarkupAmount: "5", categoryAccountId: sourceId, description: "Repair", ownerCashAmount: null, propertyId, unitId: null, tenantInvoiceId: submissionId }]));
    expect(await submitExpenseAction({}, form)).toMatchObject({ status: "success" });
    expect(requireFinancePostingContext).toHaveBeenCalledWith("tenant");
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(requireFinanceReversalContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("post_expense_transaction", expect.objectContaining({ p_responsibility: "tenant", p_lines: [expect.objectContaining({ tenant_invoice_id: submissionId, internal_markup_amount: "5.00", owner_cash_amount: null })] }));
  });

  it("does not use legacy review authority when explicit tenant posting is denied", async () => {
    requireFinancePostingContext.mockRejectedValueOnce(redirectInterrupt);
    const form = directExpenseForm(); form.set("responsibility", "tenant");
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Repair", ownerCashAmount: null, propertyId, unitId: null, tenantInvoiceId: submissionId }]));
    await expect(submitExpenseAction({}, form)).rejects.toBe(redirectInterrupt);
    expect(requireFinancePostingContext).toHaveBeenCalledWith("tenant");
    expect(rpc).not.toHaveBeenCalled();
    expect(adminUpload).not.toHaveBeenCalled();
  });

  it("tells staff a busy database saved nothing and can be tried again", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    const result = await submitExpenseAction({}, directExpenseForm());
    expect(result).toEqual({ status: "error", message: FINANCE_BUSY_MESSAGE, retryable: true });
    expect(result.message).toContain("not saved");
    expect(result.message).toContain("Try again");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("explains a change date before the old expense date in plain words", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "Reversal date cannot be before the original payment date" } });
    const form = new FormData();
    form.set("__financialGeneration", "1");
    Object.entries({ expenseDate: "2026-08-01", idempotencyKey: "expense-replacement-1", payeeMode: "external", payeePersonId: "", externalPayeeLabel: "Cleaner", payFromAccountId: sourceId, reference: "", responsibility: "owner", replacementTransactionId: submissionId, expectedStatus: "approved", replacementReason: "Fix the date", reversalDate: "2026-07-01" }).forEach(([key, value]) => form.set(key, value));
    form.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId, description: "Cleaning", ownerCashAmount: null, propertyId, unitId: null }]));
    const result = await submitExpenseAction({}, form);
    expect(result.status).toBe("error");
    expect(result.message).not.toMatch(/Reversal date cannot|original payment/);
    expect(result.message).not.toBe(FINANCE_ERROR_FALLBACK);
    expect(result.retryable).toBeUndefined();
  });

  it("gives the safe fallback for an unknown database error", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "something unexpected happened" } });
    expect(await submitExpenseAction({}, directExpenseForm())).toEqual({ status: "error", message: FINANCE_ERROR_FALLBACK });
  });

  it.each([
    "expense_line_category_not_owner_expense",
    "expense_line_category_not_owner_expense: Category must be an owner expense",
    "some_new_rule_violation: detail_with_underscores",
  ])("never shows raw database text (%s)", async (message) => {
    rpc.mockResolvedValue({ data: null, error: { message, details: "row_detail_secret" } });
    const result = await submitExpenseAction({}, directExpenseForm());
    expect(result.status).toBe("error");
    expect(result.message).not.toMatch(/[a-z]+_[a-z_]+/);
    expect(result.message).not.toContain("row_detail_secret");
  });

  it("does not report a failed atomic posting as success", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Financial month is locked" } });
    expect(await submitExpenseAction({}, directExpenseForm())).toMatchObject({ status: "error" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["receipt", "empty-input", "multipart-empty-input", "omitted"])("submits ordered property expense lines with optional evidence (%s)", async (evidenceKind) => {
    const withEvidence = evidenceKind === "receipt";
    rpc.mockResolvedValue({
      data: { transaction_id: submissionId },
      error: null,
    });
    const formData = new FormData();
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-transaction-1");
    formData.set("payeeMode", "person");
    formData.set("payeePersonId", vendorPersonId);
    formData.set("externalPayeeLabel", "");
    formData.set("payFromAccountId", sourceId);
    formData.set("reference", withEvidence ? "Receipt 84" : "   ");
    formData.set("responsibility", "owner");
    formData.set(
      "lines",
      JSON.stringify([
        {
          amount: "125",
          categoryAccountId: sourceId,
          description: "Lobby deep clean",
          ownerCashAmount: "50",
          propertyId,
          unitId: null,
        },
        {
          amount: "75.25",
          categoryAccountId: sourceId,
          description: "Replace unit lock",
          ownerCashAmount: null,
          propertyId: secondPropertyId,
          unitId: null,
        },
      ]),
    );
    if (withEvidence) formData.set("evidenceFile", validPdfFile("receipt-84.pdf"));
    else if (evidenceKind === "empty-input") formData.set("evidenceFile", new File([], ""));
    else if (evidenceKind === "multipart-empty-input") {
      // React's multipart decoder appends the empty Busboy part as a Blob:
      // filename="" becomes undefined, so FormData assigns the name "blob".
      formData.append("evidenceFile", new Blob([], { type: "application/octet-stream" }));
    }

    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost submitted for Finance review.",
      status: "success",
    });
    if (withEvidence) {
      expect(adminRpc).toHaveBeenCalledWith(
        "register_paid_cost_evidence_verified",
        expect.objectContaining({ p_property_id: propertyId }),
      );
    } else {
      expect(adminUpload).not.toHaveBeenCalled();
      expect(adminRpc).not.toHaveBeenCalled();
    }
    expect(rpc).toHaveBeenCalledWith("submit_expense_transaction", {
      p_currency: "USD",
      p_expense_date: "2026-08-08",
      p_external_payee_label: null,
      p_idempotency_key: "expense-transaction-1",
      p_lines: [
        {
          amount: "125.00",
          category_account_id: sourceId,
          description: "Lobby deep clean",
          internal_markup_amount: "0.00",
          owner_cash_amount: "50.00",
          property_id: propertyId,
          tenant_invoice_id: null,
          unit_id: null,
        },
        {
          amount: "75.25",
          category_account_id: sourceId,
          description: "Replace unit lock",
          internal_markup_amount: "0.00",
          owner_cash_amount: null,
          property_id: secondPropertyId,
          tenant_invoice_id: null,
          unit_id: null,
        },
      ],
      p_organization_id: organizationId,
      p_payee_person_id: vendorPersonId,
      p_pay_from_account_id: sourceId,
      p_reference: withEvidence ? "Receipt 84" : null,
      p_responsibility: "owner",
      p_supporting_document_id: withEvidence ? evidenceDocumentId : null,
    });
  });

  it("rejects explicit owner cash above its expense line before authorization", async () => {
    const formData = new FormData();
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-owner-cash-over-line");
    formData.set("payeeMode", "external");
    formData.set("payeePersonId", "");
    formData.set("externalPayeeLabel", "One-time locksmith");
    formData.set("payFromAccountId", sourceId);
    formData.set("reference", "Receipt 85");
    formData.set("responsibility", "owner");
    formData.set(
      "lines",
      JSON.stringify([
        {
          amount: "25.00",
          categoryAccountId: sourceId,
          description: "Emergency lockout",
          ownerCashAmount: "25.01",
          propertyId,
          unitId: null,
        },
      ]),
    );
    formData.set("evidenceFile", validPdfFile("receipt-85.pdf"));

    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Owner cash cannot exceed the expense line amount.",
      status: "error",
    });
    expect(requireFinanceSubmissionContext).not.toHaveBeenCalled();
    expect(adminUpload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("preserves a revoked-session sign-in redirect from the privileged guard", async () => {
    requirePrivilegedStepUp.mockRejectedValue(redirectInterrupt);
    const formData = new FormData();
    formData.set("category", "cleaning");
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-submit-redirect");
    formData.set("categoryAccountId", evidenceDocumentId);
    formData.set("internalCost", "200");
    formData.set("internalMarkup", "20");
    formData.set("propertyId", propertyId);
    formData.set("payFromAccountId", sourceId);
    formData.set("reconciliationSourceId", sourceId);
    formData.set("reference", "Receipt 42");
    formData.set("responsibility", "owner");
    formData.set("tenantInvoiceId", "");
    formData.set("unitId", "");
    formData.set("vendorLabel", "Sokha Repairs");
    formData.set("evidenceFile", validPdfFile("receipt-redirect.pdf"));

    await expect(submitExpenseAction({}, formData)).rejects.toBe(
      redirectInterrupt,
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes an organization expense account to paid-cost submission", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = new FormData();
    formData.set("categoryAccountId", evidenceDocumentId);
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-custom-category");
    formData.set("internalCost", "200");
    formData.set("internalMarkup", "0");
    formData.set("propertyId", propertyId);
    formData.set("payFromAccountId", sourceId);
    formData.set("reconciliationSourceId", sourceId);
    formData.set("reference", "Receipt 43");
    formData.set("responsibility", "owner");
    formData.set("tenantInvoiceId", "");
    formData.set("unitId", "");
    formData.set("vendorLabel", "Sokha Gardens");
    formData.set(
      "evidenceFile",
      validPdfFile("receipt-43.pdf"),
    );

    await expect(submitExpenseAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith(
      "submit_expense_with_accounts",
      expect.objectContaining({
        p_category_account_id: evidenceDocumentId,
        p_responsibility: "owner",
      }),
    );
  });

  it.each(["transaction", "legacy"])("explains expired session verification without evidence (%s)", async (path) => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Privileged email verification required" } });
    const formData = new FormData();
    for (const [key, value] of Object.entries({
      expenseDate: "2026-08-08", idempotencyKey: "expense-step-up-expired",
      categoryAccountId: sourceId, internalCost: "30", internalMarkup: "0",
      propertyId, payFromAccountId: sourceId, reference: "", responsibility: "owner",
      tenantInvoiceId: "", unitId: "", vendorLabel: "Sokha Repairs",
    })) formData.set(key, value);
    if (path === "transaction") {
      formData.set("payeeMode", "external");
      formData.set("externalPayeeLabel", "Sokha Repairs");
      formData.set("lines", JSON.stringify([{ amount: "30", categoryAccountId: sourceId,
        description: "Repair", propertyId, unitId: null, ownerCashAmount: null }]));
    }
    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Verify this signed-in session by email, then retry saving.", status: "error",
    });
    expect(rpc).toHaveBeenCalledOnce();
    expect(adminUpload).not.toHaveBeenCalled();
  });

  it("submits a paid cost without an evidence file", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = new FormData();
    formData.set("category", "cleaning");
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "paid-cost-missing-file");
    formData.set("categoryAccountId", evidenceDocumentId);
    formData.set("internalCost", "200.00");
    formData.set("internalMarkup", "0.00");
    formData.set("propertyId", propertyId);
    formData.set("payFromAccountId", sourceId);
    formData.set("reconciliationSourceId", sourceId);
    formData.set("reference", "Receipt 42");
    formData.set("responsibility", "owner");
    formData.set("tenantInvoiceId", "");
    formData.set("unitId", "");
    formData.set("vendorLabel", "Sokha Repairs");
    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost submitted for Finance review.",
      status: "success",
    });
    expect(requireFinanceSubmissionContext).toHaveBeenCalledOnce();
    expect(adminUpload).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("submit_expense_with_accounts", expect.objectContaining({ p_supporting_document_id: null }));
  });

  it("submits an expense without a receipt reference", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = new FormData();
    formData.set("category", "cleaning");
    formData.set("expenseDate", "2026-08-08");
    formData.set("idempotencyKey", "expense-submit-no-evidence");
    formData.set("categoryAccountId", evidenceDocumentId);
    formData.set("internalCost", "200");
    formData.set("internalMarkup", "0");
    formData.set("propertyId", propertyId);
    formData.set("payFromAccountId", sourceId);
    formData.set("reconciliationSourceId", sourceId);
    formData.set("reference", "");
    formData.set("responsibility", "owner");
    formData.set("tenantInvoiceId", "");
    formData.set("unitId", "");
    formData.set("vendorLabel", "Sokha Repairs");
    formData.set(
      "evidenceFile",
      validPdfFile("receipt-42.pdf"),
    );

    await expect(submitExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost submitted for Finance review.",
      status: "success",
    });
    expect(requireFinanceSubmissionContext).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("submit_expense_with_accounts", expect.objectContaining({ p_reference: null, p_supporting_document_id: evidenceDocumentId }));
  });

  it("uses Finance Manager review authority for approval", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = expenseDecisionForm("approve", "Reviewed receipt");

    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost approved and recorded.",
      status: "success",
    });
    expect(requireFinanceReviewContext).toHaveBeenCalledOnce();
    expect(requireFinanceSubmissionContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("review_expense_with_account", {
      p_decision: "approve",
      p_idempotency_key: "expense-review-1",
      p_organization_id: organizationId,
      p_reason: "Reviewed receipt",
      p_pay_from_account_id: sourceId,
      p_submission_id: submissionId,
    });
  });

  it("requires paid-from confirmation before approval authorization", async () => {
    const formData = expenseDecisionForm("approve", "Reviewed receipt");
    formData.delete("fundingSourceConfirmed");

    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      message: "Confirm the paid-from account before approval.",
      status: "error",
    });
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the funding source selected for maintenance approval", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = expenseDecisionForm("approve", "Reviewed receipt");
    formData.set("payFromAccountId", sourceId);
    formData.set("payFromAccountId", sourceId);

    await expect(reviewExpenseAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith(
      "review_expense_with_account",
      expect.objectContaining({ p_pay_from_account_id: sourceId }),
    );
  });

  it.each(["approve", "reject"] as const)("explains the maker-checker restriction for %s", async (decision) => {
    rpc.mockResolvedValue({ data: null, error: { message: "The submitter cannot review the same expense transaction" } });
    const formData = expenseDecisionForm(decision, "Reviewed expense");
    formData.delete("submissionId");
    formData.set("transactionId", submissionId);
    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      status: "error",
      message: "You added this expense, so another person must approve or reject it. Ask a finance admin.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("reviews a grouped expense through the transaction authority", async () => {
    rpc.mockResolvedValue({ data: { status: "approved" }, error: null });
    const formData = expenseDecisionForm("approve", "Reviewed both lines");
    formData.delete("submissionId");
    formData.set("transactionId", submissionId);

    await expect(reviewExpenseAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("review_expense_transaction", {
      p_decision: "approve",
      p_idempotency_key: "expense-review-1",
      p_organization_id: organizationId,
      p_reason: "Reviewed both lines",
      p_transaction_id: submissionId,
    });
  });

  it("requires confirmation of the immutable paid-from account for a transaction approval", async () => {
    const formData = expenseDecisionForm("approve", "Complete review");
    formData.delete("submissionId");
    formData.set("transactionId", submissionId);
    formData.delete("fundingSourceConfirmed");
    await expect(reviewExpenseAction({}, formData)).resolves.toMatchObject({
      status: "error", message: "Confirm the paid-from account before approval.",
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
  });

  it("rejects a request naming both parent and child review authorities", async () => {
    const formData = expenseDecisionForm("approve", "Complete review");
    formData.set("transactionId", submissionId);
    await expect(reviewExpenseAction({}, formData)).resolves.toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["malformed-json", "empty", "too-many", "raw-category", "raw-source", "tenant-multiline"])(
    "rejects invalid transaction %s before evidence upload",
    async (kind) => {
      const formData = new FormData();
      formData.set("expenseDate", "2026-08-08");
      formData.set("idempotencyKey", "invalid-transaction");
      formData.set("payeeMode", "external");
      formData.set("payeePersonId", "");
      formData.set("externalPayeeLabel", "Cleaner");
      formData.set(kind === "raw-source" ? "reconciliationSourceId" : "payFromAccountId", sourceId);
      formData.set("reference", "Receipt 86");
      formData.set("responsibility", kind === "tenant-multiline" ? "tenant" : "owner");
      const line = { amount: "10", categoryAccountId: sourceId, description: "Cleaning", propertyId, unitId: null, tenantInvoiceId: foreignInvoiceId };
      const payload = kind === "empty" ? [] : kind === "too-many" ? Array(21).fill(line)
        : kind === "tenant-multiline" ? [line, line]
        : kind === "raw-category" ? [{ ...line, categoryAccountId: undefined, category: "cleaning" }] : [line];
      formData.set("lines", kind === "malformed-json" ? "[" : JSON.stringify(payload));
      formData.set("evidenceFile", validPdfFile("receipt-86.pdf"));
      await expect(submitExpenseAction({}, formData)).resolves.toMatchObject({ status: "error" });
      expect(requireFinanceSubmissionContext).not.toHaveBeenCalled();
      expect(adminUpload).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("uses paid-cost language for a completed rejection", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = expenseDecisionForm("reject", "Receipt does not match");

    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost rejected.",
      status: "success",
    });
  });

  it("rejects a too-short optional approval note before database access", async () => {
    const formData = expenseDecisionForm("approve", "ok");

    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      message: "Review notes must contain at least 3 characters.",
      status: "error",
    });
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires a rejection reason before authorization or database access", async () => {
    const formData = expenseDecisionForm("reject", "");

    await expect(reviewExpenseAction({}, formData)).resolves.toEqual({
      message: "Enter a rejection reason.",
      status: "error",
    });
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reserves reversal for the Super Admin capability", async () => {
    rpc.mockResolvedValue({ data: submissionId, error: null });
    const formData = new FormData();
    formData.set("idempotencyKey", "expense-reverse-1");
    formData.set("reason", "Duplicate payment");
    formData.set("reversalDate", "2026-08-08");
    formData.set("submissionId", submissionId);

    await expect(reverseExpenseAction({}, formData)).resolves.toEqual({
      message: "Paid cost reversed.",
      status: "success",
    });
    expect(requireFinanceReversalContext).toHaveBeenCalledOnce();
    expect(requireFinanceReviewContext).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("reverse_expense", {
      p_idempotency_key: "expense-reverse-1",
      p_organization_id: organizationId,
      p_reason: "Duplicate payment",
      p_reversal_date: "2026-08-08",
      p_submission_id: submissionId,
    });
  });

  it("explains a Reversal date before the expense date when reversing", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "Reversal date cannot be before the original payment date" } });
    const formData = new FormData();
    formData.set("idempotencyKey", "expense-reverse-1");
    formData.set("reason", "Duplicate payment");
    formData.set("reversalDate", "2026-07-01");
    formData.set("submissionId", submissionId);
    expect(await reverseExpenseAction({}, formData)).toEqual({
      status: "error", message: "The Reversal date cannot be before the expense date. Choose the expense date or a later day.",
    });
  });

  it("reverses a grouped expense through the transaction authority", async () => {
    rpc.mockResolvedValue({ data: { status: "reversed" }, error: null });
    const formData = new FormData();
    formData.set("idempotencyKey", "expense-reverse-grouped");
    formData.set("reason", "Duplicate grouped payment");
    formData.set("reversalDate", "2026-08-08");
    formData.set("transactionId", submissionId);

    await expect(reverseExpenseAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("reverse_expense_transaction", {
      p_idempotency_key: "expense-reverse-grouped",
      p_organization_id: organizationId,
      p_reason: "Duplicate grouped payment",
      p_reversal_date: "2026-08-08",
      p_transaction_id: submissionId,
    });
  });
});

describe("finance category actions", () => {
  beforeEach(() => {
    requireSuperAdminContext.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requireSuperAdminContext.mockResolvedValue({ organizationId });
    rpc.mockResolvedValue({ data: submissionId, error: null });
  });

  it("creates an owner-expense category in its explicit namespace", async () => {
    const formData = new FormData();
    formData.set("displayLabel", "Landscaping");
    formData.set("namespace", "owner_expense");
    formData.set("reportingGroup", "maintenance");

    await expect(createFinanceCategoryAction({}, formData)).resolves.toEqual({
      message: "Owner expense category added.",
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("create_finance_category", {
      p_display_label: "Landscaping",
      p_namespace: "owner_expense",
      p_organization_id: organizationId,
      p_reporting_group: "maintenance",
    });
  });

  it("does not accept a tenant reporting group in the owner-expense namespace", async () => {
    const formData = new FormData();
    formData.set("displayLabel", "Parking");
    formData.set("namespace", "owner_expense");
    formData.set("reportingGroup", "parking");

    await expect(createFinanceCategoryAction({}, formData)).resolves.toEqual({
      message: "Choose a reporting group for the selected category type.",
      status: "error",
    });
    expect(requireSuperAdminContext).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("renames without changing category namespace or reporting mapping", async () => {
    const formData = new FormData();
    formData.set("categoryId", submissionId);
    formData.set("displayLabel", "Grounds care");
    formData.set("reportingGroup", "maintenance");

    await expect(updateFinanceCategoryAction({}, formData)).resolves.toMatchObject({
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("update_finance_category", {
      p_category_id: submissionId,
      p_display_label: "Grounds care",
      p_organization_id: organizationId,
      p_reporting_group: "maintenance",
    });
  });

  it("archives a category through the checked lifecycle RPC", async () => {
    const formData = new FormData();
    formData.set("archived", "true");
    formData.set("categoryId", submissionId);

    await expect(setFinanceCategoryArchivedAction({}, formData)).resolves.toEqual({
      message: "Finance category archived.",
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("set_finance_category_archived", {
      p_archived: true,
      p_category_id: submissionId,
      p_organization_id: organizationId,
    });
  });
});

function expenseDecisionForm(decision: "approve" | "reject", reason: string) {
  const formData = new FormData();
  formData.set("decision", decision);
  if (decision === "approve") {
    formData.set("fundingSourceConfirmed", "true");
    formData.set("payFromAccountId", sourceId);
  }
  formData.set("idempotencyKey", "expense-review-1");
  formData.set("reason", reason);
  formData.set("submissionId", submissionId);
  return formData;
}

function tenantPaymentForm() {
  const formData = ownerCollectionForm();
  formData.set("reconciliationSourceId", sourceId);
  formData.set("receivingAccountId", sourceId);
  return formData;
}

function invoicePublicationForm() {
  const formData = new FormData();
  formData.set("contactEmail", "billing@ips.example");
  formData.set("contactPhone", "+855 12 345 678");
  formData.set("invoiceId", exceptionId);
  formData.set("note", "Include the invoice number.");
  formData.set("paymentInstructions", "Bank transfer to IPS operating account.");
  return formData;
}

function ownerCollectionForm() {
  const formData = new FormData();
  formData.set("amount", "100");
  formData.set("idempotencyKey", "finance-operation-1");
  formData.set("invoiceId", exceptionId);
  formData.set("reference", "Receipt 42");
  formData.set("settlementDate", "2026-08-09");
  return formData;
}

function ownerPaymentForm() {
  const formData = new FormData();
  formData.set("amount", "65");
  formData.set("idempotencyKey", "owner-payment-1");
  formData.set("ownerInvoiceId", submissionId);
  formData.set("receivedDate", "2026-08-09");
  formData.set("reference", "Owner transfer");
  return formData;
}

function withdrawalForm() {
  const formData = new FormData();
  formData.set("amount", "50");
  formData.set("idempotencyKey", "owner-withdrawal-1");
  formData.set("ownerPersonId", sourceId);
  formData.set("propertyId", propertyId);
  formData.set("reference", "Owner transfer");
  formData.set("withdrawalDate", "2026-08-09");
  return formData;
}

function settlementReversalForm() {
  const formData = new FormData();
  formData.set("idempotencyKey", "settlement-reversal-1");
  formData.set("reason", "Duplicate settlement");
  formData.set("reversalDate", "2026-08-09");
  formData.set("settlementId", submissionId);
  return formData;
}
