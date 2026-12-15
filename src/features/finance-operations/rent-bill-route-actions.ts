"use server";
import { financialFormValues } from "@/lib/finance/financial-write-context";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { rentBillRouteError, rentBillRouteSchema } from "./rent-bill-route";
import type { FinanceOperationsActionState } from "./finance-operations.types";

const unconfirmed = "The change could not be confirmed. Refresh the rent bill to check it.";

export async function correctRentBillRouteAction(_state: FinanceOperationsActionState, formData: FormData): Promise<FinanceOperationsActionState> {
  const parsed = rentBillRouteSchema.safeParse(financialFormValues(formData));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const input = parsed.data;
  const context = await requireFinanceCorrectionContext();
  const client = await createSupabaseServerClient(formData);
  try {
    // PostgreSQL resolves the bill's property and enforces authority. The
    // browser's property ID is only used for cache invalidation.
    const result = await client.rpc("correct_unpaid_rent_bill_collection_route", {
      p_organization_id: context.organizationId,
      p_invoice_id: input.invoiceId,
      p_expected_route: input.expectedRoute,
      p_new_route: input.newRoute,
      p_reason: input.reason,
      p_idempotency_key: input.idempotencyKey,
    });
    if (result.error) return { status: "error", message: rentBillRouteError(result.error.message) };
    const valid = z.object({ invoice_id: z.literal(input.invoiceId), collection_route: z.literal(input.newRoute) }).safeParse(result.data).success;
    if (!valid) return { status: "error", message: unconfirmed };
  } catch {
    return { status: "error", message: unconfirmed };
  }
  revalidatePath(`/properties/${input.propertyId}`, "layout");
  for (const path of ["/units", "/finance", "/rent-income", "/balances", "/reports", "/leases"]) revalidatePath(path, "layout");
  return {
    status: "success",
    message: input.newRoute === "through_ips"
      ? "Saved. You can now record the payment on this bill."
      : "Saved. You can now confirm that the owner received this rent.",
  };
}
