"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { isPrivilegedStepUpRequiredError, privilegedStepUpRequiredActionMessage } from "@/lib/auth/privileged-step-up-error";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { postgresUuid } from "@/lib/validation/postgres-uuid";

const optionalMoney = z
  .string()
  .trim()
  .regex(/^(?:\d{1,6}(?:\.\d{1,2})?)?$/, "Enter an amount with up to two decimal places, or leave it empty.")
  .transform((value) => Number(value || 0));
const inputSchema = z.object({
  leaseId: postgresUuid("Choose a valid lease."),
  minimumManagementFee: optionalMoney,
  monthlyParkingAmount: optionalMoney,
});

export type LeaseMonthlyExtrasState = { status?: "error" | "success"; message?: string };

const MONTHLY_EXTRAS_RULES: readonly FinanceErrorRule[] = [
  { pattern: /lease_monthly_extras_active_lease_required/, message: "This lease has ended, so it makes no new bills." },
  { sqlStates: ["42501"], message: "You do not have permission to change this lease. Ask a finance admin." },
];

export async function saveLeaseMonthlyExtrasAction(
  _state: LeaseMonthlyExtrasState,
  formData: FormData,
): Promise<LeaseMonthlyExtrasState> {
  const context = await requirePermission("leases.change_terms");
  const parsed = inputSchema.safeParse({
    leaseId: formData.get("leaseId") ?? "",
    minimumManagementFee: formData.get("minimumManagementFee") ?? "",
    monthlyParkingAmount: formData.get("monthlyParkingAmount") ?? "",
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };

  const supabase = await createSupabaseServerClient(formData);
  const { data, error } = await supabase.rpc("set_lease_monthly_extras", {
    p_lease_id: parsed.data.leaseId,
    p_minimum_management_fee: parsed.data.minimumManagementFee,
    p_monthly_parking_amount: parsed.data.monthlyParkingAmount,
    p_organization_id: context.organizationId,
  });
  if (error) {
    if (isPrivilegedStepUpRequiredError(error)) return { status: "error", message: privilegedStepUpRequiredActionMessage };
    return {
      status: "error",
      message: financeErrorMessage(error, {
        fallback: "Nothing was saved. Refresh the lease and try again.",
        rules: MONTHLY_EXTRAS_RULES,
        where: "saveLeaseMonthlyExtras",
      }),
    };
  }
  if (data !== parsed.data.leaseId) {
    return { status: "error", message: "The save could not be confirmed. Refresh the lease to check it." };
  }
  revalidatePath(`/leases/${parsed.data.leaseId}`);
  return { status: "success", message: "Saved. The next monthly bill will use these amounts." };
}
