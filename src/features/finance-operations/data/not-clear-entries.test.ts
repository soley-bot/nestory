import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));

import { getNotClearEntries } from "./not-clear-entries";

describe("Not clear review entries", () => {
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
