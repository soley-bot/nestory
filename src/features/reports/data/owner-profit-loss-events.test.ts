import { describe, expect, it } from "vitest";

import {
  iterateOwnerProfitLossEvents,
  normalizeOwnerProfitLossEvent,
} from "@/features/reports/data/owner-profit-loss-events";
import type {
  OwnerProfitLossEventDatabaseRow,
  OwnerProfitLossEventsRpcClient,
} from "@/features/reports/data/owner-profit-loss-events.types";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const propertyId = "11111111-1111-4111-8111-111111111111";
const unitId = "22222222-2222-4222-8222-222222222222";

function row(
  sourceId: string,
  overrides: Partial<OwnerProfitLossEventDatabaseRow> = {},
): OwnerProfitLossEventDatabaseRow {
  return {
    category_code: "rent",
    category_id: null,
    category_label: "Rent",
    category_reporting_group: "rent",
    contract_version: "owner_profit_loss_events.v2",
    currency: "USD",
    cursor_recognized_on: "2026-07-15",
    cursor_source_id: sourceId,
    cursor_source_type: "tenant_invoice_line",
    description: "July rent",
    economic_class: "owner_income",
    event_key: `tenant_invoice_line:${sourceId}`,
    is_reversal: false,
    lease_id: null,
    organization_id: organizationId,
    period_start: "2026-07-01",
    property_id: propertyId,
    recognition_basis: "tenant_invoice_issued",
    recognized_on: "2026-07-15",
    reversal_of_id: null,
    reversal_source_type: null,
    signed_amount: "10.00",
    source_id: sourceId,
    source_parent_id: null,
    source_parent_type: null,
    source_type: "tenant_invoice_line",
    unit_id: unitId,
    ...overrides,
  };
}

function clientWithPages(
  pages: OwnerProfitLossEventDatabaseRow[][],
  calls: Array<Record<string, unknown>> = [],
): OwnerProfitLossEventsRpcClient {
  let index = 0;
  return {
    async rpc(name, args) {
      expect(name).toBe("get_owner_profit_loss_events_page");
      calls.push(args);
      return { data: pages[index++] ?? [], error: null };
    },
  };
}

const scope = {
  currency: "USD" as const,
  organizationId,
  pageSize: 2,
  periodEnd: "2026-07-31",
  periodStart: "2026-07-01",
  propertyId,
};

