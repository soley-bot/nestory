"use server";
import { financialFormValues } from "@/lib/finance/financial-write-context";
import { isNothingChanged, NOTHING_CHANGED_MESSAGE } from "@/lib/finance/nothing-changed";
import { financeErrorMessage, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canonicalizeOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";
import { ownerCashActivityHref } from "./owner-account-view";
import { requireFinanceCorrectionContext, requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { flagEntryNotClear, readNotClearRequest, withNotClearMessage } from "@/features/finance-operations/not-clear";

export type OwnerCashActionState = { status: "idle" | "error" | "success"; message?: string; activityHref?: string };
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a valid record.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.").refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Choose a real calendar date.");
const shared = { propertyId: uuid, idempotencyKey: z.string().trim().min(8).max(160), reason: z.string().trim().min(3, "Enter a reason of at least 3 characters.").max(500) };
const contributionSchema = z.object({ ...shared, ownerPersonId: uuid, currency: z.literal("USD"), amount: z.string(), eventDate: date, unitId: z.union([uuid, z.literal("")]).optional() });
const correctionSchema = z.object({ ...shared, withdrawalId: uuid, distributionDate: date, reason: z.string().trim().min(8, "Explain the correction in at least 8 characters.").max(500), idempotencyKey: z.string().trim().min(8).max(120) });
const correctionResultSchema = z.object({ withdrawalId: uuid, reversalId: uuid, oldDate: date, newDate: date });
// Plain messages for "Money from owner" and the payment-to-owner date fix. Checked before the shared catalog.
const OWNER_CASH_RULES: readonly FinanceErrorRule[] = [
  { pattern: /unit_mismatch/, message: "This unit is not part of this property. Choose another unit." },
  { pattern: /idempotency_key_reused/, message: "This form was already sent with other details. Close it and start again." },
  { pattern: /privileged_email_step_up_required/, message: "Check your email to confirm it is you, then try again." },
  { pattern: /financial_month_locked|month_locked|period_closed|_closed\b/, message: "This month is closed. Choose a date in an open month, or reopen this month first." },
  { pattern: /insufficient|underfund|held_cash/, message: "There is not enough owner money on this date. Check the amount and the date." },
  { pattern: /owner_mismatch|owner.*assignment|not_in_effective_roster/, message: "This person was not an owner of the property on this date. Check the date." },
  { pattern: /already_reversed/, message: "This payment has already been reversed. Refresh the page to see the new entry." },
  { pattern: /in_future/, message: "Choose today or an earlier date." },
  { pattern: /forbidden|permission/, message: "Only an admin can do this." },
];
const OWNER_CASH_FALLBACK = "This was not saved. Refresh the page, check the date and the owner, then try again.";

function commandError(error: DatabaseErrorLike, where: string) {
  return financeErrorMessage(error, { fallback: OWNER_CASH_FALLBACK, rules: OWNER_CASH_RULES, where });
}

function ownerCashEventId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const id = (data as Record<string, unknown>).owner_cash_event_id;
  return typeof id === "string" && uuid.safeParse(id).success ? id : null;
}

function refresh(propertyId: string) {
  revalidatePath(`/properties/${propertyId}`, "layout");
  for (const path of ["/finance", "/balances", "/reports", "/ledger"]) revalidatePath(path);
}

export async function recordOwnerContributionAction(_previous: OwnerCashActionState, formData: FormData): Promise<OwnerCashActionState> {
  const parsed = contributionSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  let amount: string;
  try {
    amount = canonicalizeOwnerOpeningAmount(input.amount);
    if (amount === "0.00") return { status: "error", message: "Enter an amount greater than zero." };
  } catch { return { status: "error", message: "Enter the amount as a number with up to 2 decimals, for example 1250.50." }; }
  const notClear = readNotClearRequest(formData, input.eventDate);
  if (notClear && "error" in notClear) return { status: "error", message: notClear.error };
  // Authorization stays outside the database error boundary so redirects propagate.
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient(formData);
  let eventId: string | null = null;
  try {
    const result = await supabase.rpc("record_owner_contribution", {
      p_amount: amount, p_currency: input.currency, p_event_date: input.eventDate,
      p_unit_id: input.unitId || undefined, p_idempotency_key: input.idempotencyKey,
      p_organization_id: context.organizationId, p_owner_person_id: input.ownerPersonId,
      p_property_id: input.propertyId, p_reason: input.reason,
    });
    if (result.error) return { status: "error", message: commandError(result.error, "recordOwnerContribution") };
    eventId = ownerCashEventId(result.data);
  } catch { return { status: "error", message: "The money from owner could not be saved. Refresh the page and check before you try again." }; }
  const flagged = notClear && eventId
    ? await flagEntryNotClear(supabase, context.organizationId, "owner_cash_event", eventId, notClear)
    : false;
  refresh(input.propertyId);
  const savedFor = notClear?.dayUnknown ? formatLeaseMonth(input.eventDate, "long") : formatDate(input.eventDate);
  return {
    status: "success",
    message: withNotClearMessage(`Owner contribution of USD ${amount} recorded for ${savedFor}.`, notClear, flagged),
    activityHref: ownerCashActivityHref(input.propertyId, input.eventDate.slice(0, 7), input.ownerPersonId),
  };
}

export async function correctOwnerDistributionDateAction(_previous: OwnerCashActionState, formData: FormData): Promise<OwnerCashActionState> {
  const parsed = correctionSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  try {
    const result = await supabase.rpc("correct_owner_distribution_date", {
      p_organization_id: context.organizationId, p_withdrawal_id: input.withdrawalId,
      p_distribution_date: input.distributionDate, p_reason: input.reason,
      p_idempotency_key: input.idempotencyKey,
    });
    if (isNothingChanged(result.error)) return { status: "success", message: NOTHING_CHANGED_MESSAGE };
    if (result.error) return { status: "error", message: commandError(result.error, "correctOwnerDistributionDate") };
    const receipt = correctionResultSchema.safeParse(result.data);
    if (!receipt.success || receipt.data.newDate !== input.distributionDate) return { status: "error", message: "We could not confirm the new date. Refresh the page and check it before you try again." };
  } catch { return { status: "error", message: "The date could not be changed. Refresh the page and check it before you try again." }; }
  refresh(input.propertyId);
  return { status: "success", message: "Owner distribution date corrected." };
}
