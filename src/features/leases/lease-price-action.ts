"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { isPrivilegedStepUpRequiredError, privilegedStepUpRequiredActionMessage } from "@/lib/auth/privileged-step-up-error";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financeErrorMessage, type FinanceErrorRule } from "@/lib/finance/finance-error-message";
import { postgresUuid } from "@/lib/validation/postgres-uuid";
import { parseIdempotencyKey } from "@/features/leases/lease-action-input";
import { splitLeasePrice } from "@/features/leases/lease-price";

const money = (message: string) => z.string().trim().regex(/^\d{1,6}(?:\.\d{1,2})?$/, message).transform(Number);
const inputSchema = z.object({
  changeRenewal: z.boolean(),
  fromMonth: z.string().regex(/^\d{4}-\d{2}-01$/, "Choose the month the new price starts."),
  leaseId: postgresUuid("Choose a valid lease."),
  parking: z.string().trim().transform((value) => value || "0").pipe(money("Enter the parking with up to two decimal places, or leave it empty.")),
  total: money("Enter the total the tenant pays each month."),
});

export type LeasePriceState = { status?: "error" | "success"; message?: string };

const LEASE_PRICE_RULES: readonly FinanceErrorRule[] = [
  { pattern: /lease_price_below_money_received/, message: "The tenant already paid more than the new price for one of these months. Correct that payment first, or start from a later month." },
  { pattern: /lease_price_parking_already_billed/, message: "One of these months has parking on a bill the tenant already paid. Start from a later month, or correct that payment first." },
  { pattern: /lease_price_month_outside_term|lease_price_month_too_late/, message: "Choose a month inside this lease, no later than next month." },
  { pattern: /lease_price_invalid/, message: "Check the total and the parking. The parking must be less than the total." },
  { pattern: /lease_monthly_extras_active_lease_required/, message: "This lease has ended, so its price cannot change." },
  { sqlStates: ["42501"], message: "You do not have permission to change this price. Ask a finance admin." },
];

export async function changeLeasePriceAction(
  _state: LeasePriceState,
  formData: FormData,
): Promise<LeasePriceState> {
  const context = await requirePermission("leases.change_terms");
  const parsed = inputSchema.safeParse({
    changeRenewal: formData.get("changeRenewal") === "on",
    fromMonth: formData.get("fromMonth") ?? "",
    leaseId: formData.get("leaseId") ?? "",
    parking: formData.get("parking") ?? "",
    total: formData.get("total") ?? "",
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message };
  const price = splitLeasePrice(parsed.data.total, parsed.data.parking);
  if (!price) return { status: "error", message: "The parking must be less than the total." };
  const key = parseIdempotencyKey(String(formData.get("idempotencyKey") ?? ""));
  if (!key.success) return { status: "error", message: "Refresh the form and try again." };

  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("change_lease_price", {
    p_change_renewal: parsed.data.changeRenewal,
    p_from_month: parsed.data.fromMonth,
    p_idempotency_key: key.data,
    p_lease_id: parsed.data.leaseId,
    p_organization_id: context.organizationId,
    p_parking: price.parking,
    p_rent: price.rent,
  });
  if (error) {
    if (isPrivilegedStepUpRequiredError(error)) return { status: "error", message: privilegedStepUpRequiredActionMessage };
    return {
      status: "error",
      message: financeErrorMessage(error, {
        fallback: "Nothing was saved. Refresh the lease and try again.",
        rules: LEASE_PRICE_RULES,
        where: "changeLeasePrice",
      }),
    };
  }
  for (const path of [`/leases/${parsed.data.leaseId}`, "/leases", "/finance", "/rent-income", "/balances", "/reports"]) revalidatePath(path);
  return { status: "success", message: "New price saved. The bills from that month now use it." };
}