describe("owner profit and loss recognized-event adapter", () => {
  it("loads verified key credit once across pages and respects the selected unit", async () => {
    const credit = (id: string, unit = unitId) => row(id, {
      source_type: "retained_deposit_owner_credit",
      cursor_source_type: "retained_deposit_owner_credit",
      event_key: `retained_deposit_owner_credit:${id}`,
      category_code: "key_deposit_retained", category_label: "Key deposit retained",
      category_reporting_group: "other", signed_amount: "100.00",
      recognition_basis: "retained_deposit_owner_credit", source_parent_type: "lease_deposit",
      source_parent_id: "55555555-5555-4555-8555-555555555555", unit_id: unit,
    });
    const first = credit("11111111-1111-4111-8111-111111111111");
    const second = credit("33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444");
    const calls: Array<Record<string, unknown>> = [];
    const events = [];
    for await (const event of iterateOwnerProfitLossEvents(clientWithPages([[first], [second], []], calls), { ...scope, unitId })) {
      events.push(event);
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sourceType: "retained_deposit_owner_credit", signedAmountCents: BigInt(10000),
      categoryReportingGroup: "other", unitId,
    });
    expect(calls[1]).toMatchObject({
      p_after_source_type: "retained_deposit_owner_credit", p_after_source_id: first.source_id,
    });
  });
  it("continues after server-capped pages and reads 36,000 exact financial events", async () => {
    const total = 36_000;
    let calls = 0;
    const client: OwnerProfitLossEventsRpcClient = {
      async rpc(_name, args) {
        calls += 1;
        const start = args.p_after_source_id ? Number(args.p_after_source_id.slice(-12)) : 0;
        return {
          error: null,
          data: Array.from({ length: Math.min(137, total - start) }, (_, index) =>
            row(`55555555-5555-4555-8555-${String(start + index + 1).padStart(12, "0")}`, { signed_amount: "0.01" })),
        };
      },
    };
    let count = 0;
    let cents = BigInt(0);
    for await (const event of iterateOwnerProfitLossEvents(client, { ...scope, pageSize: 500 })) {
      count += 1;
      cents += event.signedAmountCents;
    }
    expect(count).toBe(total);
    expect(cents).toBe(BigInt(total));
    expect(calls).toBe(Math.ceil(total / 137) + 1);
  });

  it("rejects missing event data rather than treating it as an empty final page", async () => {
    const iterator = iterateOwnerProfitLossEvents({ rpc: async () => ({ data: null, error: null }) }, scope);
    await expect(iterator.next()).rejects.toThrow();
  });

  it("preserves Finance category identity, current label, and reporting group", () => {
    const sourceId = "55555555-5555-4555-8555-555555555555";
    const databaseRow = Object.assign(row(sourceId), {
      category_code: "custom_grounds_authority",
      category_id: "66666666-6666-4666-8666-666666666666",
      category_label: "Grounds care",
      category_reporting_group: "maintenance",
      contract_version: "owner_profit_loss_events.v2",
    });

    const event = normalizeOwnerProfitLossEvent(databaseRow) as ReturnType<
      typeof normalizeOwnerProfitLossEvent
    > & {
      categoryId: string | null;
      categoryLabel: string;
      categoryReportingGroup: string;
    };

    expect(event).toMatchObject({
      categoryCode: "custom_grounds_authority",
      categoryId: "66666666-6666-4666-8666-666666666666",
      categoryLabel: "Grounds care",
      categoryReportingGroup: "maintenance",
    });
  });

  it("preserves exact signed money and reversal lineage", () => {
    const sourceId = "44444444-4444-4444-8444-444444444444";
    const originalId = "33333333-3333-4333-8333-333333333333";
    const event = normalizeOwnerProfitLossEvent(
      row(sourceId, {
        economic_class: "owner_expense",
        event_key: `management_fee_occurrence:${sourceId}`,
        is_reversal: true,
        recognition_basis: "management_fee_earned_at_invoice_issuance",
        reversal_of_id: originalId,
        reversal_source_type: "management_fee_occurrence",
        signed_amount: "-4.25",
        source_type: "management_fee_occurrence",
        cursor_source_type: "management_fee_occurrence",
      }),
    );

    expect(event.signedAmountCents).toBe(BigInt(-425));
    expect(event.reversalOfId).toBe(originalId);
    expect(event.isReversal).toBe(true);
  });

  it("uses the last unfiltered row as the next cursor", async () => {
    const firstId = "11111111-1111-4111-8111-111111111111";
    const propertyLevelId = "22222222-2222-4222-8222-222222222222";
    const lastId = "33333333-3333-4333-8333-333333333333";
    const calls: Array<Record<string, unknown>> = [];
    const loaded = [];

    for await (const event of iterateOwnerProfitLossEvents(
      clientWithPages(
        [
          [row(firstId), row(propertyLevelId, { unit_id: null })],
          [row(lastId, {
            cursor_recognized_on: "2026-07-16",
            recognized_on: "2026-07-16",
          })],
        ],
        calls,
      ),
      { ...scope, unitId },
    )) {
      loaded.push(event);
    }

    expect(loaded.map((event) => event.sourceId)).toEqual([
      firstId,
      propertyLevelId,
      lastId,
    ]);
    expect(calls[1]).toMatchObject({
      p_after_recognized_on: "2026-07-15",
      p_after_source_id: propertyLevelId,
      p_after_source_type: "tenant_invoice_line",
    });
  });

  it.each([
    [{ ...scope, pageSize: 1_001 }, "page size"],
    [{ ...scope, periodEnd: "2027-08-01" }, "between 1 and 366 days"],
    [{ ...scope, currency: "EUR" as "USD" }, "unsupported currency"],
  ])("rejects invalid bounded scope", async (input, message) => {
    const iterator = iterateOwnerProfitLossEvents(clientWithPages([]), input);
    await expect(iterator.next()).rejects.toThrow(message);
  });

  it("rejects a row outside the requested property", async () => {
    const iterator = iterateOwnerProfitLossEvents(
      clientWithPages([[row("88888888-8888-4888-8888-888888888888", {
        property_id: "99999999-9999-4999-8999-999999999999",
      })]]),
      scope,
    );

    await expect(iterator.next()).rejects.toThrow("outside the requested scope");
  });
});
