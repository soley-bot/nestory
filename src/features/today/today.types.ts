import type { NotClearEntry } from "@/features/finance-operations/data/not-clear-entries";

export const TODAY_VIEWS = ["rent", "check", "leases", "deposits"] as const;
export type TodayView = (typeof TODAY_VIEWS)[number];

/** Each list loads on its own, so one failed read never hides the others. */
export type TodayList<T> = { rows: T[]; status: "ready" } | { status: "failed" };

type TodayUnit = {
  propertyLabel: string;
  tenantLabel: string;
  unitLabel: string;
};

export type RentDueRow = TodayUnit & {
  balanceDue: number;
  billedAfterLeaseEnd: boolean;
  dueDate: string;
  invoiceId: string;
  leaseId: string;
  month: string;
  paidToOwner: boolean;
  partlyPaid: boolean;
  totalAmount: number;
};

export type LeaseEndingRow = TodayUnit & { endDate: string; leaseId: string };

export type DepositDueRow = TodayUnit & {
  amount: number;
  depositId: string;
  leaseEnded: boolean;
  leaseId: string;
};

export type TodayData = {
  check: TodayList<NotClearEntry>;
  deposits: TodayList<DepositDueRow>;
  leases: TodayList<LeaseEndingRow>;
  rent: TodayList<RentDueRow>;
};

export function parseTodayView(value: unknown): TodayView {
  return TODAY_VIEWS.find((view) => view === value) ?? "rent";
}
