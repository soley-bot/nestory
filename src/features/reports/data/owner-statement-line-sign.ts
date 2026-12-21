import type { OwnerBalanceComponent } from "@/features/owner-balances/owner-balance.types";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

// The IPS owner statement (presentation version 2) shows the owner's whole balance:
// cash IPS holds for the owner minus what the owner owes IPS. Other statements
// list held cash only.
export function isNetOwnerStatement(model: { organizationId: string; presentationVersion?: 1 | 2 }) {
  return model.organizationId === PILOT_ORGANIZATION_ID && model.presentationVersion === 2;
}

// 1 for cash IPS holds, -1 for what the owner owes IPS (net statements only), 0 for
// lines the statement does not list.
export function ownerStatementLineSign(component: OwnerBalanceComponent | null, net: boolean) {
  if (component === "ips_held_owner_cash") return 1;
  return net && component === "owner_due_to_ips" ? -1 : 0;
}
