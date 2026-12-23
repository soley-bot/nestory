import { unstable_rethrow } from "next/navigation";
import { getBusinessDateValue } from "@/lib/dates/business-date";
import { createSupabaseServerClient } from "@/lib/db/server";

const REMINDER_DAYS = 30;

export type LeaseEnding = {
  endDate: string;
  leaseId: string;
  unitLabel: string;
};

type LeaseRow = {
  id: string;
  units: { unit_number: string } | null;
  lease_terms: { archived_at: string | null; end_date: string; status: string }[];
};

/**
 * Current leases whose last agreed day has passed or is at most 30 days away.
 * A renewal adds a later term, so a renewed lease is not listed.
 */
export function leasesNeedingRenewal(leases: LeaseRow[], today: string): LeaseEnding[] {
  const limit = new Date(`${today}T00:00:00.000Z`);
  limit.setUTCDate(limit.getUTCDate() + REMINDER_DAYS);
  const lastDay = limit.toISOString().slice(0, 10);

  return leases
    .flatMap((lease) => {
      const endDates = lease.lease_terms
        .filter((term) => !term.archived_at && ["active", "upcoming"].includes(term.status))
        .map((term) => term.end_date);
      if (endDates.length === 0 || endDates.includes("infinity")) return [];
      const endDate = endDates.sort().at(-1)!;
      return endDate <= lastDay
        ? [{ endDate, leaseId: lease.id, unitLabel: lease.units?.unit_number ?? "Unit not set" }]
        : [];
    })
    .sort((a, b) => a.endDate.localeCompare(b.endDate) || a.unitLabel.localeCompare(b.unitLabel));
}

export type LateBill = {
  invoiceId: string;
  leaseEndDate: string;
  month: string;
  unitLabel: string;
};

/** Unpaid bills for a month after the lease already ended. */
export async function getBillsAfterLeaseEnd(organizationId: string, propertyId?: string): Promise<LateBill[]> {
  const supabase = await createSupabaseServerClient();
  let leaseQuery = supabase
    .from("leases")
    .select("id,units(unit_number),lease_terms(archived_at,end_date,status)")
    .eq("organization_id", organizationId)
    .in("status", ["ended", "terminated"]);
  if (propertyId) leaseQuery = leaseQuery.eq("property_id", propertyId);
  const leases = await leaseQuery;
  if (leases.error || leases.data.length === 0) return [];
  const invoices = await supabase
    .from("tenant_invoice_balances")
    .select("id,lease_id,billing_period_start")
    .eq("organization_id", organizationId)
    .eq("payment_status", "unpaid")
    .in("lease_id", leases.data.map((lease) => lease.id));
  if (invoices.error) return [];
  return billsAfterLeaseEnd(leases.data as unknown as LeaseRow[], invoices.data);
}

export function billsAfterLeaseEnd(
  leases: LeaseRow[],
  invoices: { billing_period_start: string | null; id: string | null; lease_id: string | null }[],
): LateBill[] {
  return invoices.flatMap((invoice) => {
    const lease = leases.find((row) => row.id === invoice.lease_id);
    const leaseEndDate = lease?.lease_terms
      .filter((term) => !term.archived_at && term.status !== "superseded")
      .map((term) => term.end_date)
      .sort()
      .at(-1);
    return lease && leaseEndDate && invoice.id && invoice.billing_period_start && invoice.billing_period_start > leaseEndDate
      ? [{ invoiceId: invoice.id, leaseEndDate, month: invoice.billing_period_start, unitLabel: lease.units?.unit_number ?? "Unit not set" }]
      : [];
  });
}

export async function getLeasesNeedingRenewal(organizationId: string, propertyId?: string) {
  try {
    return await loadLeasesNeedingRenewal(organizationId, propertyId);
  } catch (error) {
    unstable_rethrow(error);
    // A reminder must never stop the rent page from opening.
    return [];
  }
}

/** Same list, but a failed read is an error instead of an empty list. */
export async function loadLeasesNeedingRenewal(organizationId: string, propertyId?: string) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("leases")
    .select("id,units(unit_number),lease_terms(archived_at,end_date,status)")
    .eq("organization_id", organizationId)
    .in("status", ["active", "notice_given"])
    .is("archived_at", null);
  if (propertyId) query = query.eq("property_id", propertyId);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load leases ending soon: ${error.message}`);
  return leasesNeedingRenewal(data as unknown as LeaseRow[], getBusinessDateValue());
}
