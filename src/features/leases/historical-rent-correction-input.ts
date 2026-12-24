import { z } from "zod";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { postgresUuid } from "@/lib/validation/postgres-uuid";

const moneyPattern = /^\d+(?:\.\d{1,2})?$/;
const previewHashPattern = /^[0-9a-f]{64}$/;

const historicalRentCorrectionSchema = z.object({
  correctedManagementFeeAmount: z.string().trim()
    .regex(moneyPattern, "Enter a management fee with no more than two decimal places.")
    .transform(Number)
    .refine((value) => Number.isFinite(value) && value >= 0 && value < 1000000000000,
      "Enter a management fee from 0 to 999999999999.99.")
    .optional(),
  correctedDueDay: z
    .string()
    .trim()
    .regex(/^\d+$/, "Enter a due day from 1 to 31.")
    .transform(Number)
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= 31,
      "Enter a due day from 1 to 31.",
    ),
  correctedRentAmount: z
    .string()
    .trim()
    .min(1, "Enter a rent amount greater than zero.")
    .refine((value) => moneyPattern.test(value), {
      message: "Use no more than two decimal places.",
    })
    .transform(Number)
    .refine(
      (value) => Number.isFinite(value) && value > 0,
      "Enter a rent amount greater than zero.",
    ),
  idempotencyKey: z.string().trim().min(8).max(160),
  invoiceId: postgresUuid("Choose a historical rent period."),
  previewHash: z
    .string()
    .trim()
    .regex(
      previewHashPattern,
      "Preview this correction again before applying it.",
    ),
  reason: z
    .string()
    .trim()
    .min(8, "Explain the correction in at least 8 characters.")
    .max(500, "Keep the reason under 500 characters."),
});

const historicalRentCorrectionPreviewSchema =
  historicalRentCorrectionSchema.omit({ previewHash: true });
// The fee editor checks the amount while staff type. Saving still requires a reason.
const feePreviewSchema = historicalRentCorrectionPreviewSchema.omit({ reason: true });

export type HistoricalRentCorrectionInput = z.infer<
  typeof historicalRentCorrectionSchema
>;

export function parseHistoricalRentCorrectionInput(input: {
  correctedManagementFeeAmount?: string;
  correctedDueDay: string;
  correctedRentAmount: string;
  idempotencyKey: string;
  invoiceId: string;
  previewHash: string;
  reason: string;
}) {
  return historicalRentCorrectionSchema.safeParse(input);
}

export function parseHistoricalRentCorrectionPreviewInput(input: {
  correctedManagementFeeAmount?: string;
  correctedDueDay: string;
  correctedRentAmount: string;
  idempotencyKey: string;
  invoiceId: string;
  reason: string;
}) {
  return input.correctedManagementFeeAmount === undefined
    ? historicalRentCorrectionPreviewSchema.safeParse(input)
    : feePreviewSchema.safeParse(input);
}

// Plain messages for "Correct historical rent" (Preview and Apply). Checked before the shared catalog.
// Patterns look at message + details + hint.
const HISTORICAL_RENT_RULES: readonly FinanceErrorRule[] = [
  { pattern: /management_fee_held_insufficient_cash/,
    message: "There is not enough owner money left on the deduction date. Check the owner’s payments and expenses." },
  { pattern: /management_fee_held_review|owner_cash_consumption_incomplete|legacy_owner_cash_settlement_owner_ambiguous/,
    message: "The deduction could not be matched to the owner’s funds. Ask a finance admin to check the fee payment." },
  { pattern: /management_fee_held_locked/,
    message: "The month is locked. Ask a finance admin to review the closed month or owner statement." },
  { pattern: /management_fee_correction_inputs_invalid/,
    message: "Enter a management fee with up to 2 decimals. Keep the rent and due day the same." },
  { pattern: /management_fee_correction_authority_required/,
    message: "Preview the management fee change again before you save it." },
  { pattern: /management_fee_already_corrected/,
    message: "The management fee for this month was already corrected." },
  { pattern: /management_fee_no_change/,
    message: "Enter a management fee that is different from the current fee." },
  // Pilot, Dec 2026: rent correction would take the owner's held money below zero.
  { codes: ["insufficient_authoritative_held_cash"], pattern: /insufficient_authoritative_held_cash/,
    message: "This change would make the owner's money for this month go below zero. Check Pay owner and expenses for this month, then preview again." },
  { pattern: /historical_rent_dependent_owner_cash|dependent_owner_cash:/,
    message: "This rent was already used for an owner charge or Pay owner. Reverse that entry first, then preview again." },
  { pattern: /historical_rent_owner_roster_changed/,
    message: "The owners of this property changed after the rent was paid. Ask a finance admin to correct this month." },
  { pattern: /historical_rent_tenant_credit_unsupported/,
    message: "The new rent is lower than the money already received. Correct the payment amount first, then change the rent." },
  { pattern: /historical_rent_payment_account_unavailable/,
    message: "The account that received this payment is closed or cannot be checked. Ask a finance admin." },
  { pattern: /privileged_email_step_up_required/,
    message: "Check your email to confirm it is you, then preview again." },
  { pattern: /historical_rent_preview_stale/,
    message: "Something changed after the preview. Preview again." },
  { pattern: /financial_month_locked/,
    message: "This month is closed. Ask a finance admin to reopen it, then preview again." },
  { pattern: /historical_rent_owner_close_reopen_required|historical_rent_correction_blocked.*owner_close|owner_close.*historical_rent_correction_blocked/,
    message: "The owner statement for this month is closed. Ask a finance admin to reopen it, then preview again." },
  { pattern: /owner_invoice_settlement_active/,
    message: "The management fee for this month is already paid by the owner. Reverse that payment first." },
  { pattern: /historical_rent_owner_custody_changed/,
    message: "The owner who collects this rent changed. Ask a finance admin to correct this month." },
  { pattern: /historical_rent_settlement_owner_effect_missing/,
    message: "A rent payment on this bill is not shared to the owner yet, so the rent cannot be changed. Ask a finance admin." },
  { pattern: /historical_rent_lineage_unsupported/,
    message: "This bill was already changed in a way that cannot be changed again here. Ask a finance admin." },
  { pattern: /historical_rent_already_corrected/,
    message: "This rent month was already corrected." },
  { pattern: /historical_rent_invoice_not_eligible/,
    message: "This rent bill cannot be corrected here. Choose a rent bill made from the lease rent settings." },
  { pattern: /historical_rent_correction_forbidden|row-level security/,
    message: "You can only change the current rent bill for your properties. Ask a finance admin to correct an earlier month." },
];
const HISTORICAL_RENT_FALLBACK = "The rent was not changed. Preview again and check the list of problems.";

export function historicalRentCorrectionErrorMessage(error: {
  code?: string | null;
  details?: string | null;
  hint?: string | null;
  message: string;
}, where = "correctHistoricalRent") {
  return financeErrorMessage(error, { fallback: HISTORICAL_RENT_FALLBACK, rules: HISTORICAL_RENT_RULES, where });
}
