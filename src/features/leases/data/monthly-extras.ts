import { createSupabaseServerClient } from "@/lib/db/server";
import type { LeaseMonthlyExtras } from "@/features/leases/lease.types";

export async function getLeaseMonthlyExtras(
  organizationId: string,
  leaseId: string,
): Promise<LeaseMonthlyExtras | undefined> {
  const supabase = await createSupabaseServerClient();
  const [{ data, error }, { data: bills }] = await Promise.all([
    supabase
      .from("leases")
      .select("monthly_parking_amount,minimum_management_fee")
      .eq("organization_id", organizationId)
      .eq("id", leaseId)
      .maybeSingle(),
    supabase
      .from("tenant_invoice_balances")
      .select("billing_period_start,total_amount,billing_term_id")
      .eq("organization_id", organizationId)
      .eq("lease_id", leaseId)
      .eq("lifecycle", "issued")
      .not("billing_term_id", "is", null)
      .order("billing_period_start", { ascending: false })
      .limit(24),
  ]);
  if (error || !data) return undefined;
  return {
    bills: (bills ?? []).flatMap((bill) =>
      bill.billing_period_start ? [{ month: bill.billing_period_start, total: Number(bill.total_amount) }] : []),
    minimumManagementFee: data.minimum_management_fee === null ? null : Number(data.minimum_management_fee),
    monthlyParkingAmount: data.monthly_parking_amount === null ? null : Number(data.monthly_parking_amount),
  };
}
