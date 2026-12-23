"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { FinanceOperationsActionState } from "@/features/finance-operations/finance-operations.types";
import { requireFinanceContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";

const clearSchema = z.object({
  actualDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  flagId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
});

/** Marks a "Not clear" entry as clear, optionally saving the real day. */
export async function clearNotClearEntryAction(
  _state: FinanceOperationsActionState,
  formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = clearSchema.safeParse({
    actualDate: formData.get("actualDate") ?? "",
    flagId: formData.get("flagId"),
  });
  if (!parsed.success) return { message: "Choose a day in the same month.", status: "error" };
  const context = await requireFinanceContext();
  const client = await createSupabaseServerClient();
  const { error } = await client.rpc("clear_finance_entry_flag", {
    p_actual_date: (parsed.data.actualDate || null) as string,
    p_flag_id: parsed.data.flagId,
    p_organization_id: context.organizationId,
  });
  if (error) {
    return {
      message: error.message.includes("same month")
        ? "The day must be in the same month. To move it to another month, use Fix."
        : error.code === "42501"
          ? "You can't change this entry. Ask your manager."
          : "We could not save this. Try again.",
      status: "error",
    };
  }
  revalidatePath("/finance");
  revalidatePath("/today");
  revalidatePath("/balances", "layout");
  return {
    message: parsed.data.actualDate ? "Day saved. The entry is clear now." : "Marked as clear.",
    status: "success",
  };
}
