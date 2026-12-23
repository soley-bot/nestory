import { createSupabaseServerClient } from "@/lib/db/server";
import type { LeaseMonthlyExtras } from "@/features/leases/lease.types";

export async function getLeaseMonthlyExtras(
  organizationId: string,
  leaseId: string,
): Promise<LeaseMonthlyExtras | undefined> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("leases")
    .select("monthly_parking_amount,minimum_management_fee")
    .eq("organization_id", organizationId)
    .eq("id", leaseId)
    .maybeSingle();
  if (error || !data) return undefined;
  return {
    minimumManagementFee: data.minimum_management_fee === null ? null : Number(data.minimum_management_fee),
    monthlyParkingAmount: data.monthly_parking_amount === null ? null : Number(data.monthly_parking_amount),
  };
}
