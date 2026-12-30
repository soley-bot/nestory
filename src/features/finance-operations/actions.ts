"use server";
import { closedMonthMessageFor, isOwnerCashOrderError } from "@/lib/finance/closed-month-check";
import { financialFormValues, financialGenerationHeaders, FINANCIAL_GENERATION_HEADER } from "@/lib/finance/financial-write-context";
import {
  logUnmappedFinanceError,
  normalizeFinanceError,
  resolveFinanceError,
  type DatabaseErrorLike,
  type FinanceErrorRule,
} from "@/lib/finance/finance-error-message";
import { getFinancialWriteContext } from "@/lib/finance/financial-write-context.server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { transactionCommandRules } from "./transaction-delete";
import { bulkRentMonth, bulkRentOutcome, bulkRentProperty, bulkRentRow, bulkRentSelection,
  type BulkRentOutcome, type BulkRentResponse, type BulkRentRow, type BulkRentSelection } from "./bulk-rent";
import type { ExistingCostLine } from "./monthly-file/cost-sheet";
import type { RentFileBill } from "./monthly-file/rent-sheet";

import { retainExpenseEvidence } from "./retain-expense-evidence";
import { findCostWarning, readMonthCosts } from "./cost-warnings";
import { flagEntryNotClear, readNotClearRequest, withNotClearMessage } from "./not-clear";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { z } from "zod";
import { canonicalizeOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";
import {
  requireCurrentRentRetryContext,
  requireFinanceCorrectionContext,
  requireFinanceOperationContext,
  requireFinanceReviewContext,
  requireFinancePostingContext,
  requireExpenseCorrectionContext,
  requireFinanceReversalContext,
  requireFinanceSubmissionContext,
  requireHistoricalRentRecoveryContext,
  requirePermission,
  requireSuperAdminContext,
} from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import {
  isPrivilegedStepUpRequiredError,
  privilegedStepUpRequiredActionMessage,
} from "@/lib/auth/privileged-step-up-error";
import {
  paidCostEvidenceActionMessage,
  preparePaidCostEvidence,
  validatePaidCostEvidenceFile,
} from "@/features/finance-operations/paid-cost-evidence";
import {
  markReceiptPublicationFailed,
  publishTenantInvoiceArtifact,
  publishTenantReceiptArtifact,
} from "@/features/finance-operations/documents/commercial-document-artifacts";
import type { Json } from "@/types/database";
import {
  TenantReceiptHistoryReviewRequiredError,
  tenantReceiptHistoryReviewMessage,
} from "@/features/finance-operations/documents/tenant-receipt-publication-error";
import type { FinanceOperationsActionState } from "@/features/finance-operations/finance-operations.types";
import {
  leaseBillingRuleSchema,
  readLeaseBillingRuleInput,
  toLeaseBillingRulePayload,
} from "@/features/leases/lease-billing-rule-input";

// PostgreSQL accepts UUID-shaped identifiers regardless of their version nibble.
// The seeded demo records intentionally use deterministic, non-v4 UUIDs.
// The API returns at most 1000 rows for one request, so every read below asks
// for fewer than that and treats a full page as "too many", never as complete.
const rentFileBillLimit = 500;
const fileReadPageLimit = 1000;
const uuid = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "Choose a valid record.",
  );
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
const amount = z.coerce.number().positive("Enter an amount greater than zero.");
const authoritativeOwnerAmount = z.string().transform((value, context) => {
  try {
    const canonical = canonicalizeOwnerOpeningAmount(value);
    if (canonical === "0.00") {
      context.addIssue({
        code: "custom",
        message: "Enter an amount greater than zero.",
      });
      return z.NEVER;
    }
    return canonical;
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Enter a valid exact amount.",
    });
    return z.NEVER;
  }
});
const authoritativeNonnegativeAmount = z.string().transform((value, context) => {
  try {
    return canonicalizeOwnerOpeningAmount(value);
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Enter a valid exact amount.",
    });
    return z.NEVER;
  }
});

function exactAmountMinorUnits(value: string): bigint {
  const [whole, fraction = "00"] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}
const billingSchema = leaseBillingRuleSchema.and(
  z.object({
    expectedCurrentBillingRuleId: z.preprocess(
      (value) => value || null,
      z.string().trim().min(1).nullable(),
    ),
    idempotencyKey: z.string().min(8),
    leaseId: uuid,
  }),
);

const recoverRentSchema = z.object({ exceptionId: uuid });
const recoverLeaseRentPeriodSchema = z.object({
  billingPeriod: z
    .string()
    .regex(/^(current|\d{4}-\d{2})$/, "Choose a historical rent month."),
  leaseId: uuid,
});

const financeCategoryNamespace = z.enum(["owner_expense", "tenant_billing"]);
const ownerExpenseReportingGroup = z.enum([
  "vendor_bill",
  "maintenance",
  "utilities",
  "supplies",
  "other",
]);
const tenantBillingReportingGroup = z.enum([
  "utility_reimbursement",
  "parking",
  "late_fee",
  "service_fee",
  "other",
]);
const financeCategoryReportingGroup = z.union([
  ownerExpenseReportingGroup,
  tenantBillingReportingGroup,
]);
const createFinanceCategorySchema = z
  .object({
    displayLabel: z.string().trim().min(2).max(80),
    namespace: financeCategoryNamespace,
    reportingGroup: financeCategoryReportingGroup,
  })
  .superRefine((value, context) => {
    const valid =
      value.namespace === "owner_expense"
        ? ownerExpenseReportingGroup.safeParse(value.reportingGroup).success
        : tenantBillingReportingGroup.safeParse(value.reportingGroup).success;
    if (!valid) {
      context.addIssue({
        code: "custom",
        message: "Choose a reporting group for the selected category type.",
        path: ["reportingGroup"],
      });
    }
  });
const updateFinanceCategorySchema = z.object({
  categoryId: uuid,
  displayLabel: z.string().trim().min(2).max(80),
  reportingGroup: financeCategoryReportingGroup,
});
const archiveFinanceCategorySchema = z.object({
  archived: z.enum(["true", "false"]).transform((value) => value === "true"),
  categoryId: uuid,
});

const manualTenantChargeSchema = z.object({
    amount,
    billingPeriod: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, "Choose a month."),
    categoryAccountId: uuid,
    description: z.string().trim().max(240),
    dueDate: date,
    idempotencyKey: z.string().min(8),
    leaseId: uuid,
  });

const invoiceSettlementSchema = z.object({
  amount,
  idempotencyKey: z.string().min(8),
  invoiceId: uuid,
  reference: z.string().trim().max(160),
  settlementDate: date,
});

const paymentSchema = invoiceSettlementSchema.extend({
  receivingAccountId: uuid,
});

const invoicePublicationSchema = z.object({
  contactEmail: z.string().trim().email().max(180),
  contactPhone: z.string().trim().min(3).max(60),
  invoiceId: uuid,
  note: z.string().trim().max(500),
  paymentInstructions: z.string().trim().min(3).max(1200),
}).strict();

const receiptPublicationRetrySchema = z.object({ paymentId: uuid }).strict();

function formDataWithoutActionMetadata(formData: FormData) {
  return financialFormValues(formData);
}
const RECEIPT_PUBLICATION_FAILURE_CATEGORY = "storage_unavailable";

const settlementReversalSchema = z.object({
  idempotencyKey: z.string().min(8),
  reason: z.string().trim().min(3).max(500),
  reversalDate: date,
  settlementId: uuid,
});

