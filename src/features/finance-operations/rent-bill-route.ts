import { z } from "zod";
import { financialWriteError } from "@/lib/finance/financial-write-context";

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

export function rentBillRouteError(message: string) {
  const sessionError = financialWriteError(message);
  if (sessionError) return sessionError;
  if (/privileged_email_step_up_required/.test(message)) return "Verify your email before changing this rent bill.";
  if (/rent_bill_route_already_collected/.test(message)) return "Money is already recorded on this bill. Reverse it first, then change who collects.";
  if (/rent_bill_route_month_closed|closed|month_locked|month is locked/i.test(message)) return "This month is closed. Reopen it before changing this rent bill.";
  if (/rent_bill_route_not_correctable/.test(message)) return "This bill cannot be changed. It is void or is not a lease rent bill.";
  if (/forbidden|permission|not authorized/i.test(message)) return "You do not have permission to change this rent bill.";
  if (/idempotency|sources_changed|serialization/i.test(message)) return "The rent bill changed while you were working. Refresh and try again.";
  return "The change could not be confirmed. Refresh the rent bill to check it.";
}
