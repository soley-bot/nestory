"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceOperationContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { financialWriteError } from "@/lib/finance/financial-write-context";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
});
const input = z.object({ flagId: z.string().uuid(), expectedDate: date, newDate: date,
  reason: z.string().trim().min(8).max(500) }).refine(value => value.newDate < value.expectedDate);

export async function correctPreopeningMoveOut(values: { flagId: string; expectedDate: string; newDate: string; reason: string }, formData: FormData): Promise<{ status: "success" | "error"; message: string }> {
  const parsed = input.safeParse(values);
  if (!parsed.success) return { status: "error", message: "Choose an earlier move-out date and explain the correction in at least 8 characters." };
  const context = await requireFinanceOperationContext();
  if (context.organizationId !== PILOT_ORGANIZATION_ID || !context.permissionKeys.has("leases.close")
      || !context.permissionKeys.has("leases.change_terms") || !context.permissionKeys.has("finance.correct_records")) {
    return { status: "error", message: "You cannot correct this move-out date." };
  }
  const client = await createSupabaseServerClient(formData);
  const { error, data } = await client.rpc("correct_preopening_move_out", {
    p_organization_id: context.organizationId, p_flag_id: parsed.data.flagId,
    p_expected_date: parsed.data.expectedDate, p_new_date: parsed.data.newDate, p_reason: parsed.data.reason,
  });
  if (error) return { status: "error", message: financialWriteError(error.message) ?? (
    error.code === "40001" ? "The lease changed. Refresh and review the dates again."
      : error.code === "55000" ? "This period is protected. Leave the question open for review."
        : "This correction could not be verified. Check the lease history and leave the question open.") };
  if (!z.string().uuid().safeParse(data).success) return { status: "error", message: "The result could not be confirmed. Refresh the lease before trying again." };
  for (const path of ["/finance", "/leases", "/properties", "/units", "/balances", "/reports"]) revalidatePath(path, "layout");
  return { status: "success", message: "Move-out and lease end corrected. The question is clear. Bills and payments are unchanged." };
}