const legacyExpenseSchema = z.object({
  categoryAccountId: uuid,
  expenseDate: date,
  idempotencyKey: z.string().min(8),
  internalCost: authoritativeOwnerAmount,
  internalMarkup: authoritativeNonnegativeAmount,
  propertyId: uuid,
  payFromAccountId: uuid,
  reference: z
    .string()
    .trim()
    .max(160),
  responsibility: z.enum(["owner", "tenant"]),
  tenantInvoiceId: z.preprocess((value) => value || null, uuid.nullable()),
  unitId: z.preprocess((value) => value || null, uuid.nullable()),
  vendorLabel: z.string().trim().min(2).max(120),
});

const nullableExactAmount = z.preprocess(
  (value) => value === null || value === undefined || value === "" ? null : value,
  authoritativeNonnegativeAmount.nullable(),
);

const expenseTransactionLineSchema = z
  .object({
    amount: authoritativeOwnerAmount,
    categoryAccountId: uuid,
    description: z.string().trim().min(2).max(500),
    internalMarkupAmount: z
      .preprocess(
        (value) => value === null || value === undefined || value === "" ? "0" : value,
        authoritativeNonnegativeAmount,
      ),
    ownerCashAmount: nullableExactAmount,
    propertyId: uuid,
    tenantInvoiceId: z.preprocess((value) => value || null, uuid.nullable()),
    unitId: z.preprocess((value) => value || null, uuid.nullable()),
  })
  .superRefine((line, context) => {
    if (
      line.ownerCashAmount !== null &&
      exactAmountMinorUnits(line.ownerCashAmount) > exactAmountMinorUnits(line.amount)
    ) {
      context.addIssue({
        code: "custom",
        message: "Owner cash cannot exceed the expense line amount.",
        path: ["ownerCashAmount"],
      });
    }
  });

const expenseTransactionSchema = z
  .object({
    expenseDate: date,
    externalPayeeLabel: z.string().trim().max(120),
    idempotencyKey: z.string().min(8).max(160),
    lines: z.string().transform((value, context) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        context.addIssue({ code: "custom", message: "Expense lines are invalid." });
        return z.NEVER;
      }
    }).pipe(z.array(expenseTransactionLineSchema).min(1).max(20)),
    payeeMode: z.enum(["person", "external"]),
    payeePersonId: z.preprocess((value) => value || null, uuid.nullable()),
    payFromAccountId: uuid,
    reference: z.string().trim().max(160),
    responsibility: z.enum(["owner", "tenant"]),
  })
  .superRefine((value, context) => {
    if (value.payeeMode === "person" && !value.payeePersonId) {
      context.addIssue({
        code: "custom",
        message: "Choose an existing payee.",
        path: ["payeePersonId"],
      });
    }
    if (value.payeeMode === "external" && value.externalPayeeLabel.length < 2) {
      context.addIssue({
        code: "custom",
        message: "Enter the one-time external payee.",
        path: ["externalPayeeLabel"],
      });
    }
    if (value.responsibility === "tenant" && value.lines.length !== 1) {
      context.addIssue({
        code: "custom",
        message: "Tenant recovery supports one expense line at a time.",
        path: ["lines"],
      });
    }
    value.lines.forEach((line, index) => {
      if (value.responsibility === "tenant" && !line.tenantInvoiceId) {
        context.addIssue({
          code: "custom",
          message: "Choose the tenant invoice for this charge.",
          path: ["lines", index, "tenantInvoiceId"],
        });
      }
      if (value.responsibility === "tenant" && line.ownerCashAmount !== null) {
        context.addIssue({
          code: "custom",
          message: "Owner cash applies only to owner expenses.",
          path: ["lines", index, "ownerCashAmount"],
        });
      }
    });
  });

const expenseReviewSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  fundingSourceConfirmed: z.preprocess(
    (value) => value === "true",
    z.boolean(),
  ),
  idempotencyKey: z.string().min(8),
  reason: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value.length === 0 || value.length >= 3, {
      message: "Review notes must contain at least 3 characters.",
    }),
  payFromAccountId: z.preprocess(
    (value) => value || null,
    uuid.nullable(),
  ),
  submissionId: z.preprocess((value) => value || null, uuid.nullable()),
  transactionId: z.preprocess((value) => value || null, uuid.nullable()),
}).refine((value) => Boolean(value.submissionId) !== Boolean(value.transactionId), {
  message: "Choose one expense review record.",
});

const expenseReversalSchema = z.object({
  idempotencyKey: z.string().min(8),
  reason: z.string().trim().min(3).max(500),
  reversalDate: date,
  submissionId: z.preprocess((value) => value || null, uuid.nullable()),
  transactionId: z.preprocess((value) => value || null, uuid.nullable()),
}).refine((value) => Boolean(value.submissionId) !== Boolean(value.transactionId), {
  message: "Choose one expense reversal record.",
});

const ownerPaymentSchema = z.object({
  amount: authoritativeOwnerAmount,
  idempotencyKey: z.string().min(8),
  ownerInvoiceId: uuid,
  receivedDate: date,
  reference: z.string().trim().max(160),
});

const withdrawalSchema = z.object({
  amount: authoritativeOwnerAmount,
  idempotencyKey: z.string().min(8),
  ownerPersonId: uuid,
  propertyId: uuid,
  reference: z.string().trim().min(1).max(160),
  withdrawalDate: date,
});

export async function saveLeaseBillingAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = billingSchema.safeParse({
    ...readLeaseBillingRuleInput(formData),
    expectedCurrentBillingRuleId: formData.get(
      "expectedCurrentBillingRuleId",
    ),
    idempotencyKey: formData.get("idempotencyKey"),
    leaseId: formData.get("leaseId"),
  });
  if (!parsed.success) return validationError(parsed.error);

  const context = await requirePermission("leases.change_terms");
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("save_lease_billing_rules", {
    p_billing_rule: toLeaseBillingRulePayload(parsed.data),
    p_expected_current_billing_rule_id:
      parsed.data.expectedCurrentBillingRuleId as string,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_lease_id: parsed.data.leaseId,
    p_organization_id: context.organizationId,
  });
  if (error) return databaseActionError(error, "save_lease_billing_rules");
  revalidateFinance();
  return { message: "Lease billing rules saved.", status: "success" };
}

export async function recoverRentGenerationExceptionAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = recoverRentSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  const context = await requireCurrentRentRetryContext();
  const supabase = await createSupabaseServerClient(formData);
  const { data, error } = await supabase.rpc(
    "recover_rent_generation_exception",
    {
      p_exception_id: parsed.data.exceptionId,
      p_organization_id: context.organizationId,
    },
  );
  if (error) {
    return databaseActionError(error, "recover_rent_generation_exception", undefined,
      "We could not retry this rent month. Check the lease rent setup, then try again.");
  }

  const result = asActionResult(data);
  if (result?.status === "failed") {
    return {
      message:
        typeof result.message === "string"
          ? result.message
          : "Review the lease rent setup and try again.",
      status: "error",
    };
  }

  revalidateFinance();
  return { message: "Rent generation retried.", status: "success" };
}

export async function recoverLeaseRentPeriodAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = recoverLeaseRentPeriodSchema.safeParse(
    financialFormValues(formData),
  );
  if (!parsed.success) return validationError(parsed.error);

  // The database resolves the selected lease's billing clock at execution time.
  // An organization calendar date cannot determine current-month authority.
  const currentManualMonth = parsed.data.billingPeriod === "current";
  const context = currentManualMonth
    ? await requireCurrentRentRetryContext()
    : await requireHistoricalRentRecoveryContext();
  if (currentManualMonth) {
    const financial = await getFinancialWriteContext(context.organizationId);
    if (financial.status !== "open" || financial.automatic_rent_enabled !== false ||
      financialGenerationHeaders(formData)[FINANCIAL_GENERATION_HEADER] !== String(financial.generation)) {
      return actionError("Reload the workspace. Current-month generation requires an open session with automatic rent invoices off.");
    }
  }
  const supabase = await createSupabaseServerClient(formData);
  const { data, error } = currentManualMonth ? await supabase.rpc("generate_current_lease_rent", {
    p_lease_id: parsed.data.leaseId,
    p_organization_id: context.organizationId,
  }) : await supabase.rpc("recover_lease_rent_period", {
    p_billing_period_start: `${parsed.data.billingPeriod}-01`,
    p_lease_id: parsed.data.leaseId,
    p_organization_id: context.organizationId,
  });
  if (error) return databaseActionError(error, "generate_or_recover_lease_rent");

  const result = asActionResult(data);
  if (result?.status === "failed") {
    return {
      message:
        typeof result.message === "string"
          ? result.message
          : "Review the lease rent setup and try again.",
      status: "error",
    };
  }

  if ((result?.status !== "generated" && result?.status !== "already_generated") || typeof result.invoiceId !== "string" || !result.invoiceId) {
    return actionError("Could not confirm the rent invoice. Check the rent register before trying again.");
  }
  revalidateFinance();
  return { message: "Rent invoice ready for the selected month.", status: "success" };
}

// Messages for "Generate past rent". They win over the shared catalog.
const bulkRentRules: readonly FinanceErrorRule[] = [
  { pattern: /bulk_rent_choose_past_month/, message: "Choose a month that has ended." },
  { pattern: /bulk_rent_forbidden/, message: "Only a Super Admin can make past rent bills. Ask a finance admin." },
];
const bulkRentUnconfirmed = "We could not check the rent bills. Review the month again before you try again.";

function bulkRentError(error: DatabaseErrorLike, where: string) {
  return databaseErrorText(error, where, bulkRentRules, bulkRentUnconfirmed);
}

/** Read-only: cost lines already in the books in the month of the paid date, so a file line is not added twice. */
export async function previewCostFileAction(paidDate: string): Promise<{ data: ExistingCostLine[]; revision: number } | { error: string }> {
  const context = await requireFinanceSubmissionContext();
  if (!date.safeParse(paidDate).success) return { error: "Choose a valid date." };
  const supabase = await createSupabaseServerClient();
  const [saved, removed, closed] = await Promise.all([
    readMonthCosts(supabase, context.organizationId, paidDate),
    supabase.from("finance_expense_items").select("id", { count: "exact", head: true })
      .eq("organization_id", context.organizationId).eq("paid_date", paidDate).not("archived_at", "is", null),
    supabase.from("expense_submissions").select("id", { count: "exact", head: true })
      .eq("organization_id", context.organizationId).eq("expense_date", paidDate).not("status", "in", "(submitted,approved)"),
  ]);
  if (!saved || removed.error || closed.error || removed.count === null || closed.count === null) return { error: "The costs in Nestory could not be loaded. Try again." };
  return {
    data: saved,
    // Grows when a cost on this date is rejected, cancelled or removed, so the same file lines can be sent again.
    revision: removed.count + closed.count,
  };
}

/** Read-only: the rent bills of one month, for matching the lines of the monthly Excel file. */
export async function previewRentFileAction(month: string): Promise<{ data: RentFileBill[] } | { error: string }> {
  const context = await requireFinanceOperationContext();
  if (!bulkRentMonth.safeParse(month).success) return { error: "Choose a valid month." };
  const supabase = await createSupabaseServerClient();
  const [year, monthNumber] = month.split("-").map(Number);
  const nextMonth = monthNumber === 12 ? `${year + 1}-01-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}-01`;
  const invoices = await supabase.from("tenant_invoices")
    .select("id, invoice_number, property_id, unit_id, collection_route, total_amount")
    .eq("organization_id", context.organizationId).is("voided_at", null)
    .gte("billing_period_start", `${month}-01`).lt("billing_period_start", nextMonth)
    .order("id").limit(rentFileBillLimit + 1);
  if (invoices.error) return { error: "The rent bills could not be loaded. Try again." };
  if (invoices.data.length > rentFileBillLimit) return { error: "This month has too many bills for one file." };
  // Read balance and total from the invoice balance view: it accounts for historical
  // rent corrections, which keep the original line and add a reversal and a replacement.
  const balanceByInvoice = new Map<string, { balanceDue: number; totalAmount: number }>();
  const paymentsByInvoice = new Map<string, number>();
  for (let start = 0; start < invoices.data.length; start += 50) {
    const ids = invoices.data.slice(start, start + 50).map((invoice) => invoice.id);
    const [balances, payments] = await Promise.all([
      supabase.from("tenant_invoice_balances").select("id, balance_due, total_amount")
        .eq("organization_id", context.organizationId).in("id", ids).limit(fileReadPageLimit),
      supabase.from("tenant_invoice_payments").select("invoice_id")
        .eq("organization_id", context.organizationId).in("invoice_id", ids).limit(fileReadPageLimit),
    ]);
    if (balances.error || payments.error || balances.data.length >= fileReadPageLimit || payments.data.length >= fileReadPageLimit) {
      return { error: "The rent bills could not be loaded. Try again." };
    }
    for (const balance of balances.data) {
      if (!balance.id) continue;
      balanceByInvoice.set(balance.id, { balanceDue: Number(balance.balance_due ?? 0), totalAmount: Number(balance.total_amount ?? 0) });
    }
    for (const payment of payments.data) paymentsByInvoice.set(payment.invoice_id, (paymentsByInvoice.get(payment.invoice_id) ?? 0) + 1);
  }
  return {
    data: invoices.data.map((invoice) => ({
      balanceDue: balanceByInvoice.get(invoice.id)?.balanceDue ?? 0,
      collectionRoute: invoice.collection_route === "direct_to_owner" ? "direct_to_owner" : "through_ips",
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      paymentCount: paymentsByInvoice.get(invoice.id) ?? 0,
      propertyId: invoice.property_id,
      totalAmount: balanceByInvoice.get(invoice.id)?.totalAmount ?? Number(invoice.total_amount),
      unitId: invoice.unit_id,
    })),
  };
}

export async function previewBulkRentAction(month: string, property: string | null): Promise<BulkRentResponse<BulkRentRow[]>> {
  const context = await requireHistoricalRentRecoveryContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.isSuperAdmin) return { error: bulkRentError("bulk_rent_forbidden", "bulk_rent") };
  if (!bulkRentMonth.safeParse(month).success || !bulkRentProperty.safeParse(property).success) return { error: "Choose a valid month and property." };
  const supabase = await createSupabaseServerClient();
  const rows: BulkRentRow[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await supabase.rpc("preview_pilot_bulk_rent", {
      p_org: context.organizationId, p_month: `${month}-01`, p_after: after, p_property: property ?? undefined,
    });
    if (page.error) return { error: bulkRentError(page.error, "preview_pilot_bulk_rent") };
    const parsed = bulkRentRow.array().safeParse(page.data);
    if (!parsed.success) return { error: bulkRentUnconfirmed };
    for (const lease of parsed.data) {
      if (after && lease.leaseId <= after) return { error: bulkRentUnconfirmed };
      rows.push(lease);
      after = lease.leaseId;
    }
    if (parsed.data.length < 100) return { data: rows };
  }
}

