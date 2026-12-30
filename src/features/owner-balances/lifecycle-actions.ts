"use server";
import { OLD_OWNER_PAYMENT_RULES, readOldPaymentMonth } from "@/features/owner-balances/old-owner-payment";
import { closedMonthMessageFor, isOwnerCashOrderError } from "@/lib/finance/closed-month-check";
import { financialFormValues } from "@/lib/finance/financial-write-context";
import { financeErrorMessage, matchFinanceErrorRule, normalizeFinanceError, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  REPORT_COMMAND_ERROR_RULES,
  ReportCommandMessageError,
  ReportCommandValidationError,
} from "@/features/reports/report-command-result";
import { canonicalizeOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";
import { OWNER_BALANCE_COMPONENTS } from "@/features/owner-balances/owner-balance.types";
import {
  requireFinanceCorrectionContext,
  requireFinanceOperationContext,
  requireOwnerCloseContext,
  requireSuperAdminContext,
} from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";

const uuid = z.string().regex(
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  "Choose a valid record.",
);
const date = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, "Choose a valid date.");
const firstOfMonth = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])-01$/, "Choose the first day of a month.");
const idempotencyKey = z.string().trim().min(8).max(160);
const reason = z.string().trim().min(3).max(500);
const currency = z.literal("USD");
const evidenceHash = z.string().regex(/^[0-9a-f]{64}$/, "Use a lowercase SHA-256 evidence fingerprint.");
const sourceTypes = [
  "tenant_rent_receipt",
  "owner_direct_rent_receipt",
  "management_fee_occurrence",
  "owner_paid_cost",
  "owner_invoice_payment",
  "owner_contribution",
  "owner_reimbursement",
  "owner_distribution",
  "security_deposit_receipt",
  "security_deposit_refund",
  "security_deposit_retained",
  "owner_component_transfer",
  "reversal",
] as const;

const allocateSchema = z.object({
  idempotencyKey,
  sourceLineId: uuid,
  sourceType: z.enum(sourceTypes),
});
const periodSchema = z.object({
  currency,
  idempotencyKey,
  monthStart: firstOfMonth,
  ownerPersonId: uuid,
  propertyId: uuid,
});
const cashEventSchema = z.object({
  amount: z.string(),
  currency,
  eventDate: date,
  eventType: z.enum(["owner_contribution", "owner_reimbursement"]),
  idempotencyKey,
  ownerPersonId: uuid,
  propertyId: uuid,
  reason,
});
const distributionSchema = z.object({
  amount: z.string(),
  currency,
  distributionDate: date,
  idempotencyKey,
  ownerPersonId: uuid,
  propertyId: uuid,
  reference: z.string().trim().min(1).max(240),
});
const ownerPaymentReversalSchema = z.object({
  idempotencyKey,
  ownerPaymentId: uuid,
  reason,
  reversalDate: date,
});
const withdrawalReversalSchema = z.object({
  idempotencyKey,
  reason,
  reversalDate: date,
  withdrawalId: uuid,
});
const transferSchema = z.object({
  amount: z.string(),
  component: z.enum(OWNER_BALANCE_COMPONENTS),
  currency,
  effectiveDate: date,
  evidenceReference: z.string().trim().min(3).max(240),
  evidenceSha256: evidenceHash,
  fromOwnerPersonId: uuid,
  idempotencyKey,
  propertyId: uuid,
  reason,
  toOwnerPersonId: uuid,
}).refine((value) => value.fromOwnerPersonId !== value.toOwnerPersonId, {
  message: "Choose a different destination owner.",
  path: ["toOwnerPersonId"],
});

// Plain messages for the owner money screens. Each one: what is wrong, then one next step.
const NO_ACCESS_TO_OWNER_MONEY =
  "You cannot see the money for this property, so this was not saved. Ask a finance admin.";

const SHARED_OWNER_RULES: readonly FinanceErrorRule[] = [
  { codes: ["idempotency_key_reused", "allocation_idempotency_key_invalid"],
    message: "This form was already sent. Refresh the page to check if it was saved." },
  { pattern: /already_reversed/,
    message: "This entry has already been reversed. Refresh the page to see the new entry." },
  { pattern: /dependent_owner_cash/,
    message: "This money was already used by a later Pay owner or expense. Reverse that one first, then try again." },
  { pattern: /explicit_owner_not_in_effective_roster|owner_roster|owner_share|owner_person_inactive|ambiguous_event_ownership/,
    message: "This person was not an owner of the property on this date. Check the owners of the property and the date." },
  { codes: ["owner_allocation_queue_forbidden", "owner_event_allocation_forbidden", "owner_event_queue_forbidden"],
    message: NO_ACCESS_TO_OWNER_MONEY },
  { pattern: /month_locked|period_closed/,
    message: "This month is closed. Choose a date in an open month, or ask a finance admin to reopen it." },
];

