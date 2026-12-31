import { formatLeaseMonth } from "@/lib/dates/format";

export type OwnerStatementMonth = {
  carriedForwardCount: number;
  closingBalance: number;
  costs: number;
  /** An earlier month with entries that is not published yet, as YYYY-MM. */
  earlierOpenMonth: string | null;
  entryCount: number;
  managementFee: number;
  notClearCount: number;
  openingBalance: number;
  otherChanges: number;
  ownerName: string;
  ownerPersonId: string;
  /** Paid to the owner after this month ended. */
  paidLater: number;
  paidToOwner: number;
  propertyId: string;
  propertyLabel: string;
  published: boolean;
  /** Rent and parking the company received. */
  rentCollected: number;
  rentPaidToOwner: number;
  unitLabel: string | null;
};

export type OwnerStatementStatus = {
  label: "Not ready" | "Ready to check" | "Ready to pay" | "Paid" | "Nothing to pay";
  reason: string;
  tone: "neutral" | "success" | "warning" | "accent";
};

/** What staff do next for one owner and month. The first thing in the way wins. */
export function ownerStatementStatus(row: OwnerStatementMonth, month: string, currentMonth: string): OwnerStatementStatus {
  if (row.published) {
    if (stillToPay(row) > 0) return { label: "Ready to pay", reason: "The statement is published. Pay the owner.", tone: "accent" };
    if (row.paidToOwner > 0 || row.paidLater > 0) return { label: "Paid", reason: "The owner has been paid.", tone: "success" };
    return { label: "Nothing to pay", reason: "The statement is published and no money is due to the owner.", tone: "neutral" };
  }
  if (row.notClearCount > 0) {
    return {
      label: "Not ready",
      reason: row.notClearCount === 1 ? "1 entry is marked Not clear. Check it first." : `${row.notClearCount} entries are marked Not clear. Check them first.`,
      tone: "warning",
    };
  }
  if (month >= currentMonth) return { label: "Not ready", reason: "This month has not ended yet.", tone: "neutral" };
  if (row.earlierOpenMonth) {
    return { label: "Not ready", reason: `Publish ${formatLeaseMonth(row.earlierOpenMonth, "long")} first.`, tone: "neutral" };
  }
  return { label: "Ready to check", reason: "Check the entries, then publish the statement.", tone: "accent" };
}

/** What is left of the month's balance after payments made since. */
export function stillToPay(row: OwnerStatementMonth) {
  return Math.max(0, Math.round((row.closingBalance - row.paidLater) * 100) / 100);
}

const moveLabels: Record<string, string> = {
  balance_adjustment: "Balance adjustment",
  cost: "Cost",
  deposit_credited_to_owner: "Deposit kept for the owner",
  deposit_used_for_rent: "Rent paid from the deposit",
  management_fee: "Management fee",
  moved_between_owners: "Moved between owners",
  owner_added_money: "Owner added money",
  owner_paid_bill: "Paid by the owner",
  owner_repaid: "Repaid to the owner",
  paid_to_owner: "Paid to the owner",
  parking_paid_to_owner: "Parking paid straight to the owner",
  parking_received: "Parking received",
  rent_paid_to_owner: "Rent paid straight to the owner",
  rent_received: "Rent received",
  starting_balance: "Starting balance",
};

export function moneyMoveLabel(kind: string, corrects: boolean) {
  const label = moveLabels[kind] ?? "Other entry";
  return corrects && kind !== "starting_balance" ? `${label} (correction)` : label;
}
