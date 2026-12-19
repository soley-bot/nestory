import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { readPaymentTiming } from "./payment-timing-action";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), client: vi.fn(), financialRead: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requireOwnerBalanceReadContext: mocks.auth }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: mocks.client }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialReadContext: mocks.financialRead }));

const scope = {
  ownerPersonId: "80000000-0000-4000-8000-000000000001", propertyId: "10000000-0000-4000-8000-000000000001",
  monthStart: "2026-10-01", expectedGeneration: 2,
};
const owner = { property_id: scope.propertyId, person_id: scope.ownerPersonId, started_on: scope.monthStart, ended_on: null as string | null };
const day = "2026-10-02";
const deduction = (id: string, amount: string, fee = false) => ({
  id, amount, allocation_date: day, owner_invoice_line_id: "line-" + id, reversal_of_id: null,
  owner_invoice_lines: { invoice_id: "owner-bill", source_type: fee ? "management_fee" : "owner_expense", source_id: id, recognized_on: day,
    owner_invoices: { owner_person_id: scope.ownerPersonId, currency: "USD", lifecycle: "issued" } },
});
const rent = (id: string, other = false) => ({
  id, payment_id: "payment-" + id, invoice_id: "invoice-" + id, signed_amount: "500.00", reversal_of_allocation_id: null,
  tenant_invoice_payments: { received_date: scope.monthStart, amount: "500.00", reversal_of_id: null },
  tenant_invoices: { property_id: scope.propertyId, unit_id: "u", collection_route: "through_ips", currency: "USD", lifecycle: "issued" },
  tenant_invoice_lines: { line_type: other ? "other" : "rent", finance_category_id: id },
});
const queued = (id: string, amount: string, type = "owner_invoice_payment", assigned = false) => ({
  source_line_id: id, source_type: type, gross_signed_amount: amount, source_id: type === "owner_invoice_payment" ? "owner-bill" : "payment-" + id,
  event_date: type === "owner_invoice_payment" ? day : scope.monthStart,
  allocation_state: assigned ? "allocated" : "pending", allocation_set_id: assigned ? "saved" : null,
});

function setup() {
  const roster = { assignments: [owner], properties: [{ id: scope.propertyId }],
    units: [{ id: "u", property_id: scope.propertyId, unit_number: "Unit 1" }] };
  const queue = [queued("cost", "-14.52"), queued("fee", "-10.00"), queued("old", "-250.00"),
    queued("saved", "-2.00", "owner_invoice_payment", true), queued("rent", "500.00", "tenant_rent_receipt", true)];
  const capacity = { organization_id: PILOT_ORGANIZATION_ID, property_id: scope.propertyId, owner_person_id: scope.ownerPersonId,
    as_of_date: day, currency: "USD", authoritative_held_cash: "250.50", committed_reserved: "10.25", available_withdrawal: null };
  const rows: Record<string, object[]> = {
    owner_cash_events: [],
    owner_charge_cash_allocations: [deduction("cost", "14.52"), deduction("fee", "10.00", true),
      deduction("old", "250.00"), deduction("saved", "2.00"), { id: "undo", reversal_of_id: "old", allocation_date: "2026-11-01" }],
    ips_expense_responsibilities: [{ id: "cost", owner_invoice_line_id: "line-cost", responsibility: "owner", finance_expense_items: {
      description: "Repair", unit_id: "u", paid_date: "2026-10-01", invoice_date: "2026-09-29", status: "paid", archived_at: null, currency: "USD",
    } }],
    management_fee_occurrences: [{ id: "fee", lease_id: "lease", leases: { unit_id: "u" } }],
    tenant_invoice_payment_allocations: [rent("mapped", true), rent("other", true), rent("removed"), rent("rent")],
    tenant_invoice_payments: [{ id: "reversal", reversal_of_id: "payment-removed", received_date: "2026-11-02" }],
    finance_account_category_links: [{ category_id: "mapped", finance_accounts: { system_role: "rental_income" } }],
    get_owner_event_allocation_queue: queue,
  };
  const failures = new Set<string>();
  const query = (name: string) => {
    let selected = rows[name];
    const field = (row: object, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], row);
    const filter = (key: string, values: unknown[]) => {
      if (name === "owner_cash_events" || (key !== "organization_id" && key !== "property_id")) selected = selected.filter(row => values.includes(field(row, key)));
      return result;
    };
    const result = {
      select: () => result,
      order: (key: string) => {
        if (name === "owner_cash_events") selected = [...selected].sort((a, b) => String(field(a, key)).localeCompare(String(field(b, key))));
        return result;
      },
      gte: (key: string, value: string) => {
        if (name === "owner_cash_events") selected = selected.filter(row => String(field(row, key)) >= value);
        return result;
      },
      lte: (key: string, value: string) => {
        if (name === "owner_cash_events") selected = selected.filter(row => String(field(row, key)) <= value);
        return result;
      },
      eq: (key: string, value: unknown) => filter(key, [value]),
      is: (key: string, value: unknown) => filter(key, [value]), in: filter,
      range: async (from: number, to: number) => ({ data: selected.slice(from, to + 1), error: failures.has(name) ? { message: "Unavailable" } : null, count: selected.length }),
    };
    return result;
  };
  const rpc = vi.fn((name: string) => {
    if (name === "get_owner_event_allocation_queue") return query(name);
    if (name === "get_owner_account_read_context") return { data: roster, error: null };
    if (name === "get_owner_available_withdrawal") return { data: capacity, error: null };
    throw new Error("Unexpected command");
  });
  mocks.client.mockResolvedValue({ rpc, from: query });
  return { roster, queue, rows, capacity, rpc, failures };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot", role: "super_admin",
    capabilities: { canCorrectFinance: true, canOperateFinance: true } });
  mocks.financialRead.mockImplementation(async (_org, read) => read({ generation: 2, enforced: true }));
});

