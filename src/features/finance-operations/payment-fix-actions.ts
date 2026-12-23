"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireFinanceCorrectionContext, requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { copyFinancialGeneration, financialFormValues } from "@/lib/finance/financial-write-context";
import { retryTenantReceiptPdfAction } from "./actions";
import type { FinanceOperationsActionState } from "./finance-operations.types";
import { paymentFixChanges, paymentFixSchema, isoDate } from "./payment-fix";
import { transactionCommandError, transactionCommandRules } from "./transaction-delete";
import { reverseSettlement } from "./rent-receipt-reversal";
import { z } from "zod";

export type PaymentFixActionState = FinanceOperationsActionState;

const uncertain = "We could not confirm the save. Refresh the invoice and check payment history before trying again.";
const paymentErrorRules: readonly FinanceErrorRule[] = [
  { codes: ["payment_correction_exceeds_paid_lines"],
    message: "This is more than the original charges can take. Check the amount and the bill breakdown." },
  { pattern: /payment_correction_unsupported/,
    message: "The new amount would move money between charges. Check the bill before changing it." },
  { pattern: /overpay|exceeds.*(balance|outstanding|remaining|amount)|allocation.*exceed/i,
    message: "The amount is higher than the unpaid balance. Check the bill and enter the amount received." },
  { pattern: /tenant_rent_date_intervening_deduction/,
    message: "Money was already taken out or paid to the owner before the new date. Choose an earlier date, or undo that payment first." },
  { pattern: /tenant_rent_date_before_payment_required/,
    message: "This receipt funds an earlier payment. Choose a received date on or before that payment." },
  { pattern: /tenant_rent_date_funding_mismatch/,
    message: "The amounts on this payment do not match, so nothing was changed. Undo the payment and record it again with the right date." },
  { pattern: /tenant_rent_date_unsupported/,
    message: "This payment also covers other charges, so its date cannot be changed here. Undo it and record it again with the right date." },
  { pattern: /tenant_rent_date_fee_changed/,
    message: "This would change a management fee already taken from the owner. Correct the fee date first." },
  { pattern: /tenant_rent_date_owner_period_closed/,
    message: "The owner statement for this month is closed. Reopen the month, then change this payment." },
  { pattern: /dependent_owner_cash|tenant_rent_date_dependent_cash|insufficient_authoritative_held_cash/,
    message: "This money was already used for another payment. Undo that payment first, then try again." },
  { pattern: /tenant_rent_date_owner_roster_changed|tenant_rent_date_owner_assignment_required/,
    message: "The owner could not be matched on both dates. Check the owner record before trying again." },
  { pattern: /tenant_rent_date_account_review/,
    message: "The account that received this money is closed. Open the account again, then try again." },
  { pattern: /tenant_rent_date_source_changed|tenant_rent_date_idempotency_conflict/,
    message: "This payment changed. Refresh the invoice and check its payment history." },
  { pattern: /tenant_rent_date_inputs_invalid/,
    message: "Choose a different received date, today or earlier." },
  ...transactionCommandRules,
];

function refreshPaymentViews() {
  for (const path of ["/leases", "/timeline", "/finance", "/rent-income", "/balances", "/reports", "/ledger"]) {
    revalidatePath(path, "layout");
  }
  revalidatePath("/properties/[propertyId]/finance", "page");
  revalidatePath("/units/[unitId]/finance", "page");
}