export async function postBulkRentAction(month: string, property: string | null, selection: BulkRentSelection, intent: FormData):
Promise<BulkRentResponse<BulkRentOutcome[]>> {
  const context = await requireHistoricalRentRecoveryContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.isSuperAdmin) return { error: bulkRentError("bulk_rent_forbidden", "bulk_rent") };
  const items = bulkRentSelection.safeParse(selection);
  if (!bulkRentMonth.safeParse(month).success || !bulkRentProperty.safeParse(property).success || !items.success) {
    return { error: "Review the rental month and select the leases again." };
  }
  const supabase = await createSupabaseServerClient(intent);
  const { data, error } = await supabase.rpc("post_pilot_bulk_rent", {
    p_org: context.organizationId, p_month: `${month}-01`, p_items: items.data, p_property: property ?? undefined,
  });
  if (error) return { error: bulkRentError(error, "post_pilot_bulk_rent") };
  const results = bulkRentOutcome.array().safeParse(data);
  if (!results.success || results.data.length !== items.data.length ||
    !items.data.every(item => results.data.some(result => result.leaseId === item.id))) return { error: bulkRentUnconfirmed };
  if (results.data.some(result => result.status === "generated")) revalidateFinance();
  return { data: results.data };
}

const paidRentReview = z.object({
  month: date, rent: z.number().positive(), fee: z.number().nonnegative(),
  currency: z.literal("USD"), receipt: z.string().min(1), receivedDate: date, token: z.string().regex(/^[0-9a-f]{32}$/),
});

// Messages for "Review as monthly rent". They win over the shared catalog.
const paidRentReviewRules: readonly FinanceErrorRule[] = [
  { pattern: /Privileged email verification required/, message: privilegedStepUpRequiredActionMessage },
  { pattern: /paid_rent_closed/, message: "The owner statement for this month is already closed. Ask a finance admin." },
  { pattern: /paid_rent_changed/, message: "The charge or the lease has changed. Click Review as monthly rent again." },
  { pattern: /paid_rent_lease_mismatch/,
    message: "The amount, tenant or month does not match the lease. Check the rent on the lease first." },
  { pattern: /paid_rent_not_eligible/,
    message: "This only works for one rent charge that is fully paid and has its first receipt." },
  { pattern: /forbidden/, message: "Only a Super Admin with access to this property can change this charge. Ask a finance admin." },
];
const paidRentUnconfirmed = "We could not check this charge. Refresh the page and review it again.";

function paidRentReviewError(error: DatabaseErrorLike, where: string) {
  return databaseErrorText(error, where, paidRentReviewRules, paidRentUnconfirmed);
}

export async function previewPaidLeaseRentAction(invoiceId: string): Promise<BulkRentResponse<z.infer<typeof paidRentReview>>> {
  const context = await requireHistoricalRentRecoveryContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.isSuperAdmin) return { error: paidRentReviewError("forbidden", "paid_lease_rent") };
  if (!uuid.safeParse(invoiceId).success) return { error: "Select an invoice to review." };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("preview_paid_lease_rent", { p_org: context.organizationId, p_invoice: invoiceId });
  if (error) return { error: paidRentReviewError(error, "preview_paid_lease_rent") };
  const review = paidRentReview.safeParse(data);
  return review.success ? { data: review.data } : { error: paidRentUnconfirmed };
}

export async function confirmPaidLeaseRentAction(invoiceId: string, token: string, intent: FormData): Promise<BulkRentResponse<true>> {
  const context = await requireHistoricalRentRecoveryContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.isSuperAdmin) return { error: paidRentReviewError("forbidden", "paid_lease_rent") };
  if (!uuid.safeParse(invoiceId).success || !paidRentReview.shape.token.safeParse(token).success) return { error: "Review the invoice first." };
  const supabase = await createSupabaseServerClient(intent);
  const { data, error } = await supabase.rpc("confirm_paid_lease_rent", { p_org: context.organizationId, p_invoice: invoiceId, p_token: token });
  if (error) return { error: paidRentReviewError(error, "confirm_paid_lease_rent") };
  const result = paidRentReview.extend({ invoiceId: uuid }).safeParse(data);
  if (!result.success || result.data.invoiceId !== invoiceId || result.data.token !== token) return { error: paidRentUnconfirmed };
  revalidateFinance();
  revalidatePath("/reports", "layout");
  return { data: true };
}

export async function createManualTenantChargeAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = manualTenantChargeSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);

  const context = await requirePermission("finance.record_payments");
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("create_manual_tenant_charge_with_account", {
    p_amount: parsed.data.amount,
    p_billing_period_start: `${parsed.data.billingPeriod}-01`,
    p_category_account_id: parsed.data.categoryAccountId,
    p_description: parsed.data.description,
    p_due_date: parsed.data.dueDate,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_lease_id: parsed.data.leaseId,
    p_organization_id: context.organizationId,
  });
  if (error) return databaseActionError(error, "create_manual_tenant_charge_with_account");
  revalidateFinance();
  revalidatePath(`/leases/${parsed.data.leaseId}`);
  return { message: "Charge added.", status: "success" };
}

export async function createFinanceCategoryAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = createFinanceCategorySchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("create_finance_category", {
    p_display_label: parsed.data.displayLabel,
    p_namespace: parsed.data.namespace,
    p_organization_id: context.organizationId,
    p_reporting_group: parsed.data.reportingGroup,
  });
  if (error) return databaseActionError(error, "create_finance_category");
  revalidateFinance();
  return {
    message:
      parsed.data.namespace === "owner_expense"
        ? "Owner expense category added."
        : "Tenant billing category added.",
    status: "success",
  };
}

export async function updateFinanceCategoryAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = updateFinanceCategorySchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("update_finance_category", {
    p_category_id: parsed.data.categoryId,
    p_display_label: parsed.data.displayLabel,
    p_organization_id: context.organizationId,
    p_reporting_group: parsed.data.reportingGroup,
  });
  if (error) return databaseActionError(error, "update_finance_category");
  revalidateFinance();
  return { message: "Finance category renamed.", status: "success" };
}

export async function setFinanceCategoryArchivedAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = archiveFinanceCategorySchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("set_finance_category_archived", {
    p_archived: parsed.data.archived,
    p_category_id: parsed.data.categoryId,
    p_organization_id: context.organizationId,
  });
  if (error) return databaseActionError(error, "set_finance_category_archived");
  revalidateFinance();
  return {
    message: parsed.data.archived
      ? "Finance category archived."
      : "Finance category restored.",
    status: "success",
  };
}

function withRealPaidDay(reference: string | null | undefined, day: string) {
  const paid = `(paid ${formatCalendarDate(day)})`;
  return `${(reference ?? "").trim().slice(0, 159 - paid.length)} ${paid}`.trim();
}

export async function recordTenantInvoicePaymentAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = paymentSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  const notClear = readNotClearRequest(formData, parsed.data.settlementDate);
  if (notClear && "error" in notClear) return { message: notClear.error, status: "error" };
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const allocationResult = parseAllocations(formData);
  if (!allocationResult.success) return validationError(allocationResult.error);
  const allocations = allocationResult.data;
  // Rent paid a few days early belongs to its rent month. The real day stays in the note.
  const rentMonthStart = formData.get("saveInRentMonth");
  const early = typeof rentMonthStart === "string" && /^\d{4}-\d{2}-01$/.test(rentMonthStart)
    && parsed.data.settlementDate < rentMonthStart ? rentMonthStart : null;
  const { data, error } = await supabase.rpc("record_tenant_invoice_payment_with_account", {
    p_allocations: allocations.length > 0 ? (allocations as Json) : null,
    p_amount: parsed.data.amount,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_invoice_id: parsed.data.invoiceId,
    p_organization_id: context.organizationId,
    p_received_date: early ?? parsed.data.settlementDate,
    p_receiving_account_id: parsed.data.receivingAccountId,
    p_reference: early ? withRealPaidDay(parsed.data.reference, parsed.data.settlementDate) : parsed.data.reference,
  });
  if (error) return databaseActionError(error, "record_tenant_invoice_payment_with_account");
  const paymentId =
    typeof data === "string" && uuid.safeParse(data).success ? data : null;
  if (!paymentId) {
    revalidateTenantPayment();
    return receiptUnavailableState();
  }
  const flagged = notClear
    ? await flagEntryNotClear(supabase, context.organizationId, "tenant_invoice_payment", paymentId, notClear)
    : false;

  try {
    const artifact = await publishTenantReceiptArtifact({
      actorId: context.userId,
      client: supabase,
      organizationId: context.organizationId,
      paymentId,
    });
    revalidateTenantPayment();
    return {
      artifactHref: artifact.href,
      artifactId: artifact.artifactId,
      message: withNotClearMessage("Payment recorded.", notClear, flagged),
      paymentId,
      publicationStatus: "published",
      status: "success",
    };
  } catch (error) {
    try {
      await markReceiptPublicationFailed(
        supabase,
        context.organizationId,
        paymentId,
        RECEIPT_PUBLICATION_FAILURE_CATEGORY,
      );
    } catch {
      // Receipt failure persistence must not change the committed payment result.
    }
    revalidateTenantPayment();
    unstable_rethrow(error);
    if (error instanceof TenantReceiptHistoryReviewRequiredError) {
      return {
        ...receiptUnavailableState(paymentId),
        message: withNotClearMessage(`Payment recorded. ${tenantReceiptHistoryReviewMessage}`, notClear, flagged),
        receiptRequiresReview: true,
      };
    }
    const unavailable = receiptUnavailableState(paymentId);
    return { ...unavailable, message: withNotClearMessage(unavailable.message ?? "", notClear, flagged) };
  }
}

export async function publishTenantInvoicePdfAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = invoicePublicationSchema.safeParse(
    formDataWithoutActionMetadata(formData),
  );
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const artifact = await publishTenantInvoiceArtifact({
      actorId: context.userId,
      client: supabase,
      invoiceId: parsed.data.invoiceId,
      organizationId: context.organizationId,
      publicationInput: {
        contactEmail: parsed.data.contactEmail,
        contactPhone: parsed.data.contactPhone,
        note: parsed.data.note || null,
        paymentInstructions: parsed.data.paymentInstructions,
      },
    });
    revalidateFinance();
    return {
      artifactHref: artifact.href,
      artifactId: artifact.artifactId,
      message: "Invoice published.",
      publicationStatus: "published",
      status: "success",
    };
  } catch (error) {
    unstable_rethrow(error);
    revalidateFinance();
    return { message: "Invoice PDF unavailable.", status: "error" };
  }
}

export async function retryTenantReceiptPdfAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = receiptPublicationRetrySchema.safeParse(
    formDataWithoutActionMetadata(formData),
  );
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const artifact = await publishTenantReceiptArtifact({
      actorId: context.userId,
      client: supabase,
      organizationId: context.organizationId,
      paymentId: parsed.data.paymentId,
    });
    revalidateFinance();
    return {
      artifactHref: artifact.href,
      artifactId: artifact.artifactId,
      message: "Receipt published.",
      publicationStatus: "published",
      status: "success",
    };
  } catch (error) {
    unstable_rethrow(error);
    revalidateFinance();
    if (error instanceof TenantReceiptHistoryReviewRequiredError) {
      return {
        message: tenantReceiptHistoryReviewMessage,
        receiptRequiresReview: true,
        status: "error",
      };
    }
    return { message: "Receipt PDF unavailable.", status: "error" };
  }
}

export async function confirmOwnerCollectionAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = invoiceSettlementSchema.safeParse(
    financialFormValues(formData),
  );
  if (!parsed.success) return validationError(parsed.error);
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const allocationResult = parseAllocations(formData);
  if (!allocationResult.success) return validationError(allocationResult.error);
  const allocations = allocationResult.data;
  const { data, error } = await supabase.rpc("confirm_owner_collected_rent", {
    p_allocations: allocations.length > 0 ? (allocations as Json) : null,
    p_amount: parsed.data.amount,
    p_confirmed_date: parsed.data.settlementDate,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_invoice_id: parsed.data.invoiceId,
    p_organization_id: context.organizationId,
    p_reference: parsed.data.reference,
  });
  if (error) return databaseActionError(error, "confirm_owner_collected_rent");
  revalidateFinance();
  return {
    message: "Owner collection confirmed.",
    ...(typeof data === "string" ? { paymentId: data } : {}),
    status: "success",
  };
}

export async function reverseTenantInvoicePaymentAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = settlementReversalSchema.safeParse(
    financialFormValues(formData),
  );
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("reverse_tenant_invoice_payment", {
    p_idempotency_key: parsed.data.idempotencyKey,
    p_organization_id: context.organizationId,
    p_payment_id: parsed.data.settlementId,
    p_reason: parsed.data.reason,
    p_reversal_date: parsed.data.reversalDate,
  });
  if (error) return databaseActionError(error, "reverse_tenant_invoice_payment", transactionCommandRules);
  revalidateFinance();
  return { message: "Tenant payment reversed.", status: "success" };
}

export async function reverseOwnerCollectionConfirmationAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = settlementReversalSchema.safeParse(
    financialFormValues(formData),
  );
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc(
    "reverse_owner_collection_confirmation",
    {
      p_confirmation_id: parsed.data.settlementId,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_organization_id: context.organizationId,
      p_reason: parsed.data.reason,
      p_reversal_date: parsed.data.reversalDate,
    },
  );
  if (error) return databaseActionError(error, "reverse_owner_collection_confirmation", transactionCommandRules);
  revalidateFinance();
  return { message: "Owner collection reversed.", status: "success" };
}

