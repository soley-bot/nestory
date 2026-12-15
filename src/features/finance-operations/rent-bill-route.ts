import { z } from "zod";
import { financeErrorMessage, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

const route = z.enum(["through_ips", "direct_to_owner"]);

export const rentBillRouteSchema = z.object({
  invoiceId: z.string().uuid("Choose a valid rent bill."),
  propertyId: z.string().uuid("Choose a valid property."),
  expectedRoute: route,
  newRoute: route,
  reason: z.string().trim().min(8, "Enter a reason with at least 8 characters.").max(500),
  idempotencyKey: z.string().min(8).max(120),
}).refine(value => value.expectedRoute !== value.newRoute, "Choose who collected this rent.");

export type RentBillRoute = z.infer<typeof route>;

export function otherRentBillRoute(current: RentBillRoute): RentBillRoute {
  return current === "through_ips" ? "direct_to_owner" : "through_ips";
}

export function rentBillRouteLabel(value: RentBillRoute, collectorLabel: string) {
  return value === "through_ips" ? `Collected by ${collectorLabel}` : "Collected by owner";
}

/** Messages for "Change who collects". They win over the shared finance catalog. */
export const rentBillRouteRules: readonly FinanceErrorRule[] = [
  { pattern: /privileged_email_step_up_required/, message: "Verify your email first, then try again." },
  { pattern: /rent_bill_route_already_collected/, message: "Money is already recorded on this bill. Reverse it first, then change who collects." },
  { pattern: /rent_bill_route_month_closed|closed|month_locked|month is locked/i,
    message: "This month is closed. Ask a finance admin to reopen it before you change this rent bill." },
  { pattern: /rent_bill_route_not_correctable/, message: "This bill cannot be changed. It is void or is not a lease rent bill." },
  { pattern: /forbidden|permission|not authorized/i, message: "You do not have permission to change this rent bill. Ask a finance admin." },
  { pattern: /idempotency|sources_changed|serialization/i, message: "The rent bill changed while you were working. Refresh and try again." },
];

export function rentBillRouteError(error: DatabaseErrorLike) {
  return financeErrorMessage(error, { rules: rentBillRouteRules, where: "correct_unpaid_rent_bill_collection_route" });
}