// The money has already committed. A document or refresh failure must never
// prompt staff to record another receipt.
async function afterSave(paymentId: string, formData: FormData, throughIps: boolean, dateOnly: boolean): Promise<PaymentFixActionState> {
  const saved = dateOnly ? "Received date saved." : "Payment saved.";
  try {
    refreshPaymentViews();
    if (!throughIps) return { status: "success", paymentId, message: "Rent received by the owner was corrected. The original stays in history." };
    const pdf = copyFinancialGeneration(formData, new FormData());
    pdf.set("paymentId", paymentId);
    const result = await retryTenantReceiptPdfAction({}, pdf);
    if (result.status === "success") {
      return { ...result, paymentId, message: dateOnly
        ? "Received date changed. The amount and account stayed the same."
        : "Payment corrected. The original stays in history." };
    }
    if (result.receiptRequiresReview) {
      return { status: "success", paymentId, publicationStatus: "failed", receiptRequiresReview: true,
        message: `${saved} Refresh the page and check the payment history.` };
    }
  } catch (error) {
    unstable_rethrow(error);
    if (!throughIps) return { status: "success", paymentId, message: "Rent received by the owner was saved. Refresh the invoice to see it." };
  }
  return { status: "success", paymentId, publicationStatus: "failed",
    message: `${saved} Use Create receipt again to get the updated PDF.` };
}

export async function fixTenantPaymentAction(
  _state: PaymentFixActionState,
  formData: FormData,
): Promise<PaymentFixActionState> {
  // A tab left open on the previous release may be trying to finish an old
  // partial correction. Never let it create an unpaired replacement.
  if (formData.get("oldCancelled") === "1") {
    return { status: "error", message: "This edit started on an older version. Refresh and check the payment history first." };
  }
  const parsed = paymentFixSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const input = parsed.data;
  const changes = paymentFixChanges(input);
  if (!changes.length) return { status: "error", message: "Nothing changed. Change the date, amount or reference, then save." };

  const context = await requireFinanceCorrectionContext();
  await requireFinanceOperationContext();
  const throughIps = input.route === "through_ips";
  const dateOnly = context.organizationId === PILOT_ORGANIZATION_ID && throughIps &&
    changes.length === 1 && input.originalDate !== input.settlementDate;
  if (input.intent === "dateOnly" && !dateOnly) {
    return { status: "error", message: "Choose only a new received date for an active rent payment." };
  }

  const supabase = await createSupabaseServerClient(formData);
  const common = {
    p_organization_id: context.organizationId,
    p_invoice_id: input.invoiceId,
    p_payment_id: input.settlementId,
    p_original_date: input.originalDate,
    p_corrected_date: input.settlementDate,
    p_idempotency_key: input.idempotencyKey,
  };
  try {
    // Both commands own the full transaction. No client-side cancel or fallback.
    const { data, error } = dateOnly
      ? await supabase.rpc("change_tenant_rent_receipt_date", common)
      : await supabase.rpc("correct_rent_payment", {
          ...common,
          p_route: input.route,
          p_original_amount: Number(input.originalAmount),
          p_original_reference: input.originalReference,
          p_amount: Number(input.amount),
          p_reference: input.reference,
        });
    if (error) return { status: "error", message: financeErrorMessage(error, {
      rules: paymentErrorRules, where: dateOnly ? "change_tenant_rent_receipt_date" : "correct_rent_payment",
      fallback: uncertain,
    }) };
    if (!z.string().uuid().safeParse(data).success || data === input.settlementId) {
      return { status: "error", message: uncertain };
    }
    return afterSave(data, formData, throughIps, dateOnly);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", message: uncertain };
  }
}

const removeSchema = z.object({
  route: z.enum(["through_ips", "direct_to_owner"]),
  settlementId: z.string().uuid("Choose a payment."),
  reversalDate: isoDate,
  reason: z.string().trim().min(8, "Choose why to remove it.").max(500),
  idempotencyKey: z.string().min(8).max(120),
});

/** "Remove payment": cancel one payment on its own date with a picked reason. */
export async function removeTenantPaymentAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = removeSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const input = parsed.data;
  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const { data, error } = await reverseSettlement(supabase, { organizationId: context.organizationId, ...input });
    if (error) return { status: "error", message: transactionCommandError(error, "reverse_rent_payment") };
    if (!z.string().uuid().safeParse(data).success || data === input.settlementId) return { status: "error", message: uncertain };
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", message: uncertain };
  }
  try {
    refreshPaymentViews();
  } catch (error) {
    unstable_rethrow(error);
    return { status: "success", message: "Payment removed. Refresh the invoice to see it." };
  }
  return { status: "success", message: "Payment removed. It stays in history." };
}
