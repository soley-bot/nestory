"use server";

import { revalidatePath } from "next/cache";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { copyFinancialGeneration, financialFormValues } from "@/lib/finance/financial-write-context";
import { confirmOwnerCollectionAction, recordTenantInvoicePaymentAction } from "./actions";
import type { FinanceOperationsActionState } from "./finance-operations.types";
import { paymentFixChanges, paymentFixReason, paymentFixSchema } from "./payment-fix";
import { transactionCommandError } from "./transaction-delete";
import { reverseRentReceipt, shareRentReceipt, wasRentReceiptShared } from "./rent-receipt-reversal";
import { correctedAllocations, loadOriginalPayment } from "./payment-fix-source";
import { z } from "zod";

export type PaymentFixActionState = FinanceOperationsActionState & { oldCancelled?: boolean };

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
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const input = parsed.data;
  const alreadyCancelled = input.oldCancelled === "1";
  const changes = paymentFixChanges(input);
  if (!alreadyCancelled && changes.length === 0) {
    return { status: "error", message: "Nothing changed. Change the date, amount or reference, then save." };
  }

  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  // Keep the account and the charges the old payment paid, so fixing a date
  // or reference never moves money between accounts or charges.
  const original = await loadOriginalPayment(supabase, { organizationId: context.organizationId, route: input.route, settlementId: input.settlementId });
  if ("error" in original) return { status: "error", message: original.error, ...(alreadyCancelled ? { oldCancelled: true } : {}) };

  // If staff had already shared the old payment to the owner, cancelling it
  // takes that money back off the owner's account, so share the new one too.
  const cancelKey = `${input.idempotencyKey}:cancel`;
  const restoreOwnerShare = input.route === "through_ips" && await wasRentReceiptShared(supabase, {
    organizationId: context.organizationId,
    paymentId: input.settlementId,
    autoKeyPrefix: `${cancelKey}:owner:`,
  });

  if (!alreadyCancelled) {
    const common = {
      p_organization_id: context.organizationId,
      p_reason: paymentFixReason(changes),
      p_reversal_date: input.originalDate,
      p_idempotency_key: cancelKey,
    };
    const { error } = input.route === "through_ips"
      ? await reverseRentReceipt(supabase, { organizationId: context.organizationId, paymentId: input.settlementId, reversalDate: input.originalDate, reason: common.p_reason, idempotencyKey: common.p_idempotency_key })
      : await supabase.rpc("reverse_owner_collection_confirmation", { ...common, p_confirmation_id: input.settlementId });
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
  if (restoreOwnerShare && result.paymentId) {
    const shared = await shareRentReceipt(supabase, {
      organizationId: context.organizationId,
      paymentId: result.paymentId,
      idempotencyKey: `${input.idempotencyKey}:new`,
    });
    if (shared !== "ok") {
      return { ...result, message: "Payment fixed. The owner's share of the new payment was not added. Ask a finance admin to share it in Owner accounts." };
    }
  }
  return { ...result, message: "Payment fixed. The old payment is kept in history." };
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
  const { error } = input.route === "through_ips"
    ? await reverseRentReceipt(supabase, { organizationId: context.organizationId, paymentId: input.settlementId, reversalDate: input.reversalDate, reason: input.reason, idempotencyKey: input.idempotencyKey })
    : await supabase.rpc("reverse_owner_collection_confirmation", {
        p_organization_id: context.organizationId, p_confirmation_id: input.settlementId,
        p_reversal_date: input.reversalDate, p_reason: input.reason, p_idempotency_key: input.idempotencyKey,
      });
  if (error) return { status: "error", message: transactionCommandError(error.message) };
  for (const path of ["/rent-income", "/finance", "/balances", "/leases", "/timeline", "/reports/rent-collections"]) revalidatePath(path);
  revalidatePath("/properties/[propertyId]/finance", "page");
  revalidatePath("/units/[unitId]/finance", "page");
  return { status: "success", message: "Payment removed. It stays in history." };
}
