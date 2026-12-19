import { describe, expect, it } from "vitest";
import { reviewTiming, type TimingCharge, type TimingReceipt } from "./payment-timing";

const charge = (id: string, amount: number, date = "2026-10-02"): TimingCharge =>
  ({ id, lineId: id, label: "Repairs", amount, date, kind: "expense" });
const receipt: TimingReceipt = { invoiceId: "one", date: "2026-10-01", amount: 50000, kind: "rent", assigned: true };

describe("Owner funds and deductions", () => {
  it("keeps saved contributions available for review without counting them again as available cash", () => {
    const funding = { canAdd: true, canEdit: false, units: [], entries: [
      { id: "fund", date: "2026-10-01", amount: 10000, unitId: null, reference: null },
    ] };
    const result = reviewTiming({ charges: [charge("a", 15000)], cashByDate: { "2026-10-02": 10000 }, receipts: [], funding });
    expect(result.first?.gap).toBe(5000);
    expect(result.funding).toEqual(funding);
  });
  it("does not add an existing rent payment a second time, even after part was spent", () => {
    const facts = { charges: [charge("a", 10000), charge("b", 3000), charge("c", 1500)],
      cashByDate: { "2026-10-02": 0 }, receipts: [receipt, { ...receipt, invoiceId: "two", kind: "other" as const, assigned: false }] };
    expect(reviewTiming(facts).first).toMatchObject({ gap: 14500, total: 14500 });
    expect(reviewTiming(facts).unassigned.map(x => x.invoiceId)).toEqual(["two"]);
    expect(reviewTiming({ ...facts, cashByDate: { "2026-10-02": 50000 } }).first).toBeUndefined();
  });
  it("groups by day, includes earlier deductions exactly once and never borrows a later receipt", () => {
    const result = reviewTiming({
      charges: [charge("3", 83700, "2026-10-05"), charge("1", 8000), charge("2", 9300), charge("4", 6000, "2026-10-06")],
      cashByDate: { "2026-10-02": 0, "2026-10-05": 0, "2026-10-06": 60000 },
      receipts: [{ ...receipt, date: "2026-10-06", amount: 60000 }],
    });
    expect(result.first?.date).toBe("2026-10-02");
    expect(result.dates.map(d => d.gap)).toEqual([17300, 101000, 47000]);
    expect(result.sameDayRent[0]?.date).toBe("2026-10-06");
  });
  it("keeps two real same-day receipts on different bills separate", () => {
    const receipts = ["oct", "nov"].map(invoiceId => ({ ...receipt, invoiceId, date: "2026-11-19", amount: 42500, assigned: false }));
    expect(reviewTiming({ charges: [], receipts, cashByDate: {} }).unassigned).toEqual(receipts);
  });
  it("refuses repeated deductions or incomplete balances", () => {
    const one = charge("a", 1);
    expect(() => reviewTiming({ charges: [one, one], receipts: [], cashByDate: { "2026-10-02": 500 } })).toThrow();
    expect(() => reviewTiming({ charges: [one], receipts: [], cashByDate: {} })).toThrow();
  });
});