describe("Read owner funds and deductions", () => {
  it("reads only active selected-owner USD contributions for the month, retaining corrected replacements and units", async () => {
    const { rows, roster } = setup();
    const contribution = { id: "fund", organization_id: PILOT_ORGANIZATION_ID, property_id: scope.propertyId,
      owner_person_id: scope.ownerPersonId, currency: "USD", event_type: "owner_contribution", event_date: day,
      amount: "615.38", unit_id: "u", reference: null, reason: "Transfer", reversal_of_id: null, corrects_event_id: null };
    rows.owner_cash_events = [contribution,
      { ...contribution, id: "original" },
      { ...contribution, id: "replacement", corrects_event_id: "original", unit_id: null, reference: null },
      { ...contribution, id: "undo", reversal_of_id: "original", amount: "-615.38", event_date: "2026-11-01" },
      { ...contribution, id: "other-org", organization_id: "other" },
      { ...contribution, id: "other-property", property_id: "other" },
      { ...contribution, id: "other-owner", owner_person_id: "other" },
      { ...contribution, id: "other-currency", currency: "KHR" },
      { ...contribution, id: "reimbursement", event_type: "owner_reimbursement" },
      { ...contribution, id: "prior-month", event_date: "2026-09-30" },
      { ...contribution, id: "later-month", event_date: "2026-11-01" },
      { ...contribution, id: "non-positive", amount: "0.00" },
    ];
    roster.units.push({ id: "elsewhere", property_id: "other", unit_number: "Elsewhere" });
    expect((await readPaymentTiming(scope)).funding).toEqual({ canAdd: true, canEdit: true,
      units: [{ id: "u", label: "Unit 1" }], entries: [
        { id: "fund", date: day, amount: 61538, unitId: "u", reference: "Transfer" },
        { id: "replacement", date: day, amount: 61538, unitId: null, reference: null },
      ] });
  });

  it.each([
    ["viewer", false, false], ["finance_operator", true, false], ["finance_admin", false, true],
    ["finance_admin", true, true], ["super_admin", false, false],
  ])("uses action capabilities for funding permissions for %s", async (role, canAdd, canCorrect) => {
    setup();
    mocks.auth.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot", role,
      capabilities: { canOperateFinance: canAdd, canCorrectFinance: canCorrect } });
    expect((await readPaymentTiming(scope)).funding).toMatchObject({ canAdd, canEdit: canAdd && canCorrect });
  });

  it("preserves timing review when contribution reads fail", async () => {
    const { failures } = setup();
    failures.add("owner_cash_events");
    const facts = await readPaymentTiming(scope);
    expect(facts.funding).toBeUndefined();
    expect(facts.charges).toHaveLength(2);
    expect(facts.cashByDate).toEqual({ [day]: 24025 });
  });

  it("keeps one-day cash net of reservations and excludes assigned costs and reversals from later months", async () => {
    const { rpc } = setup();
    const facts = await readPaymentTiming(scope);
    expect(facts.cashByDate).toEqual({ [day]: 24025 });
    expect(facts.charges).toEqual([
      { id: "cost", lineId: "line-cost", date: day, kind: "expense", amount: 1452, label: "Repair", unit: "Unit 1",
        expenseDate: "2026-10-01", canCorrect: true },
      { id: "fee", lineId: "line-fee", date: day, kind: "fee", amount: 1000, label: "Management fee", leaseId: "lease", unit: "Unit 1" },
    ]);
    expect(facts.receipts).toEqual([
      { invoiceId: "invoice-mapped", date: scope.monthStart, kind: "other", amount: 50000, assigned: false, unit: "Unit 1" },
      { invoiceId: "invoice-rent", date: scope.monthStart, kind: "rent", amount: 50000, assigned: true, unit: "Unit 1" },
    ]);
    expect(rpc.mock.calls.filter(([name]) => name === "get_owner_available_withdrawal")).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith("get_owner_event_allocation_queue", expect.objectContaining({
      p_property_id: scope.propertyId, p_period_start: scope.monthStart, p_period_end: "2026-10-31",
    }), { count: "exact" });
    expect(mocks.financialRead).toHaveBeenCalledWith(PILOT_ORGANIZATION_ID, expect.any(Function), scope.monthStart, 2);
  });

  it("does not offer a correction to a reader without the correction role", async () => {
    setup();
    mocks.auth.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot", role: "viewer" });
    expect((await readPaymentTiming(scope)).charges[0].canCorrect).toBe(false);
  });

  it.each(["2026-09-30", "2026-10-03"])("keeps an ineligible expense readable when paid or recognized on %s", async date => {
    const { rows } = setup();
    const item = rows.ips_expense_responsibilities[0] as { finance_expense_items: { paid_date: string } };
    item.finance_expense_items.paid_date = date;
    expect((await readPaymentTiming(scope)).charges[0]).toMatchObject({ canCorrect: false, expenseDate: date });
    item.finance_expense_items.paid_date = day;
    const deduction = rows.owner_charge_cash_allocations[0] as { owner_invoice_lines: { recognized_on: string } };
    deduction.owner_invoice_lines.recognized_on = date;
    expect((await readPaymentTiming(scope)).charges[0]).toMatchObject({ canCorrect: false, expenseDate: day });
  });

  it("respects the exclusive ownership end date and refuses ambiguous existing assignments", async () => {
    const { roster, queue } = setup();
    roster.assignments.push({ ...owner, person_id: "prior", started_on: "2026-09-01", ended_on: scope.monthStart });
    expect((await readPaymentTiming(scope)).receipts).toHaveLength(2);
    queue.find(row => row.source_line_id === "rent")!.allocation_state = "blocked";
    await expect(readPaymentTiming(scope)).rejects.toThrow(/assignment/);
  });

  it("keeps co-owner and mixed payments out of the suggested receipts", async () => {
    const { roster, rows } = setup();
    roster.assignments.push({ ...owner, person_id: "second-owner" });
    expect((await readPaymentTiming(scope)).receipts).toEqual([]);
    roster.assignments.pop();
    rows.tenant_invoice_payment_allocations = [{ ...rent("rent"), signed_amount: "250.00" }];
    expect((await readPaymentTiming(scope)).receipts).toEqual([]);
  });

  it("refuses other organizations, missing generation, invalid dates and unrelated accounts before loading charges", async () => {
    const { rpc, roster } = setup();
    mocks.auth.mockResolvedValueOnce({ organizationId: "other", organizationSlug: "pilot" });
    await expect(readPaymentTiming(scope)).rejects.toThrow();
    await expect(readPaymentTiming({ ...scope, expectedGeneration: undefined })).rejects.toThrow();
    await expect(readPaymentTiming({ ...scope, monthStart: "2026-00-01" })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
    roster.assignments.length = 0;
    await expect(readPaymentTiming(scope)).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects drift, repeated sources, incomplete details and mismatched cash dates", async () => {
    const { queue, rows, capacity } = setup();
    queue.push(queue[0]);
    await expect(readPaymentTiming(scope)).rejects.toThrow(/repeated/);
    queue.pop();
    queue[0].gross_signed_amount = "-33.00";
    await expect(readPaymentTiming(scope)).rejects.toThrow(/deduction changed/);
    queue[0].gross_signed_amount = "-14.52";
    capacity.as_of_date = "2026-10-01";
    await expect(readPaymentTiming(scope)).rejects.toThrow();
    capacity.as_of_date = day;
    rows.ips_expense_responsibilities.length = 0;
    await expect(readPaymentTiming(scope)).rejects.toThrow(/Expense details/);
  });
});
