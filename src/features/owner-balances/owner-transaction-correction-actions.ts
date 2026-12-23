"use server";
import { financialFormValues } from "@/lib/finance/financial-write-context";
import { isNothingChanged, NOTHING_CHANGED_MESSAGE } from "@/lib/finance/nothing-changed";
import { financeErrorMessage, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { canonicalizeOwnerOpeningAmount } from "./owner-balance.money";
import { ownerCashCorrectionFields } from "./owner-transaction-correction";
import type { OwnerCashActionState } from "./owner-cash-actions";

const uuid = z.string().uuid("Choose a valid transaction.");
const inputSchema = ownerCashCorrectionFields.extend({
  kind: z.enum(["distribution", "contribution"]),
  originalId: uuid,
  propertyId: uuid,
  idempotencyKey: z.string().min(8).max(120),
});
const resultSchema = z.object({
  originalId: uuid, replacementId: uuid, reversalId: uuid,
  newDate: z.string(), newAmount: z.union([z.string(), z.number()]),
  reference: z.string().nullable(),
});

// Plain messages for the "Correct" dialog on payments to owner. Checked before the shared catalog.
const CORRECTION_RULES: readonly FinanceErrorRule[] = [
  { pattern: /privileged_email_step_up_required/, message: "Check your email to confirm it is you, then try again." },
  { pattern: /_closed\b|closed|month_locked/, message: "This month is closed. Choose a date in an open month, or reopen this month first." },
  { pattern: /already_reversed|already_corrected/, message: "This entry was already corrected or reversed. Refresh the page to see the new entry." },
  { pattern: /unchanged/, message: "Nothing changed. Change the Date, Amount or Reference before you save." },
  { pattern: /dependent_owner_cash/, message: "This money was already used by a later payment. Correct or reverse that payment first." },
  { pattern: /underfund|insufficient|held_cash|cash_reserv/, message: "This change would leave the owner without enough money. Check the amount, the date and later payments." },
  { pattern: /in_future/, message: "Choose today or an earlier date." },
  { pattern: /owner_mismatch|owner.*assignment|not_in_effective_roster/, message: "This person was not an owner of the property on this date. Check the date." },
  { pattern: /sources_changed|idempotency/, message: "This entry changed while you were working. Refresh the page and check it again." },
  { pattern: /forbidden|permission/, message: "Only an admin can change this entry." },
];
const CORRECTION_FALLBACK = "The change was not saved. Refresh the page and check the entry before you try again.";

function correctionError(error: DatabaseErrorLike) {
  return financeErrorMessage(error, { fallback: CORRECTION_FALLBACK, rules: CORRECTION_RULES, where: "correctOwnerTransaction" });
}

export async function correctOwnerTransactionAction(_previous: OwnerCashActionState, formData: FormData): Promise<OwnerCashActionState> {
  const parsed = inputSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const common = {
      p_organization_id: context.organizationId,
      p_amount: input.amount,
      p_reference: input.reference || null,
      p_reason: input.reason,
      p_idempotency_key: input.idempotencyKey,
    };
    const result = input.kind === "distribution"
      ? await supabase.rpc("correct_owner_distribution", {
          ...common, p_withdrawal_id: input.originalId, p_distribution_date: input.date,
        })
      : await supabase.rpc("correct_owner_contribution", {
          ...common, p_cash_event_id: input.originalId, p_event_date: input.date,
        });
    if (isNothingChanged(result.error)) return { status: "success", message: NOTHING_CHANGED_MESSAGE };
    if (result.error) return { status: "error", message: correctionError(result.error) };
    const receipt = resultSchema.safeParse(result.data);
    if (!receipt.success || receipt.data.originalId !== input.originalId || receipt.data.newDate !== input.date
      || canonicalizeOwnerOpeningAmount(String(receipt.data.newAmount)) !== input.amount
      || (receipt.data.reference ?? "") !== input.reference) {
      return { status: "error", message: "We could not confirm the change. Refresh the page and check the entry before you try again." };
    }
  } catch {
    return { status: "error", message: "We could not confirm the change. Refresh the page and check the entry before you try again." };
  }
  revalidatePath(`/properties/${input.propertyId}`, "layout");
  for (const path of ["/finance", "/balances", "/reports", "/ledger"]) revalidatePath(path);
  return { status: "success", message: "Transaction corrected. The original remains in the account history." };
}
