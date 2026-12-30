"use server";
import { z } from "zod";
import { requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financeErrorMessage } from "@/lib/finance/finance-error-message";

export type EarlierPaymentAnswer = "already_paid" | "not_paid_yet";
export type UnpaidOwnerMonth = { month: string; answer: EarlierPaymentAnswer | null };
export type UnpaidOwnerMonthsResult = { months: UnpaidOwnerMonth[] } | { error: string };

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const ownerSchema = z.object({ propertyId: uuid, ownerPersonId: uuid });
const answerSchema = ownerSchema.extend({
  months: z.array(z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)).min(1).max(240),
  answer: z.enum(["already_paid", "not_paid_yet"]),
});

/** Ended months with money for this owner and no recorded payment to them. */
export async function loadUnpaidOwnerMonthsAction(input: z.infer<typeof ownerSchema>): Promise<UnpaidOwnerMonthsResult> {
  const parsed = ownerSchema.safeParse(input);
  if (!parsed.success) return { error: "Choose the owner again." };
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("list_owner_months_without_payment", {
    p_organization_id: context.organizationId,
    p_owner_person_id: parsed.data.ownerPersonId,
    p_property_id: parsed.data.propertyId,
  });
  if (error) return { error: financeErrorMessage(error, { where: "loadUnpaidOwnerMonths" }) };
  return { months: data.map((row) => ({
    month: row.month_start.slice(0, 7),
    answer: row.answer === "already_paid" || row.answer === "not_paid_yet" ? row.answer : null,
  })) };
}

export async function answerEarlierOwnerPaymentAction(input: z.infer<typeof answerSchema>): Promise<{ error?: string }> {
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { error: "Choose an answer again." };
  const context = await requireFinanceOperationContext();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("answer_owner_earlier_payment", {
    p_answer: parsed.data.answer,
    p_months: parsed.data.months.map((month) => `${month}-01`),
    p_organization_id: context.organizationId,
    p_owner_person_id: parsed.data.ownerPersonId,
    p_property_id: parsed.data.propertyId,
  });
  return error ? { error: financeErrorMessage(error, { where: "answerEarlierOwnerPayment" }) } : {};
}
