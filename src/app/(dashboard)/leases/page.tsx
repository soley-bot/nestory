import type { Metadata } from "next";
import { LeaseScreen } from "@/features/leases/components/lease-screen";
import { getLeaseStartPlaces } from "@/features/leases/data/lease-start-places";
import { getLeasesScreenData } from "@/features/leases/data/leases";
import { parseLeaseSearchParams } from "@/features/leases/lease.filters";
import { requirePermission } from "@/lib/auth/context";

type LeasesPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LeasesPage({ searchParams }: LeasesPageProps) {
  const context = await requirePermission("leases.view");
  const params = await searchParams;
  const viewQuery = parseLeaseSearchParams(params);
  const canPrepare = context.permissionKeys.has("leases.prepare");
  const [{ leases, pagination, propertyOptions, unitOptions }, leaseStartPlaces] = await Promise.all([
    getLeasesScreenData(context.organizationId, viewQuery),
    canPrepare && params.action === "create"
      ? getLeaseStartPlaces(context.organizationId)
      : Promise.resolve(undefined),
  ]);
  const initialLeaseId = viewQuery.leaseId ?? undefined;

  return (
    <LeaseScreen
      canAddRental={canPrepare && context.permissionKeys.has("properties.view") && context.permissionKeys.has("leases.activate")}
      canPrepare={canPrepare}
      leaseStartPlaces={leaseStartPlaces}
      key={initialLeaseId ?? "leases"}
      initialLeaseId={initialLeaseId}
      leases={leases}
      pagination={pagination}
      propertyOptions={propertyOptions}
      unitOptions={unitOptions}
      viewQuery={viewQuery}
    />
  );
}

export const metadata: Metadata = { title: "Leases" };
