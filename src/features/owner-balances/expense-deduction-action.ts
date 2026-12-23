"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financialFormValues, financialWriteError } from "@/lib/finance/financial-write-context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { nextDeductionMonth } from "./deduction-month";
import { formatDate } from "@/lib/dates/format";

const input = z.object({
  propertyId: z.uuid(), ownerPersonId: z.uuid(), allocationId: z.uuid(),
  amountCents: z.string().regex(/^[1-9]\d{0,13}$/).transform(Number),
  originalDate: z.iso.date(), reason: z.string().trim().min(8).max(400), idempotencyKey: z.string().min(8).max(120),
  mode: z.enum(["date", "owed", "carry"]), newDate: z.iso.date().optional(),
}).refine(v => v.mode === "owed" ? v.newDate === undefined :
  v.newDate && v.newDate !== v.originalDate &&
    (v.mode === "carry" ? nextDeductionMonth(v.originalDate) : v.originalDate).slice(0, 7) === v.newDate.slice(0, 7));
const receipt = z.object({
  allocationId: z.uuid(), reversalId: z.uuid(), ownerId: z.uuid(), amount: z.number(),
  replacementId: z.uuid().nullable(), date: z.iso.date().nullable(),
});
const uncertain = "Reload the statement to check whether this was saved before trying again.";
const forbidden = "Only an admin can take this money from the owner.";
function explain(message: string) {
  const session = financialWriteError(message);
  if (session) return session;
  if (/insufficient_authoritative_held_cash|underfund|insufficient.*cash/.test(message))
    return "There was not enough owner money on that date. Check the rent receipt or leave the amount owed to IPS.";
  if (/expense_timing_changed|already_reversed|fingerprint_drift|idempotency/.test(message))
    return "This deduction has changed. Refresh the statement before editing it.";
  if (/expense_timing_closed|month_locked|period_closed/.test(message)) return "This month is closed. Reopen the month first, then try again.";
  if (/expense_timing_prior_cash/.test(message)) return "Match the earlier deductions first. Use this month’s funds if they cover the bill.";
  if (/expense_timing_invalid/.test(message)) return "Choose a valid deduction date. For next month, use the first rent receipt already assigned to the owner.";
  if (/owner_changed|owner_roster|owner_ambiguous/.test(message)) return "Check who owned the property on both dates.";
  if (/forbidden|permission/.test(message)) return forbidden;
  return uncertain;
}

export async function saveExpenseDeduction(data: FormData) {
  const context = await requireFinanceCorrectionContext();
  const fail = (message: string) => ({ status: "error" as const, message });
  if (context.organizationId !== PILOT_ORGANIZATION_ID || context.role !== "super_admin" ||
      !context.capabilities.canOperateFinance) return fail(forbidden);
  const parsed = input.safeParse(financialFormValues(data));
  if (!parsed.success) return fail("Check the date, amount and reason. Select how the owner covered the expense.");
  const v = parsed.data;
  const date = v.mode === "owed" ? null : v.newDate!;
  const client = await createSupabaseServerClient(data);
  const { data: result, error } = await client.rpc("correct_pending_expense_deduction_date", {
    p_organization_id: context.organizationId, p_property_id: v.propertyId, p_owner_person_id: v.ownerPersonId,
    p_allocation_id: v.allocationId, p_original_date: v.originalDate, p_amount: v.amountCents / 100,
    // Generated RPC signatures omit SQL nullability. Send explicit NULL only for "owed".
    p_new_date: date as string, p_reason: v.reason, p_idempotency_key: v.idempotencyKey,
  });
  if (error) return fail(explain(error.message));
  const saved = receipt.safeParse(result);
  if (!saved.success || saved.data.allocationId !== v.allocationId || saved.data.ownerId !== v.ownerPersonId ||
      saved.data.amount !== v.amountCents / 100 || saved.data.date !== date ||
      (saved.data.replacementId === null) !== (date === null)) return fail(uncertain);
  revalidatePath(`/properties/${v.propertyId}`, "layout");
  for (const path of ["/balances", "/bills-expenses", "/reports", "/finance", "/ledger"]) revalidatePath(path);
  return { status: "success" as const, message: date
    ? `Owner deduction saved for ${formatDate(date)}. The vendor payment is unchanged.`
    : "Left owed to IPS. The vendor payment is unchanged." };
}
