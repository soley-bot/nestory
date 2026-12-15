"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { isPrivilegedStepUpRequiredError, privilegedStepUpRequiredActionMessage } from "@/lib/auth/privileged-step-up-error";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { postgresUuid } from "@/lib/validation/postgres-uuid";

const money = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, "Enter a non-negative amount with up to two decimal places.").transform(Number);
const inputSchema = z.object({
  leaseId: postgresUuid("Choose a valid lease."),
  amount: money,
  expectedAmount: money,
  expectedDepositId: z.union([postgresUuid("Refresh the lease and try again."), z.literal("")]),
  reason: z.string().trim().min(8, "Explain why the required deposit is changing.").max(500),
  idempotencyKey: postgresUuid("Refresh the form and try again."),
});

export type DepositRequirementState = { status?: "error" | "success"; message?: string };

// Plain messages for the "Required deposit" form. Checked before the shared catalog.
const DEPOSIT_REQUIREMENT_RULES: readonly FinanceErrorRule[] = [
  { pattern: /deposit_requirement_below_held/, message: "The required deposit cannot be less than the deposit you hold now. Record any agreed refund first, then change it." },
  { pattern: /deposit_requirement_busy/, message: "Someone else is changing this lease. Try saving again in a minute.", retryable: true },
  { pattern: /deposit_requirement_changed|deposit_requirement_active_lease_required/, message: "This lease was changed. Close this form, refresh the lease and try again." },
  { pattern: /deposit_requirement_ambiguous|deposit_requirement_legacy_evidence/, message: "This deposit has old historical records that must be checked first. Ask a finance admin." },
  { sqlStates: ["42501"], message: "You do not have permission to change the required deposit. Ask a finance admin." },
];
const DEPOSIT_REQUIREMENT_FALLBACK = "The required deposit was not changed. Refresh the lease and try again.";

export async function updateDepositRequirementAction(
  _state: DepositRequirementState, formData: FormData,
): Promise<DepositRequirementState> {
  const context = await requirePermission("leases.change_terms");
  const parsed = inputSchema.safeParse(Object.fromEntries(
    Object.keys(inputSchema.shape).map(key => [key, formData.get(key) ?? ""]),
  ));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };
  const input = parsed.data;
  const supabase = await createSupabaseServerClient(formData);
  const { data, error } = await supabase.rpc("update_lease_deposit_requirement", {
    p_organization_id: context.organizationId,
    p_lease_id: input.leaseId,
    p_amount: input.amount,
    p_expected_amount: input.expectedAmount,
    p_expected_deposit_id: input.expectedDepositId || undefined,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) {
    if (isPrivilegedStepUpRequiredError(error)) return { status: "error", message: privilegedStepUpRequiredActionMessage };
    return { status: "error", message: financeErrorMessage(error, { fallback: DEPOSIT_REQUIREMENT_FALLBACK, rules: DEPOSIT_REQUIREMENT_RULES, where: "updateDepositRequirement" }) };
  }
  if (data !== input.leaseId) return { status: "error", message: "The save could not be confirmed. Retry with the same details to check its result." };
  revalidatePath("/leases");
  revalidatePath(`/leases/${input.leaseId}`);
  revalidatePath("/properties/[propertyId]", "layout");
  revalidatePath("/units/[unitId]", "page");
  return { status: "success", message: "Required deposit updated. The held balance is unchanged." };
}