export async function submitExpenseAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const posting = formData.get("expenseIntent") === "post";
  if (posting && (!formData.has("lines") || (formData.has("replacementTransactionId") || formData.has("replacementSubmissionId")) || !["owner", "tenant"].includes(String(formData.get("responsibility"))))) {
    return actionError("Direct posting is available for new expenses only.");
  }
  if (posting && formData.get("confirmedPayFromAccountId") !== formData.get("payFromAccountId")) {
    return actionError("Confirm the paid-from account before posting the expense.");
  }
  const evidenceFile = formData.get("evidenceFile");
  // React's multipart decoder gives an unselected file input the default
  // Blob filename. Accept both representations of that empty browser part.
  const isEmptyFileInput = evidenceFile instanceof File && evidenceFile.size === 0 && (
    evidenceFile.name === "" ||
    (evidenceFile.name === "blob" && evidenceFile.type === "application/octet-stream")
  );
  const hasEvidence = evidenceFile !== null && !isEmptyFileInput;
  const evidenceError = hasEvidence ? validatePaidCostEvidenceFile(evidenceFile) : null;
  if (evidenceError) return actionError(evidenceError);
  if (formData.has("lines")) {
    const parsed = expenseTransactionSchema.safeParse(financialFormValues(formData));
    if (!parsed.success) return validationError(parsed.error);
    // Only new expenses can be marked "Not clear"; a correction keeps its own dates.
    const notClear = formData.has("replacementTransactionId") || formData.has("replacementSubmissionId")
      ? null
      : readNotClearRequest(formData, parsed.data.expenseDate);
    if (notClear && "error" in notClear) return { message: notClear.error, status: "error" };
    const legacyReplacement = formData.has("replacementSubmissionId");
    if (legacyReplacement && formData.has("replacementTransactionId")) return actionError("Choose one original expense to correct.");
    const replacement = (legacyReplacement || formData.has("replacementTransactionId")) ? z.object({
      replacementTransactionId: uuid,
      expectedStatus: z.enum(["submitted", "approved"]),
      replacementReason: z.string().trim().min(3).max(500),
      reversalDate: date,
    }).safeParse({ ...financialFormValues(formData), replacementTransactionId: formData.get(legacyReplacement ? "replacementSubmissionId" : "replacementTransactionId") }) : null;
    if (replacement && !replacement.success) return validationError(replacement.error);
    if (legacyReplacement && replacement?.success && replacement.data.expectedStatus !== "approved") return actionError("Only posted legacy expenses support linked correction.");

    const context = await requireFinanceSubmissionContext();
    if (posting) {
      await requireFinancePostingContext(parsed.data.responsibility);
    }
    if (replacement?.success && replacement.data.expectedStatus === "approved") await requireExpenseCorrectionContext();
    const supabase = await createSupabaseServerClient(formData);
    if (!replacement && parsed.data.responsibility === "owner" && formData.get("costsAlreadyChecked") !== "1") {
      const warning = await findCostWarning(supabase, context.organizationId, parsed.data.expenseDate, parsed.data.lines);
      if (warning && formData.get("confirmedCostWarning") !== warning) {
        return { costWarning: warning, message: "Not saved yet. Read the note above, then tick the box to save.", status: "error" };
      }
    }
    let evidenceDocumentId: string | null = null;
    try {
      if (hasEvidence) {
        const evidence = await preparePaidCostEvidence({
          actorId: context.userId,
          file: evidenceFile as File,
          idempotencyKey: parsed.data.idempotencyKey,
          organizationId: context.organizationId,
          propertyId: parsed.data.lines[0].propertyId,
          requestClient: supabase,
        });
        evidenceDocumentId = evidence.documentId;
      } else if (replacement?.success) {
        evidenceDocumentId = await retainExpenseEvidence({
          organizationId: context.organizationId, actorId: context.userId,
          transactionId: replacement.data.replacementTransactionId,
          legacySubmission: legacyReplacement,
          propertyId: parsed.data.lines[0].propertyId, idempotencyKey: parsed.data.idempotencyKey,
        }, formData);
      }
    } catch (error) {
      unstable_rethrow(error);
      return actionError(paidCostEvidenceActionMessage(error));
    }

    const expensePayload = {
      p_currency: "USD" as const,
      p_expense_date: parsed.data.expenseDate,
      p_external_payee_label:
        parsed.data.payeeMode === "external"
          ? parsed.data.externalPayeeLabel
          : null,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_lines: parsed.data.lines.map((line) => ({
        amount: line.amount,
        category_account_id: line.categoryAccountId,
        description: line.description,
        internal_markup_amount: line.internalMarkupAmount,
        owner_cash_amount: line.ownerCashAmount,
        property_id: line.propertyId,
        tenant_invoice_id: line.tenantInvoiceId,
        unit_id: line.unitId,
      })) satisfies Json,
      p_organization_id: context.organizationId,
      p_payee_person_id:
        parsed.data.payeeMode === "person" ? parsed.data.payeePersonId : null,
      p_pay_from_account_id: parsed.data.payFromAccountId,
      p_reference: parsed.data.reference || null,
      p_responsibility: parsed.data.responsibility,
      p_supporting_document_id: evidenceDocumentId,
    };
    const { data: expenseResult, error } = replacement?.success && legacyReplacement
      ? await supabase.rpc("replace_legacy_expense_submission", {
          ...expensePayload,
          p_submission_id: replacement.data.replacementTransactionId,
          p_reason: replacement.data.replacementReason,
          p_reversal_date: replacement.data.reversalDate,
        })
      : replacement?.success ? await supabase.rpc("replace_expense_transaction", {
          ...expensePayload,
          p_transaction_id: replacement.data.replacementTransactionId,
          p_expected_status: replacement.data.expectedStatus,
          p_reason: replacement.data.replacementReason,
          p_reversal_date: replacement.data.reversalDate,
        })
      : await supabase.rpc(posting ? "post_expense_transaction" : "submit_expense_transaction", expensePayload);
    if (isPrivilegedStepUpRequiredError(error)) {
      return actionError(privilegedStepUpRequiredActionMessage);
    }
    if (error) return expenseWorkflowError(error, replacement?.success ? legacyReplacement ? "replace_legacy_expense_submission" : "replace_expense_transaction" : posting ? "post_expense_transaction" : "submit_expense_transaction");
    const transactionId = notClear ? expenseTransactionId(expenseResult) : null;
    const flagged = notClear && transactionId
      ? await flagEntryNotClear(supabase, context.organizationId, "expense_transaction", transactionId, notClear)
      : false;
    revalidateFinance();
    const message = replacement?.success ? replacement.data.expectedStatus === "approved" ? "Expense corrected. Reports and balances are updated; the original is kept in history." : "Changes saved for review. The previous version is kept in history." : posting ? "Expense posted. Reports and balances are updated." : "Paid cost submitted for Finance review.";
    return {
      message: withNotClearMessage(message, notClear, flagged),
      status: "success",
    };
  }

  const parsed = legacyExpenseSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  if (parsed.data.responsibility === "tenant" && !parsed.data.tenantInvoiceId) {
    return actionError("Choose the tenant invoice for this charge.");
  }
  const context = await requireFinanceSubmissionContext();
  const supabase = await createSupabaseServerClient(formData);
  let evidenceDocumentId: string | null = null;
  try {
    if (hasEvidence) {
      const evidence = await preparePaidCostEvidence({
        actorId: context.userId,
        file: evidenceFile as File,
        idempotencyKey: parsed.data.idempotencyKey,
        organizationId: context.organizationId,
        propertyId: parsed.data.propertyId,
        requestClient: supabase,
      });
      evidenceDocumentId = evidence.documentId;
    }
  } catch (error) {
    unstable_rethrow(error);
    return actionError(paidCostEvidenceActionMessage(error));
  }
  const { error } = await supabase.rpc("submit_expense_with_accounts", {
    p_currency: "USD",
    p_category_account_id: parsed.data.categoryAccountId,
    p_expense_date: parsed.data.expenseDate,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_internal_cost_amount: parsed.data.internalCost,
    p_internal_markup_amount: parsed.data.internalMarkup,
    p_organization_id: context.organizationId,
    p_property_id: parsed.data.propertyId,
    p_pay_from_account_id: parsed.data.payFromAccountId,
    p_reference: parsed.data.reference || null,
    p_responsibility: parsed.data.responsibility,
    p_source_id: null,
    p_source_type: "general",
    p_supporting_document_id: evidenceDocumentId,
    p_tenant_invoice_id: parsed.data.tenantInvoiceId,
    p_unit_id: parsed.data.unitId,
    p_vendor_label: parsed.data.vendorLabel,
    p_vendor_person_id: null,
  });
  if (isPrivilegedStepUpRequiredError(error)) {
    return actionError(privilegedStepUpRequiredActionMessage);
  }
  if (error) return databaseActionError(error, "submit_expense_with_accounts");
  revalidateFinance();
  return {
    message: "Paid cost submitted for Finance review.",
    status: "success",
  };
}

