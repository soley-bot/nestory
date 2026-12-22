"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { financialFormValues, financialWriteError } from "@/lib/finance/financial-write-context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import type { FinanceOperationsActionState } from "./finance-operations.types";

const request = z.strictObject({
  invoiceId: z.uuid(),
  lineId: z.uuid(),
  idempotencyKey: z.uuid(),
});
const unconfirmed = "Refresh this bill to check whether the parking correction was saved.";

export async function removeDuplicateParkingAction(
  _state: FinanceOperationsActionState, formData: FormData,
): Promise<FinanceOperationsActionState> {
  const parsed = request.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: "Reopen the bill and select the duplicate parking charge." };
  const context = await requireFinanceCorrectionContext();
  if (!context.isSuperAdmin || context.organizationId !== PILOT_ORGANIZATION_ID) {
    return { status: "error", message: "Only a Pilot Super Admin can correct a duplicate parking charge." };
  }
  const { invoiceId, lineId, idempotencyKey } = parsed.data;
  const client = await createSupabaseServerClient(formData);
  try {
    const result = await client.rpc("correct_tenant_invoice", {
      p_organization_id: context.organizationId,
      p_invoice_id: invoiceId,
      p_action: "duplicate_parking",
      p_target_invoice_line_id: lineId,
      p_reason: "Duplicate $25 parking charge after the duplicate payment was reversed",
      p_idempotency_key: idempotencyKey,
    });
    if (result.error) {
      return { status: "error", message: financialWriteError(result.error.message) ??
        (result.error.code === "55000" ? "This period is locked. Check the month before correcting the bill."
          : "Pilot could not verify the duplicate charge. Refresh the bill and check the original receipts.") };
    }
    const confirmed = z.object({
      invoice_id: z.literal(invoiceId),
      correction_id: z.uuid(),
      action: z.literal("line_correction"),
      tenant_line_reversal_count: z.literal(1),
      management_fee_reversal_count: z.literal(0),
      owner_invoice_line_reversal_count: z.literal(0),
      owner_allocation_reversal_count: z.literal(0),
    }).safeParse(result.data);
    if (!confirmed.success) return { status: "error", message: unconfirmed };
  } catch {
    return { status: "error", message: unconfirmed };
  }
  for (const path of ["/properties", "/units", "/finance", "/rent-income", "/balances", "/reports"]) {
    revalidatePath(path, "layout");
  }
  return { status: "success", message: "Removed the extra $25 parking charge. The bill is paid in full." };
}
