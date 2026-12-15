"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financialWriteError } from "@/lib/finance/financial-write-context";
import { postgresUuid } from "@/lib/validation/postgres-uuid";
import { depositCorrectionErrorMessage } from "./deposit-correction-messages";

export type DepositCorrectionState = { status?: "error" | "success"; message?: string };

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
const moneySchema = z.string().trim()
  .regex(/^\d{1,12}(?:\.\d{1,2})?$/, "Enter the amount, for example 500 or 500.50.")
  .transform(Number)
  .refine((value) => value > 0, "Enter an amount more than 0.");
const baseSchema = z.object({
  eventId: postgresUuid("Refresh the page and try again."),
  idempotencyKey: z.string().trim().min(8).max(200),
  reason: z.string().trim().min(2, "Choose a reason first.").max(150, "Keep the reason under 150 letters."),
});
const fixSchema = baseSchema.extend({
  eventType: z.enum(["received", "retained", "refunded"], { message: "Choose what happened." }),
  eventDate: dateSchema,
  amount: moneySchema,
  reference: z.string().trim().max(200, "Keep the note under 200 letters."),
  liabilityAccountId: postgresUuid("Choose the deposit account."),
});

function read(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/** Remove one deposit entry: cancel it on its own date, with a reason. */
export async function removeLeaseDepositEventAction(
  _state: DepositCorrectionState, formData: FormData,
): Promise<DepositCorrectionState> {
  const context = await requirePermission("leases.change_terms");
  const parsed = baseSchema.safeParse({
    eventId: read(formData, "eventId"),
    idempotencyKey: read(formData, "idempotencyKey"),
    reason: read(formData, "reason"),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("correct_lease_deposit_event", {
    p_organization_id: context.organizationId,
    p_event_id: parsed.data.eventId,
    p_reason: parsed.data.reason,
    // A removal carries no new entry. The generated types do not mark these nullable.
    p_new_event_type: null as unknown as string,
    p_new_event_date: null as unknown as string,
    p_new_amount: null as unknown as number,
    p_new_reference: null as unknown as string,
    p_liability_account_id: null as unknown as string,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return { status: "error", message: financialWriteError(error.message) ?? depositCorrectionErrorMessage(error) };
  revalidateDepositPaths();
  return { status: "success", message: "Deposit entry removed. The history keeps a record of it." };
}

/** Fix one deposit entry: cancel it on its own date and save the corrected entry in one step. */
export async function fixLeaseDepositEventAction(
  _state: DepositCorrectionState, formData: FormData,
): Promise<DepositCorrectionState> {
  const context = await requirePermission("leases.change_terms");
  const parsed = fixSchema.safeParse({
    amount: read(formData, "amount"),
    eventDate: read(formData, "eventDate"),
    eventId: read(formData, "eventId"),
    eventType: read(formData, "eventType"),
    idempotencyKey: read(formData, "idempotencyKey"),
    liabilityAccountId: read(formData, "liabilityAccountId"),
    reason: read(formData, "reason"),
    reference: read(formData, "reference"),
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("correct_lease_deposit_event", {
    p_organization_id: context.organizationId,
    p_event_id: parsed.data.eventId,
    p_reason: parsed.data.reason,
    p_new_event_type: parsed.data.eventType,
    p_new_event_date: parsed.data.eventDate,
    p_new_amount: parsed.data.amount,
    p_new_reference: parsed.data.reference,
    p_liability_account_id: parsed.data.liabilityAccountId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return { status: "error", message: financialWriteError(error.message) ?? depositCorrectionErrorMessage(error) };
  revalidateDepositPaths();
  return { status: "success", message: "Deposit entry fixed." };
}

function revalidateDepositPaths() {
  revalidatePath("/leases");
  revalidatePath("/overview");
  revalidatePath("/ledger");
  revalidatePath("/timeline");
}