export async function reviewExpenseAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = expenseReviewSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  if (
    parsed.data.decision === "approve" &&
    !parsed.data.fundingSourceConfirmed
  ) {
    return actionError("Confirm the paid-from account before approval.");
  }
  if (parsed.data.decision === "reject" && parsed.data.reason.length < 3) {
    return actionError("Enter a rejection reason.");
  }

  const context = await requireFinanceReviewContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = parsed.data.transactionId
    ? await supabase.rpc("review_expense_transaction", {
        p_decision: parsed.data.decision,
        p_idempotency_key: parsed.data.idempotencyKey,
        p_organization_id: context.organizationId,
        p_reason: parsed.data.reason || null,
        p_transaction_id: parsed.data.transactionId,
      })
    : await supabase.rpc("review_expense_with_account", {
        p_decision: parsed.data.decision,
        p_idempotency_key: parsed.data.idempotencyKey,
        p_organization_id: context.organizationId,
        p_reason: parsed.data.reason || null,
        p_pay_from_account_id: parsed.data.payFromAccountId,
        p_submission_id: parsed.data.submissionId as string,
      });
  if (error) return expenseWorkflowError(error, "review_expense");
  revalidateFinance();
  return {
    message:
      parsed.data.decision === "approve"
        ? "Paid cost approved and recorded."
        : "Paid cost rejected.",
    status: "success",
  };
}

export async function cancelExpenseAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = z.object({ transactionId: uuid, reason: z.string().trim().min(3).max(500), idempotencyKey: z.string().min(8).max(160) }).safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  const context = await requireFinanceSubmissionContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("cancel_expense_transaction", {
    p_organization_id: context.organizationId, p_transaction_id: parsed.data.transactionId,
    p_reason: parsed.data.reason, p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return expenseWorkflowError(error, "cancel_expense_transaction");
  revalidateFinance();
  return { status: "success", message: "Expense cancelled. No balance changes were posted." };
}

export async function reverseExpenseAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = expenseReversalSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);

  const context = await requireFinanceReversalContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = parsed.data.transactionId
    ? await supabase.rpc("reverse_expense_transaction", {
        p_idempotency_key: parsed.data.idempotencyKey,
        p_organization_id: context.organizationId,
        p_reason: parsed.data.reason,
        p_reversal_date: parsed.data.reversalDate,
        p_transaction_id: parsed.data.transactionId,
      })
    : await supabase.rpc("reverse_expense", {
        p_idempotency_key: parsed.data.idempotencyKey,
        p_organization_id: context.organizationId,
        p_reason: parsed.data.reason,
        p_reversal_date: parsed.data.reversalDate,
        p_submission_id: parsed.data.submissionId as string,
      });
  if (error) return expenseWorkflowError(error, "reverse_expense", [reverseExpenseDateRule, ...expenseErrorRules]);
  revalidateFinance();
  return { message: "Paid cost reversed.", status: "success" };
}

export async function recordOwnerPaymentAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = ownerPaymentSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("record_owner_invoice_payment", {
    p_amount: parsed.data.amount,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_organization_id: context.organizationId,
    p_owner_invoice_id: parsed.data.ownerInvoiceId,
    p_received_date: parsed.data.receivedDate,
    p_reference: parsed.data.reference,
  });
  if (error) return databaseActionError(error, "record_owner_invoice_payment");
  revalidateFinance();
  return { message: "Owner invoice payment recorded.", status: "success" };
}

export async function recordWithdrawalAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = withdrawalSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return validationError(parsed.error);
  const notClear = readNotClearRequest(formData, parsed.data.withdrawalDate);
  if (notClear && "error" in notClear) return { message: notClear.error, status: "error" };
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  let paymentDate = parsed.data.withdrawalDate;
  // An old payment settles a month that has none. Look again now: someone else
  // may have recorded it while this form was open.
  const oldMonth = formData.get("oldPaymentMonth");
  if (typeof oldMonth === "string" && oldMonth) {
    const monthName = formatLeaseMonth(`${oldMonth}-01`, "long");
    if (paymentDate.slice(0, 7) !== oldMonth) return actionError(`Choose a Payment date in ${monthName}.`);
    const { data: unpaid, error: checkError } = await supabase.rpc("list_owner_months_without_payment", {
      p_organization_id: context.organizationId,
      p_owner_person_id: parsed.data.ownerPersonId,
      p_property_id: parsed.data.propertyId,
    });
    if (checkError) return databaseActionError(checkError, "list_owner_months_without_payment");
    if (!unpaid.some((row) => row.month_start.slice(0, 7) === oldMonth)) {
      return actionError(`A payment to this owner is already recorded for ${monthName}. This payment was not saved again.`);
    }
  }
  const record = () => supabase.rpc("record_owner_distribution", {
    p_amount: parsed.data.amount,
    p_currency: "USD",
    p_distribution_date: paymentDate,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_organization_id: context.organizationId,
    p_owner_person_id: parsed.data.ownerPersonId,
    p_property_id: parsed.data.propertyId,
    p_reference: parsed.data.reference,
  });
  let { data: distribution, error } = await record();
  // A month-only payout is dated on the 1st, usually before that month's rent
  // arrived. Use the first day of the month with enough owner money instead.
  if (error && notClear?.dayUnknown && isOwnerMoneyShortage(error)) {
    const { data: firstDay } = await supabase.rpc("get_first_owner_payout_date", {
      p_amount: Number(parsed.data.amount),
      p_currency: "USD",
      p_month: parsed.data.withdrawalDate,
      p_organization_id: context.organizationId,
      p_owner_person_id: parsed.data.ownerPersonId,
      p_property_id: parsed.data.propertyId,
    });
    if (!firstDay) {
      return actionError("There is not enough owner money in this month for this amount. Check the Amount and the month.");
    }
    paymentDate = firstDay;
    ({ data: distribution, error } = await record());
  }
  if (error && isOwnerCashOrderError(error)) {
    const closed = await closedMonthMessageFor(supabase, {
      date: paymentDate, organizationId: context.organizationId, propertyId: parsed.data.propertyId,
    });
    if (closed) return actionError(closed);
  }
  if (error) return databaseActionError(error, "record_owner_distribution", ownerDistributionRules);
  const withdrawalId = jsonUuid(distribution, "property_withdrawal_id");
  const moved = paymentDate !== parsed.data.withdrawalDate;
  const flag = notClear && moved
    ? { dayUnknown: false, note: ["Payment day not known", notClear.note].filter(Boolean).join(". ") }
    : notClear;
  const flagged = flag && withdrawalId
    ? await flagEntryNotClear(supabase, context.organizationId, "property_withdrawal", withdrawalId, flag)
    : false;
  revalidateFinance();
  const saved = moved
    ? `Payment to owner recorded on ${formatCalendarDate(paymentDate)}, the first day with enough owner money.`
    : "Payment to owner recorded.";
  return { message: withNotClearMessage(saved, flag, flagged), status: "success" };
}

