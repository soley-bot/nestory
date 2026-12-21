import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readBoundary: vi.fn(),
  from: vi.fn(),
  requireReadContext: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialReadContext: mocks.readBoundary }));

vi.mock("@/lib/auth/context", () => ({
  requireOwnerBalanceReadContext: mocks.requireReadContext,
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));

import { getOwnerBalanceData } from "@/features/owner-balances/data/owner-balances";

const organizationId = "00000000-0000-4000-8000-000000000001";
const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";
const propertyOwnerId = "00000000-0000-4000-8000-000000000004";
const periodId = "00000000-0000-4000-8000-000000000005";
const blockedPeriodId = "00000000-0000-4000-8000-000000000006";
const sourceId = "00000000-0000-4000-8000-000000000007";
const sourceLineId = "00000000-0000-4000-8000-000000000008";
const allocationId = "00000000-0000-4000-8000-000000000009";
const movementId = "00000000-0000-4000-8000-000000000010";
const reversalSetId = "00000000-0000-4000-8000-000000000011";
const reversalAllocationId = "00000000-0000-4000-8000-000000000012";
const reversalMovementId = "00000000-0000-4000-8000-000000000013";
let readyPeriodInputWatermark = "2026-08-31T00:00:00Z";

describe("authoritative owner balance loader", () => {
  it("checks permission before invoking financial source guards", async () => {
    mocks.requireReadContext.mockRejectedValueOnce(new Error("Not authorized"));
    await expect(getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId })).rejects.toThrow("Not authorized");
    expect(mocks.readBoundary).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not read sources when the financial boundary rejects the request", async () => {
    mocks.readBoundary.mockRejectedValueOnce(new Error("Financial reporting is paused"));
    await expect(getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId })).rejects.toThrow("Financial reporting is paused");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("discards the assembled payload when source revision changes before completion", async () => {
    mocks.readBoundary.mockImplementationOnce(async (_organizationId, read) => {
      await read({ generation: 2 });
      throw new Error("Financial data changed while this report was loading");
    });
    await expect(getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId })).rejects.toThrow("changed while");
    expect(mocks.rpc).toHaveBeenCalled();
  });
  it("tags data with the verified generation and guards the selected month", async () => {
    const result = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId });
    expect(result.financialGeneration).toBe(2);
    expect(mocks.readBoundary).toHaveBeenCalledWith(organizationId, expect.any(Function), "2026-08-01");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readBoundary.mockImplementation(async (_organizationId, read) => read({ generation: 2 }));
    readyPeriodInputWatermark = "2026-08-31T00:00:00Z";
    mocks.requireReadContext.mockResolvedValue({ organizationId });

    const tableResults = {
      owner_cash_events: { data: [], error: null },
      people: {
        data: [{ archived_at: null, display_name: "Nora Owner", id: ownerId }],
        error: null,
      },
      properties: {
        data: [{ archived_at: null, code: "RS-01", id: propertyId, name: "Riverside" }],
        error: null,
      },
      property_owners: {
        data: [{
          archived_at: null,
          ended_on: null,
          id: propertyOwnerId,
          person_id: ownerId,
          property_id: propertyId,
          started_on: "2026-07-01",
        }],
        error: null,
      },
      owner_event_allocation_sets: {
        data: [
          {
            allocation_basis: "effective_roster",
            event_date: "2026-08-10",
            gross_signed_amount: "100.01",
            id: periodId,
            reversal_of_allocation_set_id: null,
            source_fingerprint: "b".repeat(64),
            source_id: sourceId,
            source_line_id: sourceLineId,
            source_type: "tenant_rent_receipt",
          },
          {
            allocation_basis: "effective_roster",
            event_date: "2026-08-20",
            gross_signed_amount: "-100.01",
            id: reversalSetId,
            reversal_of_allocation_set_id: periodId,
            source_fingerprint: "c".repeat(64),
            source_id: sourceId,
            source_line_id: reversalMovementId,
            source_type: "reversal",
          },
        ],
        error: null,
      },
      owner_event_owner_allocations: {
        data: [
          {
            allocated_gross_signed_amount: "100.01",
            allocation_set_id: periodId,
            id: allocationId,
            ownership_percent_snapshot: "100.000",
            ownership_roster_hash: "d".repeat(64),
          },
          {
            allocated_gross_signed_amount: "-100.01",
            allocation_set_id: reversalSetId,
            id: reversalAllocationId,
            ownership_percent_snapshot: "100.000",
            ownership_roster_hash: "d".repeat(64),
          },
        ],
        error: null,
      },
      owner_component_movements: {
        data: [
          {
            component: "ips_held_owner_cash",
            event_date: "2026-08-10",
            id: movementId,
            owner_event_owner_allocation_id: allocationId,
            reversal_of_movement_id: null,
            signed_amount: "100.01",
          },
          {
            component: "ips_held_owner_cash",
            event_date: "2026-08-20",
            id: reversalMovementId,
            owner_event_owner_allocation_id: reversalAllocationId,
            reversal_of_movement_id: movementId,
            signed_amount: "-100.01",
          },
        ],
        error: null,
      },
    };
    mocks.from.mockImplementation((table: keyof typeof tableResults) =>
      query(tableResults[table]),
    );
    mocks.rpc.mockImplementation((name: string) => {
      if (name === "get_owner_account_read_context") {
        return query({ data: { properties: tableResults.properties.data, people: tableResults.people.data, assignments: tableResults.property_owners.data }, error: null });
      }
      if (name === "get_owner_balance_ledger") {
        return query({ data: ledgerRows(), error: null });
      }
      if (name === "get_owner_event_allocation_queue") {
        return query({
          data: [{
            allocation_set_id: null,
            allocation_state: "blocked",
            event_date: "2026-08-15",
            gross_signed_amount: "-100.01",
            remediation_code: "owner_roster_missing",
            remediation_detail: { setup_path: `/properties/${propertyId}` },
            source_id: sourceId,
            source_line_id: sourceLineId,
            source_type: "owner_paid_cost",
          }],
          error: null,
        });
      }
      if (name === "get_owner_balance_source_ledger") {
        return query({ data: sourceLedgerRows(), error: null });
      }
      if (name === "get_owner_available_withdrawal") {
        return query({
          data: {
            as_of_date: "2026-09-30",
            authoritative_held_cash: "900719925474.09",
            available_withdrawal: "900719925374.09",
            committed_reserved: "100.00",
            period_status: "ready",
            status: "available",
          },
          error: null,
        });
      }
      throw new Error(`Unexpected RPC ${name}`);
    });
  });

  describe("statement timeout recovery", () => {
    const scope = { currency: "USD" as const, periodStart: "2026-08-01", periodEnd: "2026-08-01", propertyId, ownerPersonId: ownerId };
    const queueRpc = "get_owner_event_allocation_queue";
    const capacityRpc = "get_owner_available_withdrawal";
    const timeout = { code: "57014", message: "canceling statement due to statement timeout" };
    const callsFor = (name: string) => mocks.rpc.mock.calls.filter(call => call[0] === name);

    function failReads(names: string[], error = timeout, persistent = false) {
      const original = mocks.rpc.getMockImplementation()!;
      const failed = new Set<string>();
      mocks.rpc.mockImplementation((name: string, ...args: unknown[]) => {
        if (names.includes(name) && (persistent || !failed.has(name))) {
          failed.add(name);
          return query({ data: null, error });
        }
        return original(name, ...args);
      });
    }

    it("recovers both timed-out reads once without repeating successful work", async () => {
      failReads([queueRpc, capacityRpc]);
      const result = await getOwnerBalanceData(scope);
      expect(result.queue).toHaveLength(1);
      expect(result.withdrawalCapacity?.availableWithdrawal).toBe("900719925374.09");
      expect(result.financialGeneration).toBe(2);
      for (const name of [queueRpc, capacityRpc]) {
        expect(callsFor(name)).toHaveLength(2);
        expect(callsFor(name)[1]).toEqual(callsFor(name)[0]);
      }
      for (const name of ["get_owner_account_read_context", "get_owner_balance_ledger", "get_owner_balance_source_ledger"]) {
        expect(callsFor(name)).toHaveLength(1);
      }
      expect(mocks.readBoundary).toHaveBeenCalledTimes(1);
      expect(mocks.requireReadContext).toHaveBeenCalledTimes(1);
    });

    it.each([queueRpc, capacityRpc])("retries only the failed %s read", async name => {
      failReads([name]);
      await getOwnerBalanceData(scope);
      expect(callsFor(name)).toHaveLength(2);
      expect(callsFor(name === queueRpc ? capacityRpc : queueRpc)).toHaveLength(1);
    });

    it("waits for initial reads and retries sequentially", async () => {
      const original = mocks.rpc.getMockImplementation()!;
      let finishSources!: (value: unknown) => void;
      let finishQueueRetry!: (value: unknown) => void;
      const sourcesPending = new Promise(resolve => { finishSources = resolve; });
      const queuePending = new Promise(resolve => { finishQueueRetry = resolve; });
      mocks.rpc.mockImplementation((name: string, ...args: unknown[]) => {
        if (name === "get_owner_balance_source_ledger") return sourcesPending;
        if ([queueRpc, capacityRpc].includes(name)) {
          if (callsFor(name).length === 1) return query({ data: null, error: timeout });
          if (name === queueRpc) return queuePending;
        }
        return original(name, ...args);
      });
      const loading = getOwnerBalanceData(scope);
      await vi.waitFor(() => expect(callsFor(capacityRpc)).toHaveLength(1));
      expect(callsFor(queueRpc)).toHaveLength(1);
      finishSources({ data: [], error: null });
      await vi.waitFor(() => expect(callsFor(queueRpc)).toHaveLength(2));
      expect(callsFor(capacityRpc)).toHaveLength(1);
      finishQueueRetry({ data: [], error: null });
      await loading;
      expect(callsFor(capacityRpc)).toHaveLength(2);
    });

    it("stops recovery as soon as the first retry fails", async () => {
      failReads([queueRpc, capacityRpc], timeout, true);
      await expect(getOwnerBalanceData(scope)).rejects.toThrow("Unable to load authoritative owner balances.");
      expect(callsFor(queueRpc)).toHaveLength(2);
      expect(callsFor(capacityRpc)).toHaveLength(1);
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("fails closed when the withdrawal read times out twice", async () => {
      failReads([capacityRpc], timeout, true);
      await expect(getOwnerBalanceData(scope)).rejects.toThrow("Unable to load authoritative owner balances.");
      expect(callsFor(queueRpc)).toHaveLength(1);
      expect(callsFor(capacityRpc)).toHaveLength(2);
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it.each([
      { code: "57014", message: "canceling statement due to user request" },
      { code: "42501", message: "permission denied" },
      { code: "XX000", message: "canceling statement due to statement timeout" },
      { code: "", message: "Failed to fetch" },
    ])("does not retry other errors: $code / $message", async error => {
      failReads([queueRpc, capacityRpc], error);
      await expect(getOwnerBalanceData(scope)).rejects.toThrow("Unable to load authoritative owner balances.");
      expect(callsFor(queueRpc)).toHaveLength(1);
      expect(callsFor(capacityRpc)).toHaveLength(1);
    });

    it.each(["get_owner_balance_ledger", "get_owner_balance_source_ledger"])("does not retry or mask a timeout in %s", async name => {
      failReads([queueRpc, name]);
      await expect(getOwnerBalanceData(scope)).rejects.toThrow("Unable to load authoritative owner balances.");
      expect(callsFor(name)).toHaveLength(1);
      expect(callsFor(queueRpc)).toHaveLength(1);
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("still discards recovered data when the financial revision changes", async () => {
      failReads([queueRpc, capacityRpc]);
      mocks.readBoundary.mockImplementationOnce(async (_organizationId, read) => {
        await read({ generation: 2 });
        throw new Error("Financial data changed while this report was loading");
      });
      await expect(getOwnerBalanceData(scope)).rejects.toThrow("Financial data changed");
      expect(callsFor(queueRpc)).toHaveLength(2);
      expect(callsFor(capacityRpc)).toHaveLength(2);
      expect(mocks.readBoundary).toHaveBeenCalledTimes(1);
    });
  });

  it("returns authorized selectors for a stale property without reading its balances", async () => {
    const stalePropertyId = "00000000-0000-4000-8000-000000000099";
    const existingRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation((name: string, args: { p_requested_property_id?: string }) => {
      if (name !== "get_owner_account_read_context") {
        throw new Error("A stale property must not reach financial reads");
      }
      if (args.p_requested_property_id === stalePropertyId) {
        return query({ data: null, error: { code: "42501", message: "Not authorized" } });
      }
      return existingRpc(name, args);
    });

    const data = await getOwnerBalanceData({
      currency: "USD",
      periodStart: "2026-08-01",
      periodEnd: "2026-08-01",
      propertyId: stalePropertyId,
      ownerPersonId: ownerId,
    });

    expect(data.propertyOptions).toEqual([{ id: propertyId, label: "Riverside — RS-01" }]);
    expect(data.accounts).toEqual([]);
    expect(data.periods).toEqual([]);
    expect(data.sources).toEqual([]);
    expect(data.withdrawalCapacity).toBeNull();
  });

  it("keeps movements from one allocation grouped by their effective dates across months", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    const original = sourceLedgerRows()[1];
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_balance_source_ledger"
      ? query({ data: [
        { ...original, event_date: "2026-09-20", movement_id: "later-credit", signed_amount: "70.00" },
        { ...original, event_date: "2026-08-31", movement_id: "earlier-credit", signed_amount: "70.00" },
        { ...original, event_date: "2026-09-20", movement_id: "later-cancellation", signed_amount: "-70.00" },
      ], error: null }) : existingRpc(name, args));
    const data = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-09-01",
      propertyId, ownerPersonId: ownerId });
    expect(data.sources.map(source => ({ id: source.allocationSetId, date: source.eventDate,
      movements: source.movements.map(item => [item.id, item.signedAmount]) }))).toEqual([
      { id: reversalSetId, date: "2026-08-31", movements: [["earlier-credit", "70.00"]] },
      { id: reversalSetId, date: "2026-09-20", movements: [["later-credit", "70.00"], ["later-cancellation", "-70.00"]] },
    ]);
  });

  it("deduplicates payment allocations into real payment choices and excludes legacy and later-reversed records", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    const legacyInvoiceId = "00000000-0000-4000-8000-000000000050";
    const reversedPaymentId = "00000000-0000-4000-8000-000000000051";
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_balance_source_ledger"
      ? query({data: [
        {...sourceLedgerRows()[0], source_type: "owner_invoice_payment", source_id: sourceId, gross_signed_amount: "-100.00"},
        {...sourceLedgerRows()[0], allocation_set_id: "allocation-two", source_line_id: "line-two", source_type: "owner_invoice_payment", source_id: sourceId, gross_signed_amount: "-0.01"},
        {...sourceLedgerRows()[0], allocation_set_id: "legacy-cash", source_type: "owner_invoice_payment", source_id: legacyInvoiceId},
        {...sourceLedgerRows()[0], allocation_set_id: "reversed-cash", source_type: "owner_invoice_payment", source_id: reversedPaymentId},
      ], error: null}) : existingRpc(name, args));
    const existingFrom = mocks.from.getMockImplementation()!;
    const paymentQueries: ReturnType<typeof query>[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table !== "owner_payments") return existingFrom(table);
      const builder = query({data: [], error: null});
      builder.select.mockImplementation((columns?: string) => {
        const selected = query({data: columns?.includes("reversal_of_id")
          ? [{id: "later-reversal", reversal_of_id: reversedPaymentId}]
          : [
            {id: sourceId, amount: "100.01", received_date: "2026-08-10", payment_number: "OP-001", reference: "Bank transfer"},
            {id: reversedPaymentId, amount: "200.00", received_date: "2026-08-11", payment_number: "OP-002", reference: null},
          ], error: null});
        paymentQueries.push(selected);
        return selected;
      });
      return builder;
    });
    const result = await getOwnerBalanceData({currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId});
    expect(result.ownerInvoicePayments).toEqual([{id: sourceId, eventDate: "2026-08-10", amount: "100.01", reference: "OP-001 · Bank transfer"}]);
    for (const builder of paymentQueries) {
      expect(builder.eq).toHaveBeenCalledWith("organization_id", organizationId);
      expect(builder.eq).toHaveBeenCalledWith("property_id", propertyId);
      expect(builder.eq).toHaveBeenCalledWith("owner_person_id", ownerId);
      expect(builder.eq).toHaveBeenCalledWith("currency", "USD");
      expect(builder.in.mock.calls[0][1]).toEqual([sourceId, legacyInvoiceId, reversedPaymentId]);
    }
    const paymentQuery = paymentQueries.find(builder => builder.in.mock.calls[0][0] === "id")!;
    expect(paymentQuery.gte).toHaveBeenCalledWith("received_date", "2026-08-01");
    expect(paymentQuery.lte).toHaveBeenCalledWith("received_date", "2026-08-31");
    const reversalQuery = paymentQueries.find(builder => builder.in.mock.calls[0][0] === "reversal_of_id")!;
    expect(reversalQuery.gte).not.toHaveBeenCalled();
    expect(reversalQuery.lte).not.toHaveBeenCalled();
  });

  it("omits distributions reversed in another month and keeps both lookups scoped to candidate records", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    const reversedId = "00000000-0000-4000-8000-000000000052";
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_balance_source_ledger"
      ? query({data: [
        {...sourceLedgerRows()[0], source_type: "owner_distribution", source_id: sourceId},
        {...sourceLedgerRows()[0], allocation_set_id: "reversed-distribution", source_type: "owner_distribution", source_id: reversedId},
      ], error: null}) : existingRpc(name, args));
    const existingFrom = mocks.from.getMockImplementation()!;
    const distributionQueries: ReturnType<typeof query>[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table !== "property_withdrawals") return existingFrom(table);
      const builder = query({data: [], error: null});
      builder.select.mockImplementation((columns?: string) => {
        const selected = query({data: columns?.includes("reversal_of_id")
          ? [{id: "next-month-reversal", reversal_of_id: reversedId}]
          : [
            {id: sourceId, amount: "900719925474.09", withdrawal_date: "2026-08-10", reference: "Bank payout"},
            {id: reversedId, amount: "200.00", withdrawal_date: "2026-08-11", reference: "Reversed payout"},
          ], error: null});
        distributionQueries.push(selected);
        return selected;
      });
      return builder;
    });
    const result = await getOwnerBalanceData({currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId});
    expect(result.ownerDistributions).toEqual([{id: sourceId, eventDate: "2026-08-10", amount: "900719925474.09", reference: "Bank payout"}]);
    for (const builder of distributionQueries) {
      expect(builder.eq).toHaveBeenCalledWith("organization_id", organizationId);
      expect(builder.eq).toHaveBeenCalledWith("property_id", propertyId);
      expect(builder.eq).toHaveBeenCalledWith("owner_person_id", ownerId);
      expect(builder.eq).toHaveBeenCalledWith("currency", "USD");
      expect(builder.in.mock.calls[0][1]).toEqual([sourceId, reversedId]);
    }
    const originalQuery = distributionQueries.find(builder => builder.in.mock.calls[0][0] === "id")!;
    expect(originalQuery.gte).toHaveBeenCalledWith("withdrawal_date", "2026-08-01");
    expect(originalQuery.lte).toHaveBeenCalledWith("withdrawal_date", "2026-08-31");
    const reversalQuery = distributionQueries.find(builder => builder.in.mock.calls[0][0] === "reversal_of_id")!;
    expect(reversalQuery.gte).not.toHaveBeenCalled();
    expect(reversalQuery.lte).not.toHaveBeenCalled();
  });

  it("still rejects a denied owner account catalog", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Not authorized" } });
    await expect(getOwnerBalanceData({
      currency: "USD",
      periodStart: "2026-08-01",
      periodEnd: "2026-08-01",
      propertyId,
      ownerPersonId: ownerId,
    })).rejects.toThrow("Unable to load authoritative owner balance scope.");
  });

  it("shows archived contribution units in source history but excludes them from new-entry options", async () => {
    const priorRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation((name: string, ...args: unknown[]) => {
      if (name === "get_owner_account_read_context") return query({ data: {
        properties: [{ id: propertyId, code: "P", name: "Property" }],
        people: [{ id: ownerId, display_name: "Owner" }],
        assignments: [{ id: propertyOwnerId, property_id: propertyId, person_id: ownerId, started_on: "2026-01-01", ended_on: null }],
        units: [{ id: "unit-archived", property_id: propertyId, unit_number: "8F-D2", archived_at: "2026-09-01" }],
      }, error: null });
      if (name === "get_owner_balance_source_ledger") return query({ data: [{ ...sourceLedgerRows()[0], source_type: "owner_contribution" }], error: null });
      return priorRpc(name, ...args);
    });
    mocks.from.mockReturnValue(query({ data: [{ id: sourceLineId, unit_id: "unit-archived" }], error: null }));
    const result = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId });
    expect(result.unitOptions).toEqual([]);
    expect(result.sources[0]).toMatchObject({ unitId: "unit-archived", unitLabel: "8F-D2" });
  });

  it("loads a retained deposit credit unit from its checked source", async () => {
    const unitId = "00000000-0000-4000-8000-000000000099";
    const priorRpc = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation((name: string, ...args: unknown[]) => {
      if (name === "get_owner_account_read_context") return query({ data: {
        properties: [{ id: propertyId, code: "P", name: "Property" }],
        people: [{ id: ownerId, display_name: "Owner" }],
        assignments: [{ id: propertyOwnerId, property_id: propertyId, person_id: ownerId, started_on: "2026-01-01", ended_on: null }],
        units: [{ id: unitId, property_id: propertyId, unit_number: "E1", archived_at: null }],
      }, error: null });
      if (name === "get_owner_balance_source_ledger") return query({ data: [{ ...sourceLedgerRows()[0], source_type: "retained_deposit_owner_credit" }], error: null });
      if (name === "get_retained_deposit_owner_credit_statement_source") return query({ data: {
        organizationId, propertyId, ownerPersonId: ownerId, depositEventId: sourceLineId,
        sourceFingerprint: "b".repeat(64), unitId,
      }, error: null });
      return priorRpc(name, ...args);
    });
    const result = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-31", propertyId, ownerPersonId: ownerId });
    expect(result.sources[0]).toMatchObject({ unitId, unitLabel: "E1" });
    expect(mocks.rpc).toHaveBeenCalledWith("get_retained_deposit_owner_credit_statement_source", expect.objectContaining({ p_deposit_event_id: sourceLineId, p_source_fingerprint: "b".repeat(64) }));
  });

  it("maps exact four-component periods, authority metadata, and typed remediation", async () => {
    const result = await getOwnerBalanceData({
      currency: "USD",
      ownerPersonId: ownerId,
      periodEnd: "2026-09-01",
      periodStart: "2026-08-01",
      propertyId,
    });

    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_balance_ledger", {
      p_currency: "USD",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_period_end: "2026-09-01",
      p_period_start: "2026-08-01",
      p_property_id: propertyId,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_event_allocation_queue", {
      p_currency: "USD",
      p_organization_id: organizationId,
      p_period_end: "2026-09-30",
      p_period_start: "2026-08-01",
      p_property_id: propertyId,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_balance_source_ledger", {
      p_currency: "USD",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_period_end: "2026-09-01",
      p_period_start: "2026-08-01",
      p_property_id: propertyId,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_available_withdrawal", {
      p_as_of_date: "2026-09-30",
      p_currency: "USD",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_property_id: propertyId,
    });
    expect(result.withdrawalCapacity).toEqual({
      asOfDate: "2026-09-30",
      authoritativeHeldCash: "900719925474.09",
      availableWithdrawal: "900719925374.09",
      committedReserved: "100.00",
      periodStatus: "ready",
      status: "available",
    });
    expect(result.periods).toEqual([
      expect.objectContaining({
        availableWithdrawal: "900719925474.09",
        blockedReasonCode: null,
        components: [
          {
            closingAmount: "900719925474.09",
            component: "ips_held_owner_cash",
            movementAmount: "0.09",
            openingAmount: "900719925474.00",
          },
          {
            closingAmount: "2.00",
            component: "owner_due_to_ips",
            movementAmount: "-3.00",
            openingAmount: "5.00",
          },
          {
            closingAmount: "4.00",
            component: "ips_due_to_owner",
            movementAmount: "4.00",
            openingAmount: "0.00",
          },
          {
            closingAmount: "50.00",
            component: "security_deposit_custody",
            movementAmount: "50.00",
            openingAmount: "0.00",
          },
        ],
        inputHash: "a".repeat(64),
        inputWatermark: "2026-08-31T00:00:00Z",
        monthStart: "2026-08-01",
        status: "ready",
      }),
      expect.objectContaining({
        blockedReasonCode: "unresolved_owner_sources",
        blockedReasonDetail: { source_count: 1 },
        components: [],
        id: blockedPeriodId,
        monthStart: "2026-09-01",
        status: "blocked",
      }),
    ]);
    expect(result.queue).toEqual([
      {
        allocationSetId: null,
        allocationState: "blocked",
        eventDate: "2026-08-15",
        grossSignedAmount: "-100.01",
        remediationCode: "owner_roster_missing",
        remediationDetail: { setup_path: `/properties/${propertyId}` },
        sourceId,
        sourceLineId,
        sourceType: "owner_paid_cost",
      },
    ]);
    expect(result.sources).toEqual([
      {
        allocatedGrossSignedAmount: "100.01",
        allocationBasis: "effective_roster",
        allocationSetId: periodId,
        eventDate: "2026-08-10",
        grossSignedAmount: "100.01",
        movements: [{
          component: "ips_held_owner_cash",
          id: movementId,
          reversalOfMovementId: null,
          signedAmount: "100.01",
        }],
        ownershipPercentSnapshot: "100.000",
        ownershipRosterHash: "d".repeat(64),
        reversalOfAllocationSetId: null,
        sourceFingerprint: "b".repeat(64),
        sourceId,
        sourceLineId,
        sourceType: "tenant_rent_receipt",
      },
      expect.objectContaining({
        allocationSetId: reversalSetId,
        grossSignedAmount: "-100.01",
        reversalOfAllocationSetId: periodId,
        sourceType: "reversal",
        movements: [expect.objectContaining({
          reversalOfMovementId: movementId,
          signedAmount: "-100.01",
        })],
      }),
    ]);
  });

  it("populates authorized account selectors when admin property and people tables are invisible", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    mocks.from.mockReturnValue(query({ data: [], error: null }));
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_account_read_context"
      ? query({ data: {
        properties: [{ id: propertyId, code: "RS-01", name: "Riverside" }],
        people: [{ id: ownerId, display_name: "Nora Owner" }],
        assignments: [{ id: propertyOwnerId, property_id: propertyId, person_id: ownerId, started_on: "2026-07-01", ended_on: null }],
      }, error: null }) : existingRpc(name, args));
    const result = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-01" });
    expect(result.propertyOptions).toEqual([{ id: propertyId, label: "Riverside — RS-01" }]);
    expect(result.ownerOptions).toEqual([{ id: ownerId, label: "Nora Owner", propertyIds: [propertyId] }]);
    expect(result.accountTotal).toBe(1);
    expect(result.accounts[0]?.availableAmount).toBe("900719925374.09");
    expect(mocks.from).not.toHaveBeenCalledWith("properties");
    expect(mocks.from).not.toHaveBeenCalledWith("people");
    expect(mocks.from).not.toHaveBeenCalledWith("property_owners");
  });

  it("keeps the provisional owner balance distinct from payout capacity and rejects inconsistent totals", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    const capacity = { status: "blocked", period_status: null, as_of_date: "2026-12-31", authoritative_held_cash: "1683.87",
      committed_reserved: "0.00", available_withdrawal: null, posted_owner_due: "0.00", pending_owner_charges: "1731.71",
      pending_charge_count: 12, owner_balance: "-47.84" };
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_available_withdrawal"
      ? query({ data: capacity, error: null }) : existingRpc(name, args));
    const scope = { currency: "USD" as const, periodStart: "2026-12-01", periodEnd: "2026-12-01" };
    const result = await getOwnerBalanceData(scope);
    expect(result.accounts[0]?.availableAmount).toBeNull();
    expect(result.accounts[0]?.ownerBalance).toMatchObject({ amount: "-47.84", pendingCount: 12 });
    capacity.owner_balance = "47.84";
    await expect(getOwnerBalanceData(scope)).rejects.toThrow("Invalid owner balance breakdown");
  });

  it("builds an authoritative owner-account register without requiring an exact scope", async () => {
    const result = await getOwnerBalanceData({
      currency: "USD",
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
    });

    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_balance_ledger", {
      p_currency: "USD",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_period_end: "2026-08-01",
      p_period_start: "2026-08-01",
      p_property_id: propertyId,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_event_allocation_queue", {
      p_currency: "USD",
      p_organization_id: organizationId,
      p_period_end: "2026-08-31",
      p_period_start: "2026-08-01",
      p_property_id: propertyId,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_owner_available_withdrawal", {
      p_as_of_date: "2026-08-31",
      p_currency: "USD",
      p_organization_id: organizationId,
      p_owner_person_id: ownerId,
      p_property_id: propertyId,
    });
    expect(result.propertyOptions).toEqual([{ id: propertyId, label: "Riverside — RS-01" }]);
    expect(result.ownerOptions).toEqual([
      { id: ownerId, label: "Nora Owner", propertyIds: [propertyId] },
    ]);
    expect(result).toMatchObject({
      accountPage: 1,
      accountPageCount: 1,
      accountPageSize: 12,
      accountTotal: 1,
      accounts: [
        {
          availableAmount: "900719925374.09",
          issueCodes: ["owner_roster_missing"],
          issueCount: 1,
          lastActivityDate: "2026-08-31",
          ownerLabel: "Nora Owner",
          ownerPersonId: ownerId,
          periodStatus: "ready",
          propertyId,
          propertyLabel: "Riverside — RS-01",
          remediationPath: `/properties/${propertyId}`,
          withdrawalStatus: "available",
        },
      ],
    });
    expect(result.periods).toEqual([]);
    expect(result.queue).toEqual([]);
    expect(result.sources).toEqual([]);
  });

  it("keeps a diagnostic activity watermark out of the register date", async () => {
    readyPeriodInputWatermark = "sources=13";

    const result = await getOwnerBalanceData({
      currency: "USD",
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
    });

    expect(result.accounts[0]).toMatchObject({
      lastActivityDate: "2026-09-30",
      lastActivityDetail: "sources=13",
    });
  });

  it("bounds default register fan-out to one twelve-account page", async () => {
    const owners = Array.from({ length: 30 }, (_, index) => ({
      archived_at: null,
      display_name: `Owner ${String(index + 1).padStart(2, "0")}`,
      id: `00000000-0000-4000-8001-${String(index + 1).padStart(12, "0")}`,
    }));
    const properties = Array.from({ length: 30 }, (_, index) => ({
      archived_at: null,
      code: `P-${String(index + 1).padStart(2, "0")}`,
      id: `00000000-0000-4000-8002-${String(index + 1).padStart(12, "0")}`,
      name: `Property ${String(index + 1).padStart(2, "0")}`,
    }));
    const assignments = owners.map((owner, index) => ({
      archived_at: null,
      ended_on: null,
      id: `00000000-0000-4000-8003-${String(index + 1).padStart(12, "0")}`,
      person_id: owner.id,
      property_id: properties[index]!.id,
      started_on: "2026-01-01",
    }));
    const tableResults = {
      people: { data: owners, error: null },
      properties: { data: properties, error: null },
      property_owners: { data: assignments, error: null },
    };
    mocks.from.mockImplementation((table: keyof typeof tableResults) =>
      query(tableResults[table]),
    );
    mocks.rpc.mockImplementation((name: string) => {
      if (name === "get_owner_account_read_context") {
        return query({ data: { properties, people: owners, assignments }, error: null });
      }
      if (name === "get_owner_balance_ledger") {
        return query({ data: [], error: null });
      }
      if (name === "get_owner_event_allocation_queue") {
        return query({ data: [], error: null });
      }
      if (name === "get_owner_available_withdrawal") {
        return query({
          data: {
            as_of_date: "2026-08-31",
            authoritative_held_cash: "0.00",
            available_withdrawal: "0.00",
            committed_reserved: "0.00",
            period_status: null,
            status: "available",
          },
          error: null,
        });
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    const result = await getOwnerBalanceData({
      currency: "USD",
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
      registerPage: 1,
    });

    expect(result.accounts).toHaveLength(12);
    expect(result.accountTotal).toBe(30);
    expect(result.accountPageCount).toBe(3);
    expect(mocks.rpc).toHaveBeenCalledTimes(37);
  });

  it("fails closed on database errors", async () => {
    mocks.rpc.mockImplementation((name: string) =>
      query({ data: null, error: { message: `${name} failed` } }),
    );

    await expect(getOwnerBalanceData({
      currency: "USD",
      ownerPersonId: ownerId,
      periodEnd: "2026-08-01",
      periodStart: "2026-08-01",
      propertyId,
    })).rejects.toThrow("Unable to load authoritative owner balance scope");
  });

  it("retains historical ownership choices while applying the original selected-period overlap", async () => {
    const existingRpc = mocks.rpc.getMockImplementation()!;
    const projection = await existingRpc("get_owner_account_read_context");
    projection.data.assignments[0].ended_on = "2026-08-01";
    mocks.rpc.mockImplementation((name: string, args: unknown) => name === "get_owner_account_read_context"
      ? query(projection) : existingRpc(name, args));
    const historical = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-07-01", periodEnd: "2026-07-01" });
    expect(historical.accountTotal).toBe(1);
    const later = await getOwnerBalanceData({ currency: "USD", periodStart: "2026-09-01", periodEnd: "2026-09-01" });
    expect(later.accountTotal).toBe(0);
    expect(later.ownerOptions).toEqual([{ id: ownerId, label: "Nora Owner", propertyIds: [propertyId] }]);
  });

  it.each([null, {}, { properties: [], people: [], assignments: null }])("rejects malformed account projection %j without an empty successful register", async (data) => {
    mocks.rpc.mockReturnValue(query({ data, error: null }));
    await expect(getOwnerBalanceData({ currency: "USD", periodStart: "2026-08-01", periodEnd: "2026-08-01" })).rejects.toThrow("Invalid account projection");
  });
});

function ledgerRows() {
  const base = {
    available_withdrawal: "900719925474.09",
    blocked_reason_code: null,
    blocked_reason_detail: null,
    input_hash: "a".repeat(64),
    input_watermark: readyPeriodInputWatermark,
    month_start: "2026-08-01",
    period_id: periodId,
    period_status: "ready",
  };
  return [
    { ...base, closing_amount: "900719925474.09", component: "ips_held_owner_cash", movement_amount: "0.09", opening_amount: "900719925474.00" },
    { ...base, closing_amount: "2.00", component: "owner_due_to_ips", movement_amount: "-3.00", opening_amount: "5.00" },
    { ...base, closing_amount: "4.00", component: "ips_due_to_owner", movement_amount: "4.00", opening_amount: "0.00" },
    { ...base, closing_amount: "50.00", component: "security_deposit_custody", movement_amount: "50.00", opening_amount: "0.00" },
    {
      ...base,
      available_withdrawal: null,
      blocked_reason_code: "unresolved_owner_sources",
      blocked_reason_detail: { source_count: 1 },
      closing_amount: null,
      component: null,
      input_hash: null,
      input_watermark: null,
      month_start: "2026-09-01",
      movement_amount: null,
      opening_amount: null,
      period_id: blockedPeriodId,
      period_status: "blocked",
    },
  ];
}

function sourceLedgerRows() {
  return [
    {
      allocated_gross_signed_amount: "100.01",
      allocation_basis: "effective_roster",
      allocation_set_id: periodId,
      component: "ips_held_owner_cash",
      event_date: "2026-08-10",
      gross_signed_amount: "100.01",
      movement_id: movementId,
      ownership_percent_snapshot: "100.000",
      ownership_roster_hash: "d".repeat(64),
      reversal_of_allocation_set_id: null,
      reversal_of_movement_id: null,
      signed_amount: "100.01",
      source_fingerprint: "b".repeat(64),
      source_id: sourceId,
      source_line_id: sourceLineId,
      source_type: "tenant_rent_receipt",
    },
    {
      allocated_gross_signed_amount: "-100.01",
      allocation_basis: "effective_roster",
      allocation_set_id: reversalSetId,
      component: "ips_held_owner_cash",
      event_date: "2026-08-20",
      gross_signed_amount: "-100.01",
      movement_id: reversalMovementId,
      ownership_percent_snapshot: "100.000",
      ownership_roster_hash: "d".repeat(64),
      reversal_of_allocation_set_id: periodId,
      reversal_of_movement_id: movementId,
      signed_amount: "-100.01",
      source_fingerprint: "c".repeat(64),
      source_id: sourceId,
      source_line_id: reversalMovementId,
      source_type: "reversal",
    },
  ];
}

function query(result: { data: unknown; error: unknown }) {
  let page = result;
  const builder = {
    eq: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    in: vi.fn((_column?: string, _values?: string[]) => { void _column; void _values; return builder; }),
    is: vi.fn(() => builder),
    lte: vi.fn(() => builder),
    order: vi.fn(() => builder),
    select: vi.fn((_columns?: string) => { void _columns; return builder; }),
    range: vi.fn((from: number, to: number) => {page = {...result, data: Array.isArray(result.data) ? result.data.slice(from, to + 1) : result.data}; return builder;}),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(page).then(resolve),
  };
  return builder;
}
