"use server";

import { z } from "zod";
import { requireOwnerBalanceReadContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { readReportSource, readReportSourceBatches, readReportSourceById } from "@/features/reports/data/report-source-completeness";
import { canonicalizeSignedOwnerOpeningAmount } from "./owner-balance.money";
import type { TimingCharge, TimingFacts, TimingFunding, TimingReceipt, TimingScope } from "./payment-timing";
import { isStatementReportEnabled } from "./statement-report-enabled";

const inputSchema = z.object({
  propertyId: z.string().uuid(), ownerPersonId: z.string().uuid(),
  monthStart: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/),
  expectedGeneration: z.number().int().min(0).max(2147483647).optional(),
});
const accountSchema = z.object({
  properties: z.array(z.object({ id: z.string() })),
  assignments: z.array(z.object({
    property_id: z.string(), person_id: z.string(), started_on: z.string().nullable(), ended_on: z.string().nullable(),
  })),
  units: z.array(z.object({ id: z.string(), property_id: z.string(), unit_number: z.string() })),
});

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type ReadScope = TimingScope & {
  organizationId: string;
  end: string;
  units: Map<string, string>;
  client: Client;
  canCorrect: boolean;
};
type Queue = Awaited<ReturnType<typeof readQueue>>;

function cents(value: string) {
  return Number(canonicalizeSignedOwnerOpeningAmount(value).replace(".", ""));
}

function readQueue({ organizationId, propertyId, monthStart, end, client }: ReadScope) {
  return readReportSource("Owner funds and deductions", (from, to) =>
    client.rpc("get_owner_event_allocation_queue", {
      p_organization_id: organizationId, p_property_id: propertyId, p_period_start: monthStart,
      p_period_end: end, p_currency: "USD",
    }, { count: "exact" }).in("source_type", ["owner_invoice_payment", "tenant_rent_receipt"])
      .order("source_type").order("source_line_id").range(from, to),
    row => row.source_type + ":" + row.source_line_id);
}

