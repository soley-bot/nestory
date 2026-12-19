// All amounts are USD cents. This is a review of existing records only.
// The database remains responsible for deciding whether a draft can be saved.
export type TimingScope = {
  propertyId: string;
  ownerPersonId: string;
  monthStart: string;
  expectedGeneration?: number;
};
export type TimingCharge = {
  id: string;
  lineId: string;
  date: string;
  amount: number;
  label: string;
  unit?: string;
  expenseDate?: string;
  canCorrect?: boolean;
  kind: "expense" | "fee";
  leaseId?: string;
};
export type TimingReceipt = {
  invoiceId: string;
  billingMonth?: string;
  date: string;
  amount: number;
  unit?: string;
  kind: "rent" | "other";
  assigned: boolean;
};
export type TimingFunding = {
  canAdd: boolean;
  canEdit: boolean;
  units: { id: string; label: string }[];
  entries: { id: string; date: string; amount: number; unitId: string | null; reference: string | null }[];
};
export type TimingFacts = {
  charges: TimingCharge[];
  receipts: TimingReceipt[];
  cashByDate: Record<string, number>;
  funding?: TimingFunding;
};

export function reviewTiming({ charges, cashByDate, receipts, funding }: TimingFacts) {
  const days = new Map<string, TimingCharge[]>();
  const expenseParts = new Map<string, { count: number; total: number }>();
  const seen = new Set<string>();
  for (const charge of charges) {
    if (seen.has(charge.id) || !Number.isSafeInteger(charge.amount) || charge.amount <= 0) {
      throw new Error("Check the saved deductions again.");
    }
    seen.add(charge.id);
    if (charge.kind === "expense") {
      const bill = expenseParts.get(charge.lineId) ?? { count: 0, total: 0 };
      expenseParts.set(charge.lineId, { count: bill.count + 1, total: bill.total + charge.amount });
    }
    const list = days.get(charge.date) ?? [];
    list.push(charge);
    days.set(charge.date, list);
  }
  // Posted receipts are already included in the available balance. Pending
  // receipts, "Other" charges and deposit custody are never substitutes for it.
  let earlier = 0;
  const dates = [...days.keys()].sort().map(date => {
    const lines = days.get(date)!;
    const total = lines.reduce((sum, line) => sum + line.amount, 0);
    const available = cashByDate[date];
    const pending = total + earlier;
    if (!Number.isSafeInteger(available) || available < 0 || !Number.isSafeInteger(pending)) {
      throw new Error("Check the balance again.");
    }
    const gap = Math.max(0, pending - available);
    const result = { date, available, earlier, lines, total, gap };
    earlier = pending;
    return result;
  });
  const byDate = (a: TimingReceipt, b: TimingReceipt) => a.date.localeCompare(b.date);
  const first = dates.find(day => day.gap > 0);
  const assignedRent = receipts.filter(r => r.assigned && r.kind === "rent").sort(byDate);
  const nextRent = first && assignedRent.find(r => r.date > first.date);
  return {
    funding,
    dates,
    first,
    expenseParts,
    assignedRent,
    unassigned: receipts.filter(r => !r.assigned).sort(byDate),
    sameDayRent: nextRent ? assignedRent.filter(r => r.date === nextRent.date) : [],
  };
}
