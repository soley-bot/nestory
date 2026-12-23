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

export async function getLeasesNeedingRenewal(organizationId: string, propertyId?: string) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("leases")
    .select("id,units(unit_number),lease_terms(archived_at,end_date,status)")
    .eq("organization_id", organizationId)
    .in("status", ["active", "notice_given"])
    .is("archived_at", null);
  if (propertyId) query = query.eq("property_id", propertyId);
  const { data, error } = await query;
  // A reminder must never stop the rent page from opening.
  if (error) return [];
  return leasesNeedingRenewal(data as unknown as LeaseRow[], getBusinessDateValue());
}