async function readCharges({ client, organizationId, propertyId, ownerPersonId, monthStart, units, canCorrect }: ReadScope, queue: Queue) {
  // Direct payments and deductions from held money share a queue type.
  // Match the held-money source itself and its invoice's explicit owner.
  const pending = new Map(queue.filter(q => q.source_type === "owner_invoice_payment" &&
    q.allocation_state !== "allocated" && !q.allocation_set_id).map(q => [q.source_line_id, q]));
  const [cash, reversals] = await Promise.all([
    readReportSourceBatches("Owner deductions", pending.keys(), ids => readReportSourceById("Owner deductions", (from, to) =>
      client.from("owner_charge_cash_allocations")
        .select("id,allocation_date,amount::text,owner_invoice_line_id,owner_invoice_lines!inner(invoice_id,recognized_on,description,customer_label,source_id,source_type,owner_invoices!inner(owner_person_id,currency,lifecycle))", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId).in("id", ids).is("reversal_of_id", null)
        .eq("owner_invoice_lines.owner_invoices.owner_person_id", ownerPersonId)
        .eq("owner_invoice_lines.owner_invoices.currency", "USD").eq("owner_invoice_lines.owner_invoices.lifecycle", "issued")
        .order("id").range(from, to)), row => row.id),
    // An unassigned original can have a reversal in a later month.
    readReportSourceBatches("Reversed deductions", pending.keys(), ids => readReportSourceById("Reversed deductions", (from, to) =>
      client.from("owner_charge_cash_allocations").select("id,reversal_of_id", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId)
        .in("reversal_of_id", ids).order("id").range(from, to)), row => row.id),
  ]);
  const removed = new Set(reversals.map(r => r.reversal_of_id));
  const active = cash.filter(row => !removed.has(row.id));
  const sourceIds = (type: string) => active.flatMap(row => row.owner_invoice_lines.source_type === type ? [row.owner_invoice_lines.source_id] : []);
  const [expenses, fees] = await Promise.all([
    readReportSourceBatches("Expense details", sourceIds("owner_expense"), ids => readReportSourceById("Expense details", (from, to) =>
      client.from("ips_expense_responsibilities").select("id,owner_invoice_line_id,responsibility,finance_expense_items!inner(unit_id,description,invoice_date,paid_date,status,archived_at,currency)", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId)
        .in("id", ids).order("id").range(from, to)), row => row.id),
    readReportSourceBatches("Fee details", sourceIds("management_fee"), ids => readReportSourceById("Fee details", (from, to) =>
      client.from("management_fee_occurrences").select("id,lease_id,leases!inner(unit_id)", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId)
        .in("id", ids).order("id").range(from, to)), row => row.id),
  ]);
  const costs = new Map(expenses.map(row => [row.id, row]));
  const feeById = new Map(fees.map(row => [row.id, row]));
  return active.map((row): TimingCharge => {
    const q = pending.get(row.id);
    const line = row.owner_invoice_lines;
    const amount = cents(row.amount);
    if (!q || q.source_id !== line.invoice_id || amount <= 0 || cents(q.gross_signed_amount) !== -amount) {
      throw new Error("The owner deduction changed. Reload the statement.");
    }
    const charge = { id: row.id, lineId: row.owner_invoice_line_id, date: q.event_date, amount };
    if (line.source_type === "management_fee") {
      const fee = feeById.get(line.source_id);
      if (!fee) throw new Error("Fee details are unavailable.");
      return { ...charge, kind: "fee", label: "Management fee", leaseId: fee.lease_id, unit: units.get(fee.leases.unit_id ?? "") };
    }
    const cost = costs.get(line.source_id);
    if (!cost || cost.owner_invoice_line_id !== charge.lineId || row.allocation_date !== q.event_date) {
      throw new Error("Expense details changed. Reload the statement.");
    }
    const expense = cost.finance_expense_items;
    return { ...charge, kind: "expense", unit: units.get(expense.unit_id ?? ""),
      expenseDate: expense.paid_date ?? undefined,
      canCorrect: canCorrect && cost.responsibility === "owner" && expense.status === "paid" && !expense.archived_at &&
        expense.currency === "USD" && line.owner_invoices.currency === "USD" &&
        expense.paid_date != null && expense.paid_date >= monthStart && expense.paid_date <= charge.date &&
        line.recognized_on >= monthStart && line.recognized_on <= charge.date,
      label: expense.description || line.description || line.customer_label };
  });
}

