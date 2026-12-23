"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { financialFormValues } from "@/lib/finance/financial-write-context";
import { financeErrorMessage, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { requireSuperAdminContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { isNothingChanged, NOTHING_CHANGED_MESSAGE } from "@/lib/finance/nothing-changed";
import { formatDate } from "@/lib/dates/format";
import { canonicalizeOwnerOpeningAmount, previewBalanceChange } from "./owner-balance.money";

export type OwnerBalanceAdjustmentState = { status: "idle" | "error" | "success"; message?: string };

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a valid record.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.").refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Choose a real calendar date.");
const reason = z.string().trim().min(3, "Write why, in at least 3 characters.").max(500, "Write the reason in 500 characters or less.");
const key = z.string().trim().min(8).max(120);
const direction = z.enum(["add", "take"], { message: "Choose Add to balance or Take from balance." });
const recordSchema = z.object({ propertyId: uuid, ownerPersonId: uuid, adjustmentDate: date, amount: z.string(), direction, reason, idempotencyKey: key });
const targetSchema = recordSchema.extend({
  direction: z.literal("balance"), expectedBalance: z.string().regex(/^-?(?:0|[1-9]\d{0,12})\.\d{2}$/),
  balanceMonth: z.string().regex(/^\d{4}-\d{2}$/),
});
const editSchema = z.object({ propertyId: uuid, adjustmentId: uuid, adjustmentDate: date, amount: z.string(), direction, reason, idempotencyKey: key });
const removeSchema = z.object({ propertyId: uuid, adjustmentId: uuid, reason, idempotencyKey: key });

const RULES: readonly FinanceErrorRule[] = [
  { pattern: /owner_balance_target_stale/, message: "The balance changed. Refresh the account and check the new balance before saving." },
  { pattern: /owner_balance_target_invalid/, message: "Check the new balance and try again." },
  { pattern: /owner_balance_adjustment_forbidden|forbidden|permission/, message: "Only an admin can change an owner balance." },
  { pattern: /date_in_future/, message: "Choose today or an earlier date." },
  { pattern: /period_closed|financial_month_locked|month_locked|_closed\b/, message: "This month is closed. Choose a date in an open month, or reopen this month first." },
  { pattern: /owner_not_effective|owner_mismatch|roster/, message: "This person was not an owner of the property on this date. Check the date." },
  { pattern: /already_removed/, message: "This adjustment was already removed. Refresh the page." },
  { pattern: /adjustment_not_found/, message: "This adjustment is no longer available. Refresh the page." },
  { pattern: /idempotency_key_reused/, message: "This form was already sent with other details. Close it and start again." },
  { pattern: /privileged_email_step_up_required/, message: "Check your email to confirm it is you, then try again." },
  { pattern: /amount_invalid/, message: "Enter an amount greater than zero, with up to 2 decimals." },
];
const FALLBACK = "This was not saved. Refresh the page, check the owner balance, then try again.";

function commandError(error: DatabaseErrorLike, where: string) {
  return financeErrorMessage(error, { fallback: FALLBACK, rules: RULES, where });
}

function signedAmount(raw: string, dir: "add" | "take"): { amount: string } | { error: string } {
  let amount: string;
  try {
    const value = raw.trim();
    if (value.includes(",") && !/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) {
      return { error: "Check the commas in the amount, for example 1,250.50." };
    }
    amount = canonicalizeOwnerOpeningAmount(value.replace(/,/g, ""));
  } catch {
    return { error: "Enter the amount as a number with up to 2 decimals, for example 1250.50." };
  }
  if (amount === "0.00") return { error: "Enter an amount greater than zero." };
  return { amount: dir === "take" ? `-${amount}` : amount };
}

function refresh(propertyId: string) {
  revalidatePath(`/properties/${propertyId}`, "layout");
  for (const path of ["/finance", "/balances", "/reports", "/ledger"]) revalidatePath(path);
}

function describe(amount: string, day: string) {
  const plain = amount.replace(/^-/, "");
  return amount.startsWith("-")
    ? `USD ${plain} taken from the owner balance on ${formatDate(day)}.`
    : `USD ${plain} added to the owner balance on ${formatDate(day)}.`;
}

export async function recordOwnerBalanceAdjustmentAction(_previous: OwnerBalanceAdjustmentState, formData: FormData): Promise<OwnerBalanceAdjustmentState> {
  const parsed = z.discriminatedUnion("direction", [recordSchema, targetSchema]).safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const preview = input.direction === "balance" && input.balanceMonth === input.adjustmentDate.slice(0, 7)
    ? previewBalanceChange(input.expectedBalance, input.amount, "balance") : null;
  const value = input.direction === "balance"
    ? preview ? signedAmount(preview.amount, preview.direction) : { error: "Check the new balance and choose a date in the selected month." }
    : signedAmount(input.amount, input.direction);
  if ("error" in value) return { status: "error", message: value.error };
  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const args = {
    p_organization_id: context.organizationId, p_property_id: input.propertyId,
    p_owner_person_id: input.ownerPersonId, p_adjustment_date: input.adjustmentDate,
    p_reason: input.reason, p_idempotency_key: input.idempotencyKey,
  };
  try {
    const result = input.direction === "balance" && preview
      ? await supabase.rpc("record_owner_balance_target", {
          ...args, p_expected_balance: input.expectedBalance, p_target_balance: preview.result,
        })
      : await supabase.rpc("record_owner_balance_adjustment", { ...args, p_signed_amount: value.amount });
    if (result.error) return { status: "error", message: commandError(result.error, "recordOwnerBalanceAdjustment") };
  } catch { return { status: "error", message: "The adjustment could not be saved. Refresh the page and check before you try again." }; }
  refresh(input.propertyId);
  return { status: "success", message: describe(value.amount, input.adjustmentDate) };
}

export async function correctOwnerBalanceAdjustmentAction(_previous: OwnerBalanceAdjustmentState, formData: FormData): Promise<OwnerBalanceAdjustmentState> {
  const parsed = editSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const value = signedAmount(input.amount, input.direction);
  if ("error" in value) return { status: "error", message: value.error };
  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const result = await supabase.rpc("correct_owner_balance_adjustment", {
      p_organization_id: context.organizationId, p_adjustment_id: input.adjustmentId,
      p_adjustment_date: input.adjustmentDate, p_signed_amount: value.amount,
      p_reason: input.reason, p_idempotency_key: input.idempotencyKey,
    });
    if (isNothingChanged(result.error)) return { status: "success", message: NOTHING_CHANGED_MESSAGE };
    if (result.error) return { status: "error", message: commandError(result.error, "correctOwnerBalanceAdjustment") };
  } catch { return { status: "error", message: "The adjustment could not be changed. Refresh the page and check before you try again." }; }
  refresh(input.propertyId);
  return { status: "success", message: `Adjustment changed. ${describe(value.amount, input.adjustmentDate)}` };
}

export async function removeOwnerBalanceAdjustmentAction(_previous: OwnerBalanceAdjustmentState, formData: FormData): Promise<OwnerBalanceAdjustmentState> {
  const parsed = removeSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const result = await supabase.rpc("remove_owner_balance_adjustment", {
      p_organization_id: context.organizationId, p_adjustment_id: input.adjustmentId,
      p_reason: input.reason, p_idempotency_key: input.idempotencyKey,
    });
    if (result.error) return { status: "error", message: commandError(result.error, "removeOwnerBalanceAdjustment") };
  } catch { return { status: "error", message: "The adjustment could not be removed. Refresh the page and check before you try again." }; }
  refresh(input.propertyId);
  return { status: "success", message: "Adjustment removed. The opposite amount was added on the same date." };
}
