import { z } from "zod";
import type { DepositStatementFinance } from "./deposit-statement-detail-adapter";

const identity = z.object({
  organizationId: z.uuid(), propertyId: z.uuid(), ownerPersonId: z.uuid(),
  depositEventId: z.uuid(), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
type Request = z.infer<typeof identity>;
export type RetainedDepositStatementClient = {
  rpc(name: "get_retained_deposit_owner_credit_statement_source", args: {
    p_organization_id: string; p_property_id: string; p_owner_person_id: string;
    p_deposit_event_id: string; p_source_fingerprint: string;
  }): PromiseLike<{ data: unknown; error: unknown }>;
};

// Display only: the checked reader resolves immutable credit evidence and never
// changes the frozen statement figures or infers a unit from property ownership.
export async function retainedDepositStatementDetail(client: RetainedDepositStatementClient, request: Request, finance: DepositStatementFinance) {
  request = identity.parse(request);
  if (!finance.properties.some(p => p.id === request.propertyId)) throw new Error("Retained deposit statement property is unavailable.");
  const result = await client.rpc("get_retained_deposit_owner_credit_statement_source", {
    p_organization_id: request.organizationId, p_property_id: request.propertyId,
    p_owner_person_id: request.ownerPersonId, p_deposit_event_id: request.depositEventId,
    p_source_fingerprint: request.sourceFingerprint,
  });
  if (result.error) throw new Error("Retained deposit statement source is unavailable.");
  const packet = identity.extend({ unitId: z.uuid().nullable() }).strict().parse(result.data);
  for (const key of Object.keys(request) as (keyof Request)[]) {
    if (packet[key] !== request[key]) throw new Error("Retained deposit statement source mismatch.");
  }
  const unit = finance.units.find(u => u.id === packet.unitId && u.property_id === packet.propertyId);
  if (packet.unitId !== null && !unit?.unit_number) throw new Error("Retained deposit statement unit is unavailable.");
  return { unit: unit?.unit_number ?? "Property-level", unitId: packet.unitId, name: "", category: "Retained Deposit Credit" };
}
