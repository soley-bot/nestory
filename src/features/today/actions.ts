"use server";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { isTenantPaymentReceivingAccount } from "@/features/finance-accounts/finance-account-selection";
import { getLeasePaymentResolutionData } from "@/features/finance-operations/data/finance-operations";
import type { LeasePaymentResolutionData } from "@/features/finance-operations/finance-operations.types";
import { requireFinanceOperationContext } from "@/lib/auth/context";

const paymentSchema = z.object({ invoiceId: z.guid(), leaseId: z.guid() });

export type TodayPayment =
  | { payment: LeasePaymentResolutionData; status: "ready" }
  | { message: string; status: "error" };

/** Reads one bill, fresh, for the payment form. Saving stays with the existing payment actions. */
export async function loadTodayPaymentAction(input: { invoiceId: string; leaseId: string }): Promise<TodayPayment> {
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { message: "This bill could not be opened.", status: "error" };
  const context = await requireFinanceOperationContext();
  try {
    const payment = await getLeasePaymentResolutionData({
      ...parsed.data,
      operationalTimezone: context.operationalTimezone,
      organizationId: context.organizationId,
    });
    if (!payment) return { message: "This bill is not available any more. Reload the page.", status: "error" };
    if (payment.invoice.balanceDue <= 0) return { message: "This bill is already paid. Reload the page.", status: "error" };
    if (payment.invoice.collectionRoute === "through_ips" &&
        !payment.payFromAccounts.some((account) => isTenantPaymentReceivingAccount(account, payment.invoice.propertyId))) {
      return { message: "There is no account to receive this payment. Ask a finance admin.", status: "error" };
    }
    return { payment, status: "ready" };
  } catch (error) {
    unstable_rethrow(error);
    return { message: "The payment form didn't open. Try again.", status: "error" };
  }
}