const OWNER_MONEY_RULES: readonly FinanceErrorRule[] = [
  { codes: ["insufficient_authoritative_held_cash"],
    message: "The owner does not have enough money held for this. Check the owner's payments and money received for this month." },
];

// "Assign to owner balance" / "Recheck and assign source" buttons.
const ALLOCATE_RULES: readonly FinanceErrorRule[] = [
  // Raised when the user cannot read finance for this organization (owner money list check).
  { codes: ["owner_allocation_queue_forbidden", "owner_event_allocation_forbidden"],
    message: NO_ACCESS_TO_OWNER_MONEY },
  { codes: ["source_not_found", "source_unsupported", "source_line_id_required"],
    message: "This entry was changed or removed. Refresh the page and try again." },
  { codes: ["source_fingerprint_drift"],
    message: "This entry was changed after the page opened. Refresh the page and try again." },
  ...OWNER_MONEY_RULES,
];

// "Prepare draft" for an owner statement.
const deductionShortfall = { codes: ["insufficient_authoritative_held_cash"],
  message: "The owner had too little money on a deduction date. Check the existing receipts and deductions under Review payment timing." };
const PREPARE_DRAFT_RULES: readonly FinanceErrorRule[] = [
  { codes: ["owner_allocation_queue_forbidden"],
    message: "You cannot see this owner's money, so the draft was not prepared. Ask a finance admin." },
  { codes: ["owner_balance_generation_forbidden"],
    message: "You do not have permission to prepare this draft. Ask a finance admin." },
];
const PREPARE_DRAFT_FALLBACK =
  "The draft was not prepared. Refresh the page and click Prepare draft again, or ask a finance admin.";

// "Money from owner" form.
const OWNER_CASH_RULES: readonly FinanceErrorRule[] = [
  { codes: ["insufficient_authoritative_held_cash"],
    message: "There is not enough owner money held on this date. Check the amount and the date." },
];

// "Pay owner" form.
const OWNER_DISTRIBUTION_RULES: readonly FinanceErrorRule[] = [
  ...OLD_OWNER_PAYMENT_RULES,
  { pattern: /insufficient|underfund|held_cash/,
    message: "There is not enough owner money to pay this amount on this date. Check the amount and the date." },
];

// Reverse a payment or a Pay owner entry.
const REVERSAL_RULES: readonly FinanceErrorRule[] = [
  { pattern: /insufficient|underfund|held_cash/,
    message: "Reversing this would make the owner's money go below zero. Reverse the later Pay owner entry first." },
];

export async function allocateOwnerEventAction(formData: FormData): Promise<void> {
  const input = parse(allocateSchema, formData);
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("allocate_owner_event", {
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_source_line_id: input.sourceLineId,
    p_source_type: input.sourceType,
  });
  finish(result.error, "allocateOwnerEvent", ALLOCATE_RULES);
}

export async function generateOwnerBalancePeriodAction(formData: FormData): Promise<void> {
  const input = parse(periodSchema, formData);
  const context = await requireOwnerCloseContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("generate_owner_balance_period", {
    p_currency: input.currency,
    p_idempotency_key: input.idempotencyKey,
    p_month_start: input.monthStart,
    p_organization_id: context.organizationId,
    p_owner_person_id: input.ownerPersonId,
    p_property_id: input.propertyId,
  });
  finish(result.error, "generateOwnerBalancePeriod", OWNER_MONEY_RULES);
}

