"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwnerStatementPublicationContext } from "@/lib/auth/context";
import { formatLeaseMonth } from "@/lib/dates/format";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financialFormValues } from "@/lib/finance/financial-write-context";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

export type PublishOwnerMonthState = { message?: string; status: "idle" | "error" | "success" };

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Refresh the page and try again.");
const publishSchema = z.object({
  closingBalance: z.string().regex(/^-?\d{1,12}\.\d{2}$/, "Refresh the page and try again."),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Refresh the page and try again."),
  ownerPersonId: uuid,
  propertyId: uuid,
});

const RULES: readonly FinanceErrorRule[] = [
  { pattern: /owner_month_changed/, message: "The balance changed since you opened this page. Refresh the page, check the entries, then publish." },
  { pattern: /owner_month_not_clear/, message: "Some entries are marked Not clear. Check them first, then publish." },
  { pattern: /owner_month_earlier_open/, message: "An earlier month is not published yet. Publish that month first." },
  { pattern: /owner_month_later_published/, message: "A later month is already published. This month cannot be published any more." },
  { pattern: /owner_month_not_ended/, message: "This month has not ended yet. Publish it next month." },
  { pattern: /owner_month_publish_forbidden/, message: "Only an admin can publish an owner statement." },
  { pattern: /privileged_email_step_up_required/, message: "Check your email to confirm it is you, then try again." },
];

export async function publishOwnerMonthAction(_previous: PublishOwnerMonthState, formData: FormData): Promise<PublishOwnerMonthState> {
  const parsed = publishSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { message: parsed.error.issues[0].message, status: "error" };
  const context = await requireOwnerStatementPublicationContext();
  const client = await createSupabaseServerClient(formData);
  const { error } = await client.rpc("publish_owner_month_statement", {
    p_expected_closing: Number(parsed.data.closingBalance),
    p_month: `${parsed.data.month}-01`,
    p_organization_id: context.organizationId,
    p_owner_person_id: parsed.data.ownerPersonId,
    p_property_id: parsed.data.propertyId,
  });
  if (error) {
    return {
      message: financeErrorMessage(error, {
        fallback: "The statement was not published. Refresh the page, then try again.", rules: RULES, where: "publishOwnerMonth",
      }),
      status: "error",
    };
  }
  revalidatePath("/owner-statements");
  return { message: `The ${formatLeaseMonth(parsed.data.month, "long")} statement is published.`, status: "success" };
}
