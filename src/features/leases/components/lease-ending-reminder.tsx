import Link from "next/link";
import { StatusNotice } from "@/components/ui/status-notice";
import { getLeasesNeedingRenewal, type LeaseEnding } from "@/features/leases/data/lease-endings";
import { getBusinessDateValue } from "@/lib/dates/business-date";
import { formatDate } from "@/lib/dates/format";

export async function LeaseEndingReminder({
  organizationId,
  propertyId,
}: {
  organizationId: string;
  propertyId?: string;
}) {
  const leases = await getLeasesNeedingRenewal(organizationId, propertyId);
  return <LeaseEndingNotice leases={leases} today={getBusinessDateValue()} />;
}

export function LeaseEndingNotice({ leases, today }: { leases: LeaseEnding[]; today: string }) {
  if (leases.length === 0) return null;
  return (
    <div className="workspace-gutter-x pt-3">
      <StatusNotice
        message={
          <>
            <p>
              Renew the lease, or record the move-out. Without a renewal, no rent bill is made
              after the end date.
            </p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {leases.map((lease) => (
                <li key={lease.leaseId}>
                  <Link className="font-medium text-foreground underline underline-offset-4" href={`/leases/${lease.leaseId}`}>
                    {lease.unitLabel}
                  </Link>{" "}
                  {lease.endDate < today ? "ended" : "ends"} {formatDate(lease.endDate)}
                </li>
              ))}
            </ul>
          </>
        }
        title={leases.length === 1 ? "1 lease needs a decision" : `${leases.length} leases need a decision`}
        tone="blocked"
      />
    </div>
  );
}