export async function prepareOwnerStatementDraftAction(formData: FormData): Promise<void> {
  const input = parse(periodSchema, formData);
  const context = await requireOwnerCloseContext();
  const supabase = await createSupabaseServerClient(formData);
  const { data, error } = await supabase.rpc("prepare_pilot_owner_statement_draft", {
    p_organization_id: context.organizationId,
    p_property_id: input.propertyId,
    p_owner_person_id: input.ownerPersonId,
    p_month_start: input.monthStart,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error && matchFinanceErrorRule(deductionShortfall, normalizeFinanceError(error))) {
    throw new ReportCommandMessageError(deductionShortfall.message, "reviewDeductions");
  }
  finish(error, "prepareOwnerStatementDraft", PREPARE_DRAFT_RULES, PREPARE_DRAFT_FALLBACK);
  if (!data || typeof data !== "object" || Array.isArray(data) || data.status !== "ready") {
    throw new Error("owner_statement_draft_source_unresolved");
  }
}

export async function recordOwnerCashEventAction(formData: FormData): Promise<void> {
  const input = parse(cashEventSchema, formData);
  const amount = positiveExactAmount(input.amount);
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("record_owner_cash_event", {
    p_amount: amount,
    p_currency: input.currency,
    p_event_date: input.eventDate,
    p_event_type: input.eventType,
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_owner_person_id: input.ownerPersonId,
    p_property_id: input.propertyId,
    p_reason: input.reason,
  });
  finish(result.error, "recordOwnerCashEvent", OWNER_CASH_RULES);
}

export async function recordOwnerDistributionAction(formData: FormData): Promise<void> {
  const input = parse(distributionSchema, formData);
  const amount = positiveExactAmount(input.amount);
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  const payment = {
    p_amount: amount,
    p_currency: input.currency,
    p_distribution_date: input.distributionDate,
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_owner_person_id: input.ownerPersonId,
    p_property_id: input.propertyId,
    p_reference: input.reference,
  };
  const oldMonth = readOldPaymentMonth(formData);
  const result = oldMonth
    ? await supabase.rpc("record_old_owner_payment", { ...payment, p_old_month: `${oldMonth}-01` })
    : await supabase.rpc("record_owner_distribution", payment);
  if (result.error && isOwnerCashOrderError(result.error)) {
    const closed = await closedMonthMessageFor(supabase, {
      date: input.distributionDate, organizationId: context.organizationId, propertyId: input.propertyId,
    });
    if (closed) throw new ReportCommandMessageError(closed);
  }
  finish(result.error, "recordOwnerDistribution", OWNER_DISTRIBUTION_RULES);
}

export async function reverseOwnerInvoicePaymentAction(formData: FormData): Promise<void> {
  const input = parse(ownerPaymentReversalSchema, formData);
  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("reverse_owner_invoice_payment", {
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_owner_payment_id: input.ownerPaymentId,
    p_reason: input.reason,
    p_reversal_date: input.reversalDate,
  });
  finish(result.error, "reverseOwnerInvoicePayment", REVERSAL_RULES);
}

export async function reversePropertyWithdrawalAction(formData: FormData): Promise<void> {
  const input = parse(withdrawalReversalSchema, formData);
  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("reverse_property_withdrawal", {
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_reason: input.reason,
    p_reversal_date: input.reversalDate,
    p_withdrawal_id: input.withdrawalId,
  });
  finish(result.error, "reversePropertyWithdrawal", REVERSAL_RULES);
}

export async function transferOwnerBalanceComponentAction(formData: FormData): Promise<void> {
  const input = parse(transferSchema, formData);
  const amount = positiveExactAmount(input.amount);
  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const result = await supabase.rpc("transfer_owner_balance_component", {
    p_amount: amount,
    p_component: input.component,
    p_currency: input.currency,
    p_effective_date: input.effectiveDate,
    p_evidence_reference: input.evidenceReference,
    p_evidence_sha256: input.evidenceSha256,
    p_from_owner_person_id: input.fromOwnerPersonId,
    p_idempotency_key: input.idempotencyKey,
    p_organization_id: context.organizationId,
    p_property_id: input.propertyId,
    p_reason: input.reason,
    p_to_owner_person_id: input.toOwnerPersonId,
  });
  finish(result.error, "transferOwnerBalanceComponent", OWNER_MONEY_RULES);
}

function parse<Schema extends z.ZodType>(schema: Schema, formData: FormData): z.output<Schema> {
  const result = schema.safeParse(financialFormValues(formData));
  if (!result.success) throw new ReportCommandValidationError(result.error.issues);
  return result.data;
}

function positiveExactAmount(value: string) {
  const amount = canonicalizeOwnerOpeningAmount(value);
  if (amount === "0.00") throw new Error("Enter an amount greater than zero.");
  return amount;
}

function finish(
  error: DatabaseErrorLike,
  where: string,
  rules: readonly FinanceErrorRule[],
  fallback?: string,
) {
  if (error) {
    // Pass the whole database error so codes and details can be matched.
    // Staff only ever see the plain message.
    throw new ReportCommandMessageError(financeErrorMessage(error, {
      fallback,
      rules: [...rules, ...REPORT_COMMAND_ERROR_RULES, ...SHARED_OWNER_RULES],
      where,
    }));
  }
  revalidatePath("/balances");
}
