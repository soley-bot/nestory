"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireFinanceCorrectionContext, requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { copyFinancialGeneration, financialFormValues } from "@/lib/finance/financial-write-context";
import { confirmOwnerCollectionAction, recordTenantInvoicePaymentAction, retryTenantReceiptPdfAction } from "./actions";
import type { FinanceOperationsActionState } from "./finance-operations.types";
import { paymentFixChanges, paymentFixReason, paymentFixSchema } from "./payment-fix";
import { transactionCommandError, transactionCommandRules } from "./transaction-delete";
import { reverseSettlement, shareSettlement, staffSharedLines } from "./rent-receipt-reversal";
import { correctedAllocations, loadOriginalPayment } from "./payment-fix-source";
import { NOT_CLEAR_SAVE_FAILED_MESSAGE } from "./not-clear";
import { z } from "zod";

export type PaymentFixActionState = FinanceOperationsActionState & { oldCancelled?: boolean };

const dateErrorRules: readonly FinanceErrorRule[] = [
  { pattern: /tenant_rent_date_intervening_deduction/,
    message: "There is an owner deduction or payout before the new date. Ask a finance admin to check its funding." },
  { pattern: /tenant_rent_date_unsupported/,
    message: "This payment covers other charges. Ask a finance admin to review the split." },
  { pattern: /tenant_rent_date_fee_changed/,
    message: "This date would change an owner deduction. Ask a finance admin to check the fee first." },
  { pattern: /tenant_rent_date_owner_period_closed/,
    message: "An owner statement is closed. Ask a finance admin to review it before changing the date." },
  { pattern: /dependent_owner_cash|tenant_rent_date_dependent_cash|insufficient_authoritative_held_cash/,
    message: "This receipt already funds another payment. Ask a finance admin to review it before changing the date." },
  { pattern: /tenant_rent_date_owner_roster_changed|tenant_rent_date_owner_assignment_required/,
    message: "The owner could not be matched on both dates. Check the owner record before trying again." },
  { pattern: /tenant_rent_date_account_review/,
    message: "The original receiving account is unavailable. Ask a finance admin to check it." },
  { pattern: /tenant_rent_date_source_changed|tenant_rent_date_idempotency_conflict/,
    message: "This payment changed. Refresh the invoice and check its payment history." },
  { pattern: /tenant_rent_date_inputs_invalid/,
    message: "Choose a different received date, today or earlier." },
  ...transactionCommandRules,
];

// Money is already committed when PDF publication begins. A PDF failure
// must never send staff back through a second payment correction.
async function receiptAfterDateChange(paymentId: string, formData: FormData): Promise<PaymentFixActionState> {
  try {
    for (const path of ["/leases", "/timeline", "/finance", "/rent-income", "/balances", "/reports"]) {
      revalidatePath(path, "layout");
    }
    revalidatePath("/properties/[propertyId]/finance", "page");
    revalidatePath("/units/[unitId]/finance", "page");
    const pdf = copyFinancialGeneration(formData, new FormData());
    pdf.set("paymentId", paymentId);
    const result = await retryTenantReceiptPdfAction({}, pdf);
    if (result.status === "success") {
      return { ...result, paymentId, message: "Received date changed. The amount and account stayed the same." };
    }
    if (result.receiptRequiresReview) {
      return { status: "success", paymentId, publicationStatus: "failed", receiptRequiresReview: true,
        message: "Received date saved. Ask a finance admin to review the receipt history." };
    }
  } catch (error) {
    unstable_rethrow(error);
  }
  return { status: "success", paymentId, publicationStatus: "failed",
    message: "Received date saved. Use Create receipt again to get the updated PDF." };
}

/**
 * "Fix payment": cancel the old payment on its own date (so the old month is
 * corrected, not the current month) and record the corrected one. Both steps
 * use the existing checked database commands. If the second step fails, the
 * form says so and the next Save only records the new payment.
 */