async function readReceipts({ client, organizationId, propertyId, monthStart, end, units }: ReadScope, queue: Queue,
  isSoleOwner: (date: string) => boolean) {
  const rows = await readReportSourceById("Rent receipts", (from, to) =>
    client.from("tenant_invoice_payment_allocations")
      .select("id,payment_id,invoice_id,signed_amount::text,tenant_invoice_payments!inner(received_date,amount::text),tenant_invoices!inner(unit_id,property_id,billing_period_start),tenant_invoice_lines!inner(line_type,finance_category_id)", { count: "exact" })
      .eq("organization_id", organizationId).eq("tenant_invoices.property_id", propertyId)
      .eq("tenant_invoices.lifecycle", "issued").eq("tenant_invoices.collection_route", "through_ips")
      .eq("tenant_invoices.currency", "USD").is("reversal_of_allocation_id", null)
      .is("tenant_invoice_payments.reversal_of_id", null).in("tenant_invoice_lines.line_type", ["rent", "other"])
      .gte("tenant_invoice_payments.received_date", monthStart).lte("tenant_invoice_payments.received_date", end)
      .order("id").range(from, to));
  const [reversals, mappings] = await Promise.all([
    readReportSourceBatches("Receipt reversals", rows.map(r => r.payment_id), ids => readReportSourceById("Receipt reversals", (from, to) =>
      client.from("tenant_invoice_payments").select("id,reversal_of_id", { count: "exact" })
        .eq("organization_id", organizationId).in("reversal_of_id", ids).order("id").range(from, to)), row => row.id),
    // Match the paid-rent review's rental-income mapping, never a free-text label.
    readReportSourceBatches("Rental categories", rows.flatMap(({ tenant_invoice_lines: l }) =>
      l.line_type === "other" && l.finance_category_id ? [l.finance_category_id] : []), ids =>
      readReportSource("Rental categories", (from, to) =>
        client.from("finance_account_category_links").select("category_id,finance_accounts!inner(system_role)", { count: "exact" })
          .eq("organization_id", organizationId).eq("finance_accounts.system_role", "rental_income")
          .in("category_id", ids).order("category_id").range(from, to), row => row.category_id), row => row.category_id),
  ]);
  const removed = new Set(reversals.map(row => row.reversal_of_id));
  const rentalCategories = new Set(mappings.map(m => m.category_id));
  const rents = new Map(queue.filter(q => q.source_type === "tenant_rent_receipt").map(q => [q.source_line_id, q]));
  const receipts: TimingReceipt[] = [];
  for (const row of rows) {
    const { received_date: date, amount } = row.tenant_invoice_payments;
    const { line_type: kind, finance_category_id: category } = row.tenant_invoice_lines;
    if (removed.has(row.payment_id) || !isSoleOwner(date) || !row.signed_amount || cents(amount) !== cents(row.signed_amount)) continue;
    if (kind !== "rent" && !(kind === "other" && category && rentalCategories.has(category))) continue;
    const q = rents.get(row.id);
    if (q && (kind !== "rent" || !["pending", "allocated"].includes(q.allocation_state) ||
        (q.allocation_state === "allocated") !== !!q.allocation_set_id)) {
      throw new Error("The rent assignment needs a fresh review.");
    }
    if (kind === "rent" && (!q || q.source_id !== row.payment_id || q.event_date !== date || cents(q.gross_signed_amount) !== cents(amount))) {
      throw new Error("The rent receipt changed. Reload the statement.");
    }
    receipts.push({ invoiceId: row.invoice_id, billingMonth: row.tenant_invoices.billing_period_start, amount: cents(amount), date, kind,
      unit: units.get(row.tenant_invoices.unit_id ?? ""), assigned: q?.allocation_state === "allocated" });
  }
  return receipts;
}

async function readCash({ client, organizationId, propertyId, ownerPersonId }: ReadScope, charges: TimingCharge[]) {
  const dates = [...new Set(charges.map(charge => charge.date))];
  const cash: Record<string, number> = {};
  for (let i = 0; i < dates.length; i += 4) {
    await Promise.all(dates.slice(i, i + 4).map(async date => {
      const { data, error } = await client.rpc("get_owner_available_withdrawal", {
        p_organization_id: organizationId, p_property_id: propertyId,
        p_owner_person_id: ownerPersonId, p_currency: "USD", p_as_of_date: date,
      });
      if (error) throw new Error("Unable to verify owner funds.");
      const capacity = z.object({
        organization_id: z.literal(organizationId), property_id: z.literal(propertyId), owner_person_id: z.literal(ownerPersonId),
        currency: z.literal("USD"), as_of_date: z.literal(date), authoritative_held_cash: z.string(), committed_reserved: z.string(),
      }).parse(data);
      // Historical withdrawal permission is null even when the ledger is complete.
      cash[date] = Math.max(0, cents(capacity.authoritative_held_cash) - cents(capacity.committed_reserved));
    }));
  }
  return cash;
}

