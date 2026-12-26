import Link from "next/link";
import { WaitingCostsNotice } from "@/features/owner-balances/components/waiting-costs-notice";
import { getWaitingCosts } from "@/features/owner-balances/waiting-costs";
import { PrepareStatementDraft } from "@/features/owner-close/components/prepare-statement-draft";
import { formatLeaseMonth } from "@/lib/dates/format";
import { createSupabaseServerClient } from "@/lib/db/server";

/** Loads apart from the report, so a slow or failed check never holds back the P&L. */
export async function ProfitLossWaitingCosts({ canPrepareDraft, from, organizationId, propertyId, to, unitId }: {
  canPrepareDraft: boolean; from: string; organizationId: string; propertyId?: string; to: string; unitId?: string;
}) {
  const found = await loadWaitingCosts({ from, organizationId, propertyId, to, unitId }).catch(() => null);
  if (!found?.costs.length) return null;
  const { costs, ownerPersonIds, property } = found;
  // One statement is one month. The next month shows after this one is added.
  const monthStart = `${costs[0]!.date.slice(0, 7)}-01`;
  const month = formatLeaseMonth(monthStart, "long");
  const statementHref = `/balances?${new URLSearchParams({ view: "statements", month: monthStart.slice(0, 7), propertyId: property,
    ...(ownerPersonIds.length === 1 ? { ownerPersonId: ownerPersonIds[0]! } : {}) })}`;
  return (
    <WaitingCostsNotice costs={costs}>
      {canPrepareDraft && ownerPersonIds.length === 1 ? (
        <div className="space-y-1">
          <PrepareStatementDraft
            key={monthStart}
            label={`Add to ${month} owner statement`}
            monthStart={monthStart}
            ownerPersonId={ownerPersonIds[0]!}
            propertyId={property}
            successHref={statementHref}
            successMessage={`Added. Opening the ${month} owner statement.`}
          />
          <p className="text-xs text-muted-foreground">This updates the draft only. Nothing is sent to the owner.</p>
        </div>
      ) : canPrepareDraft ? null : <p>Ask a finance admin to add {costs.length === 1 ? "it" : "them"}.</p>}
      <Link className="inline-block underline underline-offset-2" href={statementHref}>Open {month} owner statement</Link>
    </WaitingCostsNotice>
  );
}

async function loadWaitingCosts({ from, organizationId, propertyId, to, unitId }: {
  from: string; organizationId: string; propertyId?: string; to: string; unitId?: string;
}) {
  const client = await createSupabaseServerClient();
  let property = propertyId;
  if (!property && unitId) {
    const { data } = await client.from("units").select("property_id").eq("organization_id", organizationId).eq("id", unitId).maybeSingle();
    property = data?.property_id;
  }
  if (!property) return null;
  const costs = await getWaitingCosts(client, { from, organizationId, propertyId: property, to, unitId });
  if (!costs.length) return null;
  const { data: owners } = await client.from("property_owners").select("person_id")
    .eq("organization_id", organizationId).eq("property_id", property)
    .lte("started_on", costs[0]!.date).or(`ended_on.is.null,ended_on.gte.${costs[0]!.date}`);
  return { costs, ownerPersonIds: [...new Set((owners ?? []).map(owner => owner.person_id))], property };
}