function isOwnerMoneyShortage(error: Parameters<typeof normalizeFinanceError>[0]) {
  return ["insufficient_authoritative_held_cash", "owner_distribution_exceeds_owner_balance"]
    .includes(normalizeFinanceError(error).token ?? "");
}

// Messages for the Pay owner form. They win over the shared catalog.
const ownerDistributionRules: readonly FinanceErrorRule[] = [
  { codes: ["owner_cash_source_remediation_required"],
    message: "Older owner money records for this property must be fixed first. Ask a finance admin." },
  { codes: ["insufficient_authoritative_held_cash"],
    message: "There is not enough owner money on this Payment date for this amount. Check the Amount and the Payment date." },
  { codes: ["owner_distribution_exceeds_owner_balance"],
    message: "This is more than the owner's balance on this Payment date. The owner still owes IPS part of this money. Enter a smaller Amount." },
  { codes: ["backdated_owner_cash_consumer"],
    message: "A later payment to owner or a closed month already uses this money. Choose a later Payment date, or ask a finance admin." },
  { codes: ["owner_roster_missing"],
    message: "No owner is set for this property on this Payment date. Check the owner dates on the property." },
  { codes: ["owner_share_total_not_100"],
    message: "The owner shares for this property do not add up to 100% on this Payment date. Fix the owner shares on the property." },
  { codes: ["owner_person_inactive"],
    message: "One owner of this property is not active. Check the owners on the property." },
  { codes: ["explicit_owner_not_in_effective_roster"],
    message: "This person is not an owner of this property on this Payment date. Check the owner and the Payment date." },
];

const allocationSchema = z.object({
  lineId: uuid,
  amount: z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/,
    "Enter allocation amounts with at most two decimal places.")
    .refine(value => /[1-9]/.test(value), "Enter allocation amounts greater than zero."),
});

function parseAllocations(formData: FormData) {
  const allocations: { amount: FormDataEntryValue; lineId: string }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("allocation:")) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    allocations.push({ amount: value, lineId: key.slice("allocation:".length) });
  }
  return z.array(allocationSchema).safeParse(allocations);
}

// Zod's own default texts ("Invalid input: expected string…") are not written for staff.
const zodDefaultMessage = /^(Invalid input|Invalid option|Too small|Too big|Unrecognized key)/;

function validationError(error: z.ZodError): FinanceOperationsActionState {
  const message = error.issues[0]?.message;
  return actionError(
    message && !zodDefaultMessage.test(message) ? message : "Check the form and try again.",
  );
}

function receiptUnavailableState(paymentId?: string): FinanceOperationsActionState {
  return {
    message: "Payment recorded. Receipt unavailable.",
    ...(paymentId ? { paymentId } : {}),
    publicationStatus: "failed",
    status: "success",
  };
}

function expenseTransactionId(result: unknown) {
  return jsonUuid(result, "transaction_id");
}

function jsonUuid(result: unknown, key: string) {
  const id = result && typeof result === "object" && key in result
    ? (result as Record<string, unknown>)[key]
    : null;
  return typeof id === "string" && uuid.safeParse(id).success ? id : null;
}

/** Takes a message that is already plain English. Never pass database text here. */
function actionError(message: string): FinanceOperationsActionState {
  return { message, status: "error" };
}

/**
 * Every database error from a finance command ends here. The form's own rules win,
 * then the shared finance catalog, then a safe fallback. Raw database text is
 * only logged, never returned.
 */
function databaseActionError(
  error: DatabaseErrorLike,
  where: string,
  rules?: readonly FinanceErrorRule[],
  fallback?: string,
): FinanceOperationsActionState {
  const result = resolveFinanceError(error, { rules, fallback });
  if (!result.matched) logUnmappedFinanceError(where, error);
  return { message: result.message, status: "error", ...(result.retryable ? { retryable: true } : {}) };
}

/** Same as databaseActionError, for actions that return only an error text. */
function databaseErrorText(error: DatabaseErrorLike, where: string, rules: readonly FinanceErrorRule[], fallback: string) {
  const result = resolveFinanceError(error, { rules, fallback });
  if (!result.matched) logUnmappedFinanceError(where, error);
  return result.message;
}

function revalidateFinance() {
  revalidatePath("/properties/[propertyId]/finance", "page");
  revalidatePath("/units/[unitId]/finance", "page");
  for (const path of [
    "/finance",
    "/rent-income",
    "/bills-expenses",
    "/balances",
    "/reports/monthly-owner-activity",
    "/reports/unit-profit-loss",
    "/reports/transactions",
    "/reports/management-fees",
    "/reports/rent-collections",
    "/reports/rent-roll",
    "/properties",
  ]) {
    revalidatePath(path);
  }
}

function revalidateTenantPayment() {
  revalidateFinance();
  revalidatePath("/leases");
  revalidatePath("/timeline");
}

// Messages for the expense forms (add, edit, approve, cancel, reverse). They win over the shared catalog.
const expenseErrorRules: readonly FinanceErrorRule[] = [
  { pattern: /Upload a new receipt for the replacement/,
    message: "Add the receipt again for this change. The old receipt stays in the history." },
  { pattern: /Only the submitter or Super Admin/,
    message: "Only the person who added this expense can change or cancel it. Ask a finance admin for help." },
  { pattern: /status changed|Conflicting expense|Only a pending expense/,
    message: "This expense has changed. Refresh the page before trying again." },
  { pattern: /The submitter cannot review the same expense transaction/,
    message: "You added this expense, so another person must approve or reject it. Ask a finance admin." },
  { pattern: /settled|payment allocation|deposit application|active receipt/i,
    message: "This charge already has a payment or receipt, so it cannot be changed here. Ask a finance admin." },
  // "financial_writes_frozen" is a session error with its own message, so it is not matched here.
  { pattern: /published statement|(?<!writes_)frozen/i,
    message: "This expense is in a finished owner statement, so it cannot be changed. Ask a finance admin." },
  { pattern: /legacy|attribution|original invoice|original property|original unit/i,
    message: "You cannot change the property, unit or who pays on this expense. Keep them as they were, or ask a finance admin." },
];

const reverseExpenseDateRule: FinanceErrorRule = {
  pattern: /Reversal date cannot be before the original payment date/i,
  message: "The Reversal date cannot be before the expense date. Choose the expense date or a later day.",
};

function expenseWorkflowError(
  error: DatabaseErrorLike,
  where: string,
  rules: readonly FinanceErrorRule[] = expenseErrorRules,
): FinanceOperationsActionState {
  // Editing a posted expense (PR 345): point at the "Cancel old version on" field so the form opens it.
  const text = typeof error === "string" ? error : error?.message ?? "";
  if (!rules.includes(reverseExpenseDateRule) && /Reversal date cannot be before the original payment date/i.test(text)) {
    return {
      fieldErrors: { reversalDate: ["Pick the old expense date or a later day."] },
      message: "To fix the date, change only the expense Date. Keep \"Cancel old version on\" as the old date.",
      status: "error",
    };
  }
  return databaseActionError(error, where, rules);
}

function asActionResult(
  value: Json | null,
): Record<string, Json | undefined> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json | undefined>)
    : null;
}
