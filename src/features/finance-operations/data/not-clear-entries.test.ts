import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));

import { getNotClearEntries } from "./not-clear-entries";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

describe("Not clear review entries", () => {
  it("offers move-out correction only on a Pilot lifecycle question with a unit", async () => {
    const row = { amount: null, booked_date: "2026-10-04", day_unknown: false, entry_label: "Move-out question", id: "flag", note: "Confirm", open_id: null, property_id: "property", property_label: "Property", source_type: "lease_lifecycle_event", unit_label: "Unit 12" };
    rpc.mockResolvedValue({ error: null, data: [row, { ...row, unit_label: null }, { ...row, source_type: "tenant_invoice_line" }] });
    expect((await getNotClearEntries(PILOT_ORGANIZATION_ID)).map(entry => entry.canCorrectMoveOut)).toEqual([true, false, false]);
    expect((await getNotClearEntries("another")).some(entry => entry.canCorrectMoveOut)).toBe(false);
  });
  it("offers owner credit only for a dated, positive retained deposit in Pilot", async () => {
    const kept = {
      amount: 450, booked_date: "2026-11-10", day_unknown: false, entry_label: "Deposit kept",
      id: "flag", note: "Verify", open_id: null, property_id: "property", property_label: "Property",
      source_type: "lease_deposit_event", unit_label: "Unit",
    };
    rpc.mockResolvedValue({ error: null, data: [
      kept, { ...kept, entry_label: "Deposit received" }, { ...kept, day_unknown: true },
      { ...kept, amount: null }, { ...kept, source_type: "owner_profile_question" },
    ] });
    expect((await getNotClearEntries(PILOT_ORGANIZATION_ID)).map((entry) => entry.canApplyRetainedDeposit))
      .toEqual([true, false, false, false, false]);
    expect((await getNotClearEntries("another")).some((entry) => entry.canApplyRetainedDeposit)).toBe(false);
  });

  it("keeps historical and owner profile questions with no payable amount or Fix link", async () => {
    const sourceTypes = ["tenant_invoice_line", "tenant_invoice_correction", "lease_lifecycle_event", "owner_profile_question"];
    rpc.mockResolvedValue({ error: null, data: sourceTypes.map((source_type, index) => ({
      amount: index === 0 ? 500 : null,
      booked_date: "2026-10-01",
      day_unknown: false,
      entry_label: source_type === "owner_profile_question" ? "Owner details question" : `Historical item ${index}`,
      id: `flag-${index}`,
      note: "Verify source",
      open_id: index === 0 ? "unexpected-open-id" : null,
      property_id: "property",
      property_label: "Property",
      source_type,
      unit_label: null,
    })) });

    const entries = await getNotClearEntries("org");
    expect(entries.map((entry) => entry.sourceType)).toEqual(sourceTypes);
    expect(entries.map((entry) => entry.amount)).toEqual([null, null, null, null]);
    expect(entries.map((entry) => entry.fixHref)).toEqual([null, null, null, null]);
    expect(entries[3].entryLabel).toBe("Owner details question");
  });
});
