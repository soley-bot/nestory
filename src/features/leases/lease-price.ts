import type { LeaseTermContext } from "@/features/leases/lease.types";

const MONTHS_BACK = 11;

/** Splits the monthly total into rent and parking, in whole cents. */
export function splitLeasePrice(total: number, parking: number) {
  const rentCents = Math.round(total * 100) - Math.round(parking * 100);
  return rentCents > 0 && parking >= 0 ? { parking: Math.round(parking * 100) / 100, rent: rentCents / 100 } : null;
}

/** Months a new price can start from, newest first: next month back to the start of the lease. */
export function getLeasePriceMonths(
  terms: Pick<LeaseTermContext, "endDate" | "startDate" | "status">[],
  businessDate: string,
  closedMonths: readonly string[] = [],
) {
  const active = terms.find((term) => term.status === "active");
  if (!active) return [];
  const firstDay = terms
    .filter((term) => term.status === "active" || term.status === "expired")
    .map((term) => term.startDate)
    .sort()[0]!;
  const [year, month] = businessDate.split("-").map(Number);
  return Array.from({ length: MONTHS_BACK + 2 }, (_, index) =>
    new Date(Date.UTC(year!, month! - index, 1)).toISOString().slice(0, 10),
  ).filter((day) =>
    day >= firstDay
    && (active.endDate === "infinity" || day <= active.endDate)
    && !closedMonths.includes(day.slice(0, 7)),
  );
}