async function readFunding({ client, organizationId, propertyId, ownerPersonId, monthStart, end, units }: ReadScope,
  permissions: Pick<TimingFunding, "canAdd" | "canEdit">): Promise<TimingFunding> {
  const rows = await readReportSourceById("Owner contributions", (from, to) =>
    client.from("owner_cash_events").select("id,event_date,amount::text,unit_id,reference,reason,corrects_event_id", { count: "exact" })
      .eq("organization_id", organizationId).eq("property_id", propertyId).eq("owner_person_id", ownerPersonId)
      .eq("currency", "USD").eq("event_type", "owner_contribution").is("reversal_of_id", null)
      .gte("event_date", monthStart).lte("event_date", end).order("id").range(from, to));
  // Reversals can be recorded outside the selected month. A corrected replacement
  // remains eligible; corrects_event_id is deliberately not excluded.
  const reversals = await readReportSourceBatches("Reversed owner contributions", rows.map(row => row.id), ids =>
    readReportSourceById("Reversed owner contributions", (from, to) =>
      client.from("owner_cash_events").select("id,reversal_of_id", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId).eq("owner_person_id", ownerPersonId)
        .eq("currency", "USD").eq("event_type", "owner_contribution")
        .in("reversal_of_id", ids).order("id").range(from, to)), row => row.id);
  const removed = new Set(reversals.map(row => row.reversal_of_id));
  const entries = rows.filter(row => !removed.has(row.id)).map(row => ({
    id: row.id, date: row.event_date, amount: cents(row.amount), unitId: row.unit_id,
    // Long original notes cannot fit in the replacement's 240-character reference.
    reference: row.corrects_event_id && row.reason.length <= 240 ? row.reference : row.reference ?? row.reason,
  })).filter(row => row.amount > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { ...permissions, units: [...units].map(([id, label]) => ({ id, label })), entries };
}

export async function readPaymentTiming(input: TimingScope): Promise<TimingFacts> {
  const context = await requireOwnerBalanceReadContext();
  const { organizationId } = context;
  if (organizationId !== PILOT_ORGANIZATION_ID || !isStatementReportEnabled(context)) throw new Error("Payment review unavailable.");
  const scope = inputSchema.parse(input);
  const canCorrect = context.role === "super_admin" && context.capabilities.canCorrectFinance && context.capabilities.canOperateFinance;
  const permissions = {
    canAdd: context.capabilities?.canOperateFinance === true,
    canEdit: context.capabilities?.canCorrectFinance === true && context.capabilities?.canOperateFinance === true,
  };
  return withFinancialReadContext(organizationId, async session => {
    if (session.enforced && scope.expectedGeneration === undefined) throw new Error("Reload the financial session.");
    const client = await createSupabaseServerClient();
    const result = await client.rpc("get_owner_account_read_context", {
      p_organization_id: organizationId, p_requested_property_id: scope.propertyId,
    });
    if (result.error) throw new Error("Unable to verify the owner account.");
    const context = accountSchema.parse(result.data);
    const endDate = new Date(scope.monthStart + "T00:00:00Z");
    endDate.setUTCMonth(endDate.getUTCMonth() + 1, 0);
    const end = endDate.toISOString().slice(0, 10);
    const assignments = context.assignments.filter(a => a.property_id === scope.propertyId && a.started_on &&
      a.started_on <= end && (!a.ended_on || a.ended_on > scope.monthStart));
    if (!context.properties.some(p => p.id === scope.propertyId) || !assignments.some(a => a.person_id === scope.ownerPersonId)) {
      throw new Error("Select the owner for this property and month.");
    }
    const units = new Map(context.units.filter(u => u.property_id === scope.propertyId).map(u => [u.id, u.unit_number]));
    const read = { ...scope, organizationId, end, units, client, canCorrect };
    const [queue, funding] = await Promise.all([
      readQueue(read),
      // Contribution details are supplementary: an unavailable source must not
      // prevent staff reviewing the expense dates and available cash.
      readFunding(read, permissions).catch(() => undefined),
    ]);
    const [charges, receipts] = await Promise.all([
      readCharges(read, queue),
      readReceipts(read, queue, date => {
        const roster = assignments.filter(a => a.started_on! <= date && (!a.ended_on || a.ended_on > date));
        return roster.length === 1 && roster[0].person_id === scope.ownerPersonId;
      }),
    ]);
    return { charges, receipts, cashByDate: await readCash(read, charges), funding };
  }, scope.monthStart, scope.expectedGeneration);
}
