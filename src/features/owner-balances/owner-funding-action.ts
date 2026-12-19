"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceCorrectionContext, requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financialFormValues, financialWriteError } from "@/lib/finance/financial-write-context";
import { formatDate } from "@/lib/dates/format";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { ownerCashCorrectionFields } from "./owner-transaction-correction";

const amount = ownerCashCorrectionFields.shape.amount;
const common = z.object({
  propertyId: z.uuid(), ownerPersonId: z.uuid(), date: z.iso.date(), amount,
  idempotencyKey: z.string().trim().min(8).max(120),
});
const input = z.discriminatedUnion("mode", [
  common.extend({ mode: z.literal("add"), unitId: z.union([z.uuid(), z.literal("")]).optional(),
    reason: z.string().trim().max(500).optional() }).strict(),
  common.extend({ mode: z.literal("edit"), originalId: z.uuid(), originalDate: z.iso.date(),
    originalAmount: amount, reason: ownerCashCorrectionFields.shape.reason }).strict(),
]);
const correction = z.object({
  originalId: z.uuid(), replacementId: z.uuid(), reversalId: z.uuid(), newDate: z.iso.date(),
  newAmount: z.union([z.number(), z.string()]).transform(Number).pipe(z.number().positive()),
});
const uncertain = "Recheck owner funds before trying again. We could not confirm the save.";
const denied = "Ask a finance admin to check these owner funds.";
const fail = (message: string) => ({ status: "error" as const, message, uncertain: message === uncertain });

function explain(message: string) {
  const session = financialWriteError(message);
  if (session) return session;
  if (/owner_contribution_duplicate/.test(message))
    return "This amount is already recorded for this date. Recheck owner funds and edit the existing entry.";
  if (/already_reversed|already_corrected|contribution_changed|sources_changed|idempotency/.test(message))
    return "This payment changed. Recheck owner funds before editing it.";
  if (/dependent_owner_cash|insufficient|underfund|held_cash|cash_reserv/.test(message))
    return "A later payment uses these funds. The original is unchanged. Check that payment before changing the funds.";
  if (/closed|month_locked/.test(message)) return "This month is closed. Ask a finance admin to review it.";
  if (/in_future/.test(message)) return "Choose the actual payment date, today or earlier.";
  if (/owner_mismatch|owner_roster|not_in_effective_roster/.test(message)) return "Check who owned the property on this date.";
  if (/unit_mismatch/.test(message)) return "Choose a unit at this property.";
  if (/step_up_required/.test(message)) return "Confirm your sign-in by email and try again.";
  if (/forbidden|permission/.test(message)) return denied;
  return uncertain;
}

export async function saveOwnerFunding(data: FormData) {
  const parsed = input.safeParse(financialFormValues(data));
  if (!parsed.success) return fail("Check the amount, date and note.");
  const v = parsed.data;
  const context = v.mode === "edit" ? await requireFinanceCorrectionContext() : await requireFinanceOperationContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.capabilities.canOperateFinance ||
    (v.mode === "edit" && !context.capabilities.canCorrectFinance)) return fail(denied);
  const client = await createSupabaseServerClient(data);
  const shared = {
    p_organization_id: context.organizationId, p_property_id: v.propertyId, p_owner_person_id: v.ownerPersonId,
    p_event_date: v.date, p_amount: Number(v.amount), p_idempotency_key: v.idempotencyKey,
  };
  if (v.mode === "edit") {
    if (v.originalDate === v.date && v.originalAmount === v.amount) return fail("Change the amount or date first.");
    const { data: result, error } = await client.rpc("correct_owner_contribution_for_review", {
      ...shared, p_cash_event_id: v.originalId, p_expected_event_date: v.originalDate,
      p_expected_amount: Number(v.originalAmount), p_reason: v.reason,
    });
    if (error) return fail(explain(error.message));
    const receipt = correction.safeParse(result);
    if (!receipt.success || receipt.data.originalId !== v.originalId || receipt.data.newDate !== v.date ||
      receipt.data.newAmount !== Number(v.amount) ||
      new Set([receipt.data.originalId, receipt.data.replacementId, receipt.data.reversalId]).size !== 3) return fail(uncertain);
  } else {
    const { data: result, error } = await client.rpc("record_owner_contribution_checked", {
      ...shared, p_currency: "USD", p_unit_id: v.unitId || undefined,
      p_reason: v.reason && v.reason.length < 3 ? "Owner funds · " + v.reason : v.reason || "Money received from owner",
    });
    if (error) return fail(explain(error.message));
    if (!z.object({ owner_cash_event_id: z.uuid() }).safeParse(result).success) return fail(uncertain);
  }
  revalidatePath(`/properties/${v.propertyId}`, "layout");
  for (const path of ["/balances", "/reports", "/finance", "/ledger"]) revalidatePath(path);
  return { status: "success" as const,
    message: `Owner funds ${v.mode === "edit" ? "updated" : "added"} · $${v.amount} received ${formatDate(v.date)}.` };
}
