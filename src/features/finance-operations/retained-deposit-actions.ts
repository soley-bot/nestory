"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { financialWriteError } from "@/lib/finance/financial-write-context";

const flagSchema = z.string().uuid();
const fingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);
const rentSplitSchema = z.object({
  fingerprint: fingerprintSchema,
  rental_month: z.string().regex(/^\d{4}-\d{2}-01$/),
  key_income: z.number().positive().finite(),
  management_fee: z.number().nonnegative().finite(),
  owner_net: z.number().nonnegative().finite(),
}).strict();
const previewSchema = z.object({
  owner_name: z.string().min(1), owner_person_id: z.string().uuid(),
  unit_label: z.string().min(1), amount: z.number().positive(),
  event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.literal("USD"), fingerprint: fingerprintSchema,
  rent_split: rentSplitSchema.optional(),
}).superRefine((value, context) => {
  if (value.rent_split && Math.round(value.rent_split.owner_net * 100) !==
    Math.round((value.amount + value.rent_split.key_income - value.rent_split.management_fee) * 100)) {
    context.addIssue({ code: "custom", message: "Rent split does not balance", path: ["rent_split"] });
  }
});
export type RetainedDepositPreview = z.infer<typeof previewSchema>;
type Result = { status: "error"; message: string } | { status: "success"; preview: RetainedDepositPreview };
type ApplyResult = { status: "error" | "success"; message: string };

async function authorizedOrganization() {
  const context = await requireFinanceOperationContext();
  return context.organizationId === PILOT_ORGANIZATION_ID && context.permissionKeys.has("leases.change_terms")
    ? context.organizationId : null;
}

export async function previewRetainedDepositCredit(flagId: string): Promise<Result> {
  if (!flagSchema.safeParse(flagId).success) return { status: "error", message: "This deposit could not be found. Refresh and try again." };
  const organizationId = await authorizedOrganization();
  if (!organizationId) return { status: "error", message: "You cannot apply this deposit." };
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc("preview_retained_deposit_credit", { p_organization_id: organizationId, p_flag_id: flagId });
  const parsed = previewSchema.safeParse(data);
  if (error?.code === "23505") return { status: "error", message: "Possible duplicate. Check the owner account. If the credit matches, mark this row clear." };
  if (error || !parsed.success) return { status: "error", message: "Leave this open. Check the deposit history and the owner for this date." };
  return { status: "success", preview: parsed.data };
}

export async function applyRetainedDepositCredit(flagId: string, fingerprint: string, formData: FormData): Promise<ApplyResult> {
  if (!flagSchema.safeParse(flagId).success || !fingerprintSchema.safeParse(fingerprint).success) {
    return { status: "error", message: "Refresh and preview this deposit again." };
  }
  const organizationId = await authorizedOrganization();
  if (!organizationId) return { status: "error", message: "You cannot apply this deposit." };
  const client = await createSupabaseServerClient(formData);
  const { error } = await client.rpc("apply_retained_deposit_to_owner", {
    p_organization_id: organizationId, p_flag_id: flagId, p_fingerprint: fingerprint, p_verified: true,
  });
  if (error) return { status: "error", message: financialWriteError(error.message) ?? (error.code === "23505"
    ? "This deposit may already be on the owner statement. Check the statement before retrying."
    : error.code === "40001" ? "The deposit changed. Refresh and preview it again."
    : error.code === "23514" ? "Check the deposit and owner again. Leave the question open."
    : error.code === "55000" ? "This month is closed. Reopen the month first, then try again."
    : "We could not apply this deposit. Refresh and try again.") };
  revalidatePath("/finance");
  revalidatePath("/balances", "layout");
  revalidatePath("/reports", "layout");
  revalidatePath("/leases/[leaseId]", "page");
  for (const path of ["/ledger", "/leases", "/rent-income", "/owner-accounts", "/owner-balances", "/finance/accounts"]) {
    revalidatePath(path);
  }
  revalidatePath("/properties/[propertyId]/finance", "page");
  return { status: "success", message: "Owner credited. The next statement draft will include the credit. No new payment recorded." };
}
