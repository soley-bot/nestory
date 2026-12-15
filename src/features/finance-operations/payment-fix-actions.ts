"use server";

import { revalidatePath } from "next/cache";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { copyFinancialGeneration, financialFormValues } from "@/lib/finance/financial-write-context";
import { confirmOwnerCollectionAction, recordTenantInvoicePaymentAction } from "./actions";
import type { FinanceOperationsActionState } from "./finance-operations.types";
import { paymentFixChanges, paymentFixReason, paymentFixSchema } from "./payment-fix";
import { transactionCommandError } from "./transaction-delete";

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

  if (!alreadyCancelled) {
    const context = await requireFinanceCorrectionContext();
    const supabase = await createSupabaseServerClient(formData);
    const common = {
      p_organization_id: context.organizationId,
      p_reason: paymentFixReason(changes),
      p_reversal_date: input.originalDate,
      p_idempotency_key: `${input.idempotencyKey}:cancel`,
    };
    const { error } = input.route === "through_ips"
      ? await supabase.rpc("reverse_tenant_invoice_payment", { ...common, p_payment_id: input.settlementId })
      : await supabase.rpc("reverse_owner_collection_confirmation", { ...common, p_confirmation_id: input.settlementId });
    if (error) return { status: "error", message: transactionCommandError(error.message) };
  }

  const record = copyFinancialGeneration(formData, new FormData());
  record.set("invoiceId", input.invoiceId);
  record.set("amount", input.amount);
  record.set("settlementDate", input.settlementDate);
  record.set("reference", input.reference);
  record.set("idempotencyKey", `${input.idempotencyKey}:new`);
  if (input.receivingAccountId) record.set("receivingAccountId", input.receivingAccountId);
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
  return { ...result, message: "Payment fixed. The old payment is kept in history." };
}