export async function fixTenantPaymentAction(
  _state: PaymentFixActionState,
  formData: FormData,
): Promise<PaymentFixActionState> {
  const parsed = paymentFixSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) {
    // Keep "old payment already cancelled" so the next Save only records the new one.
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Check the form and try again.",
      ...(formData.get("oldCancelled") === "1" ? { oldCancelled: true } : {}),
    };
  }
  const input = parsed.data;
  const alreadyCancelled = input.oldCancelled === "1";
  const changes = paymentFixChanges(input);
  if (!alreadyCancelled && changes.length === 0) {
    return { status: "error", message: "Nothing changed. Change the date, amount or reference, then save." };
  }

  const context = await requireFinanceCorrectionContext();
  // Fix records a new payment too: check that permission before cancelling anything.
  await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  // A date-only save is one atomic database command. Never fall through
  // to separate cancel and record calls on a blocked or ambiguous result.
  if (input.intent === "dateOnly") {
    if (context.organizationId !== PILOT_ORGANIZATION_ID || input.route !== "through_ips" ||
        alreadyCancelled || changes.length !== 1 || input.originalDate === input.settlementDate) {
      return { status: "error", message: "Choose only a new received date for an active rent payment." };
    }
    const { data, error } = await supabase.rpc("change_tenant_rent_receipt_date", {
      p_organization_id: context.organizationId,
      p_invoice_id: input.invoiceId,
      p_payment_id: input.settlementId,
      p_original_date: input.originalDate,
      p_corrected_date: input.settlementDate,
      p_idempotency_key: input.idempotencyKey,
    });
    if (error) return { status: "error", message: financeErrorMessage(error, {
      rules: dateErrorRules, where: "change_tenant_rent_receipt_date",
    }) };
    if (!z.string().uuid().safeParse(data).success || data === input.settlementId) {
      return { status: "error", message: "Refresh the invoice and check the saved date before trying again." };
    }
    return receiptAfterDateChange(data, formData);
  }
  // Keep the account and the charges the old payment paid, so fixing a date
  // or reference never moves money between accounts or charges.
  const original = await loadOriginalPayment(supabase, { organizationId: context.organizationId, route: input.route, settlementId: input.settlementId });
  if ("error" in original) return { status: "error", message: original.error, ...(alreadyCancelled ? { oldCancelled: true } : {}) };

  // If staff had already shared the old payment to the owner, cancelling it
  // takes that money back off the owner's account, so share the new one too.
  const cancelKey = `${input.idempotencyKey}:cancel`;
  const restoreLines = await staffSharedLines(supabase, {
    organizationId: context.organizationId,
    route: input.route,
    settlementId: input.settlementId,
    autoKeyPrefix: `${cancelKey}:owner:`,
  });
  if (!restoreLines) {
    return {
      status: "error",
      message: "We could not read the old payment. Refresh the page and try again.",
      ...(alreadyCancelled ? { oldCancelled: true } : {}),
    };
  }

  // Keep an open "Not clear" mark: the new payment takes it over, so it stays
  // on the Not clear list until someone confirms it.
  const notClear = input.route === "through_ips"
    ? await supabase.from("finance_entry_flags").select("note, day_unknown")
        .eq("organization_id", context.organizationId)
        .eq("source_type", "tenant_invoice_payment")
        .eq("source_id", input.settlementId)
        .eq("status", "open")
        .maybeSingle()
    : { data: null, error: null };
  if (notClear.error) {
    return {
      status: "error",
      message: "We could not read the old payment. Refresh the page and try again.",
      ...(alreadyCancelled ? { oldCancelled: true } : {}),
    };
  }

  if (!alreadyCancelled) {
    const { error } = await reverseSettlement(supabase, {
      organizationId: context.organizationId,
      route: input.route,
      settlementId: input.settlementId,
      reversalDate: input.originalDate,
      reason: paymentFixReason(changes),
      idempotencyKey: cancelKey,
    });
    if (error) return { status: "error", message: transactionCommandError(error.message) };
  }

  const record = copyFinancialGeneration(formData, new FormData());
  record.set("invoiceId", input.invoiceId);
  record.set("amount", input.amount);
  record.set("settlementDate", input.settlementDate);
  record.set("reference", input.reference);
  record.set("idempotencyKey", `${input.idempotencyKey}:new`);
  if (original.receivingAccountId) record.set("receivingAccountId", original.receivingAccountId);
  for (const allocation of correctedAllocations(original.allocations, Number(input.amount))) {
    record.set(`allocation:${allocation.lineId}`, (allocation.amount / 100).toFixed(2));
  }
  if (notClear.data) {
    if (notClear.data.note) {
      record.set("notClear", "1");
      record.set("notClearNote", notClear.data.note);
    }
    // "Day not known" only stays if the date was not changed: a new date means
    // staff now know the day.
    if (notClear.data.day_unknown && input.settlementDate === input.originalDate && input.settlementDate.endsWith("-01")) {
      record.set("dayUnknown", "1");
    }
  }
  const result = input.route === "through_ips"
    ? await recordTenantInvoicePaymentAction({}, record)
    : await confirmOwnerCollectionAction({}, record);

  if (result.status !== "success") {
    revalidatePath("/rent-income");
    revalidatePath("/finance");
    return {
      status: "error",
      oldCancelled: true,
      message: `The old payment is cancelled, but the new one was not saved. ${result.message ?? ""} Check the details and press Save again.`.replace(/\s+/g, " ").trim(),
    };
  }
  const notClearWarning = result.message?.includes(NOT_CLEAR_SAVE_FAILED_MESSAGE) ? ` ${NOT_CLEAR_SAVE_FAILED_MESSAGE}` : "";
  if (restoreLines.size > 0 && result.paymentId) {
    const shared = await shareSettlement(supabase, {
      organizationId: context.organizationId,
      route: input.route,
      settlementId: result.paymentId,
      idempotencyKey: `${input.idempotencyKey}:new`,
      lineIds: restoreLines,
    });
    if (shared !== "ok") {
      return { ...result, message: `Payment fixed. The owner's share of the new payment was not added. Ask a finance admin to share it in Owner accounts.${notClearWarning}` };
    }
  }
  return { ...result, message: `Payment fixed. The old payment is kept in history.${notClearWarning}` };
}

const removeSchema = z.object({
  route: z.enum(["through_ips", "direct_to_owner"]),
  settlementId: z.string().uuid("Choose a payment."),
  reversalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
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
  const { error } = await reverseSettlement(supabase, {
    organizationId: context.organizationId,
    route: input.route,
    settlementId: input.settlementId,
    reversalDate: input.reversalDate,
    reason: input.reason,
    idempotencyKey: input.idempotencyKey,
  });
  if (error) return { status: "error", message: transactionCommandError(error.message) };
  for (const path of ["/rent-income", "/finance", "/balances", "/leases", "/timeline", "/reports/rent-collections"]) revalidatePath(path);
  revalidatePath("/properties/[propertyId]/finance", "page");
  revalidatePath("/units/[unitId]/finance", "page");
  return { status: "success", message: "Payment removed. It stays in history." };
}
