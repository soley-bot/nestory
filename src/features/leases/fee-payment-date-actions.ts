"use server";
import { withFinancialIntentReadContext } from "@/lib/finance/financial-write-context.server";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireHistoricalRentRecoveryContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { postgresUuid } from "@/lib/validation/postgres-uuid";

const uuid = postgresUuid("Choose a valid settlement.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid payment date.").refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Choose a valid payment date.");
const inputSchema = z.object({ allocationId: uuid, paymentDate: date });
const candidateSchema = z.object({ allocationId: uuid, invoiceNumber: z.string(), amount: z.number().finite().positive(), paymentDate: date, feeDate: date });
const previewSchema = z.object({
  allocationId: uuid, oldDate: date, newDate: date, amount: z.number().finite().positive(),
  canApply: z.boolean(), blockers: z.array(z.string()), previewHash: z.string().regex(/^[a-f0-9]{64}$/i),
  cashChangeOnEarlierDate: z.number().finite(), currentBalanceChange: z.number().finite(),
}).refine((value) => !value.canApply || value.blockers.length === 0);
const applySchema = inputSchema.extend({
  reason: z.string().trim().min(8, "Explain why the payment date needs correcting.").max(500),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/i, "Preview the correction again."),
  idempotencyKey: postgresUuid("Refresh this correction and try again."),
});

export type FeePaymentDateCandidate = z.infer<typeof candidateSchema>;
export type FeePaymentDatePreview = z.infer<typeof previewSchema>;
export type FeePaymentDateActionState = {
  status?: "error" | "preview" | "success";
  message?: string;
  preview?: FeePaymentDatePreview;
};

// Plain messages for "Correct fee payment date". Checked before the shared catalog.
const FEE_DATE_RULES: readonly FinanceErrorRule[] = [
  { pattern: /privileged_email_step_up_required|privileged email verification required/i, message: "Check your email to confirm it is you, then try again." },
  { pattern: /closed|financial_month_locked|locked.*period|period.*locked/i, message: "A month affected by this change is closed. Ask a finance admin to reopen it." },
  { pattern: /stale|sources_changed|preview.*changed|preview.*mismatch/i, message: "Something changed after the preview. Preview the correction again." },
  { pattern: /payout|underfund_owner_cash|insufficient|negative/i, message: "This date would leave the owner without enough money on a day. Check later Pay owner entries, or choose another date." },
  { pattern: /in_future|future_date/i, message: "Choose today or an earlier date." },
  { pattern: /owner_mismatch/i, message: "This person was not an owner of the property on the new date. Check the date." },
  { pattern: /date_unchanged/i, message: "Choose a different payment date." },
  { pattern: /idempotency_conflict/i, message: "This form was already sent with other details. Reload the lease and preview again." },
  { pattern: /inputs_invalid/i, message: "Check the payment date and reason, then preview the correction again." },
  { pattern: /source|conflict|reversed|already.*correct|eligible|not_correctable|not_found/i, message: "This fee payment can no longer be changed. Reload the lease and choose another one." },
  { pattern: /permission|forbidden|authorized/i, message: "You do not have permission to change fee payment dates. Ask a finance admin." },
];
const FEE_DATE_FALLBACK = "The fee payment date was not changed. Refresh the preview and try again.";

function errorMessage(error: { code?: string | null; details?: string | null; hint?: string | null; message: string }, where: string) {
  return financeErrorMessage(error, { fallback: FEE_DATE_FALLBACK, rules: FEE_DATE_RULES, where });
}

export async function listFeePaymentDateCandidatesAction(leaseId: string, financialIntent?: FormData): Promise<{ candidates?: FeePaymentDateCandidate[]; message?: string }> {
  if (!uuid.safeParse(leaseId).success) return { message: "Choose a valid lease." };
  const context = await requireHistoricalRentRecoveryContext();
  return withFinancialIntentReadContext(context.organizationId, financialIntent, async () => {
    const supabase = await createSupabaseServerClient(financialIntent);
    const { data, error } = await supabase.rpc("list_fee_payment_date_candidates", { p_organization_id: context.organizationId, p_lease_id: leaseId });
    if (error) return { message: errorMessage(error, "listFeePaymentDateCandidates") };
    const parsed = z.array(candidateSchema).safeParse(data);
    return parsed.success ? { candidates: parsed.data } : { message: "Nestory could not verify the fee settlements. Reload the lease and try again." };
  });
}

export async function previewFeePaymentDateCorrectionAction(input: { allocationId: string; paymentDate: string }, financialIntent?: FormData): Promise<FeePaymentDateActionState> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };
  const context = await requireHistoricalRentRecoveryContext();
  return withFinancialIntentReadContext<FeePaymentDateActionState>(context.organizationId, financialIntent, async () => {
    const supabase = await createSupabaseServerClient(financialIntent);
    const { data, error } = await supabase.rpc("preview_fee_payment_date_correction", { p_organization_id: context.organizationId, p_allocation_id: parsed.data.allocationId, p_payment_date: parsed.data.paymentDate });
    if (error) return { status: "error", message: errorMessage(error, "previewFeePaymentDateCorrection") };
    const preview = previewSchema.safeParse(data);
    if (!preview.success || preview.data.allocationId !== parsed.data.allocationId || preview.data.newDate !== parsed.data.paymentDate) return { status: "error", message: "Nestory could not verify the correction preview." };
    return { status: "preview", preview: preview.data };
  }, parsed.data.paymentDate);
}

export async function correctFeePaymentDateAction(input: { allocationId: string; paymentDate: string; reason: string; previewHash: string; idempotencyKey: string }, financialIntent?: FormData): Promise<FeePaymentDateActionState> {
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };
  const context = await requireHistoricalRentRecoveryContext();
  const writeClient = await createSupabaseServerClient(financialIntent);
  const { data, error } = await writeClient.rpc("correct_fee_payment_date", {
    p_organization_id: context.organizationId, p_allocation_id: parsed.data.allocationId,
    p_payment_date: parsed.data.paymentDate, p_reason: parsed.data.reason,
    p_preview_hash: parsed.data.previewHash, p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return { status: "error", message: errorMessage(error, "correctFeePaymentDate") };
  if (!z.object({ correctionId: uuid }).safeParse(data).success) return { status: "error", message: "We could not confirm the change. Reload the lease and check it before you try again." };
  for (const path of ["/finance", "/finance/accounts", "/balances", "/owner-accounts", "/ledger", "/leases", "/owner-balances", "/rent-income", "/reports", "/properties"]) revalidatePath(path);
  revalidatePath("/leases/[leaseId]", "page");
  revalidatePath("/properties/[propertyId]", "layout");
  return { status: "success", message: "Fee payment date changed. The old entry stays in the history." };
}
