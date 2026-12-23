import "server-only";

import { unstable_rethrow } from "next/navigation";
import { loadNotClearEntries } from "@/features/finance-operations/data/not-clear-entries";
import { loadRentInvoicePage } from "@/features/finance-operations/data/rent-invoice-page";
import { getBillsAfterLeaseEnd, loadLeasesNeedingRenewal } from "@/features/leases/data/lease-endings";
import type { DepositDueRow, LeaseEndingRow, RentDueRow, TodayData, TodayList } from "@/features/today/today.types";
import { createSupabaseServerClient } from "@/lib/db/server";
import { readAllRows, readAllRowsByIds } from "@/lib/db/read-all-rows";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type LeaseLabel = { propertyLabel: string; status: string; tenantLabel: string; unitLabel: string };

export async function getTodayData(organizationId: string): Promise<TodayData> {
  const [rent, check, leases, deposits] = await Promise.all([
    settle(() => loadRentDue(organizationId)),
    settle(() => loadNotClearEntries(organizationId)),
    settle(() => loadLeasesEnding(organizationId)),
    settle(() => loadDepositsDue(organizationId)),
  ]);
  return { check, deposits, leases, rent };
}

async function settle<T>(read: () => Promise<T[]>): Promise<TodayList<T>> {
  try {
    return { rows: await read(), status: "ready" };
  } catch (error) {
    unstable_rethrow(error);
    console.error("Today list did not load", error);
    return { status: "failed" };
  }
}

async function loadRentDue(organizationId: string): Promise<RentDueRow[]> {
  const supabase = await createSupabaseServerClient();
  const invoices = await loadOpenInvoices(supabase, organizationId);
  const [labels, lateBills] = await Promise.all([
    loadLeaseLabels(supabase, organizationId, invoices.map((invoice) => invoice.lease_id!)),
    getBillsAfterLeaseEnd(organizationId),
  ]);
  const lateBillIds = new Set(lateBills.map((bill) => bill.invoiceId));

  return invoices
    .map((invoice) => ({
      ...unitOf(labels.get(invoice.lease_id!)),
      balanceDue: Number(invoice.balance_due),
      billedAfterLeaseEnd: lateBillIds.has(invoice.id!),
      dueDate: invoice.due_date!,
      invoiceId: invoice.id!,
      leaseId: invoice.lease_id!,
      month: invoice.billing_period_start!.slice(0, 7),
      paidToOwner: invoice.collection_route === "direct_to_owner",
      partlyPaid: invoice.payment_status === "partly_paid",
      tenantLabel: invoice.recipient_label!,
      totalAmount: Number(invoice.total_amount),
    }))
    .sort((left, right) => byUnit(left, right) || left.month.localeCompare(right.month));
}

async function loadOpenInvoices(supabase: Client, organizationId: string) {
  const invoices = new Map<string, Awaited<ReturnType<typeof loadRentInvoicePage>>["invoices"][number]>();
  let page = 1;
  let totalPages = 1;
  let totalCount = 0;
  do {
    const result = await loadRentInvoicePage(supabase, organizationId, null, {
      due: "all", overdueDays: "all", page, propertyId: undefined, query: "", sort: "due_asc", status: "open",
    });
    for (const invoice of result.invoices) invoices.set(invoice.id!, invoice);
    ({ totalCount, totalPages } = result.page.pagination);
    page += 1;
  } while (page <= totalPages);
  // A payment saved between two pages can move a bill. Never show a partial list as complete.
  if (invoices.size !== totalCount) throw new Error("Rent bills changed while the list was loading.");
  return [...invoices.values()];
}

async function loadLeasesEnding(organizationId: string): Promise<LeaseEndingRow[]> {
  const endings = await loadLeasesNeedingRenewal(organizationId);
  const labels = await loadLeaseLabels(
    await createSupabaseServerClient(), organizationId, endings.map((lease) => lease.leaseId),
  );
  return endings.map((lease) => ({
    ...unitOf(labels.get(lease.leaseId)),
    endDate: lease.endDate,
    leaseId: lease.leaseId,
  }));
}

async function loadDepositsDue(organizationId: string): Promise<DepositDueRow[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await readAllRows((from, to) => supabase
    .from("lease_deposits")
    .select("id, lease_id, amount")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .gt("amount", 0)
    .is("archived_at", null)
    .order("id")
    .range(from, to));
  if (error) throw new Error(`Could not load deposits: ${error.message}`);
  const deposits = data ?? [];
  const labels = await loadLeaseLabels(supabase, organizationId, deposits.map((deposit) => deposit.lease_id));

  return deposits
    .map((deposit) => {
      const lease = labels.get(deposit.lease_id);
      return {
        ...unitOf(lease),
        amount: Number(deposit.amount),
        depositId: deposit.id,
        leaseEnded: lease?.status === "ended" || lease?.status === "terminated",
        leaseId: deposit.lease_id,
      };
    })
    .sort((left, right) => Number(right.leaseEnded) - Number(left.leaseEnded) || byUnit(left, right));
}

async function loadLeaseLabels(supabase: Client, organizationId: string, leaseIds: string[]) {
  const leases = await readAllRowsByIds(leaseIds, (ids, from, to) => supabase
    .from("current_leases")
    .select("id, property_id, unit_id, tenant_name, status")
    .eq("organization_id", organizationId)
    .in("id", ids)
    .order("id")
    .range(from, to));
  if (leases.error) throw new Error(`Could not load leases: ${leases.error.message}`);
  const leaseRows = leases.data ?? [];
  const [properties, units] = await Promise.all([
    readAllRowsByIds(leaseRows.flatMap((lease) => lease.property_id ?? []), (ids, from, to) => supabase
      .from("properties").select("id, code, name")
      .eq("organization_id", organizationId).in("id", ids).order("id").range(from, to)),
    readAllRowsByIds(leaseRows.flatMap((lease) => lease.unit_id ?? []), (ids, from, to) => supabase
      .from("units").select("id, unit_number")
      .eq("organization_id", organizationId).in("id", ids).order("id").range(from, to)),
  ]);
  const failed = properties.error ?? units.error;
  if (failed) throw new Error(`Could not load units: ${failed.message}`);
  const propertyById = new Map((properties.data ?? []).map((property) => [property.id, property]));
  const unitById = new Map((units.data ?? []).map((unit) => [unit.id, unit.unit_number]));

  return new Map<string, LeaseLabel>(leaseRows.flatMap((lease) => {
    if (!lease.id) return [];
    const property = propertyById.get(lease.property_id ?? "");
    return [[lease.id, {
      propertyLabel: property ? `${property.code} · ${property.name}` : "Property not available",
      status: lease.status ?? "",
      tenantLabel: lease.tenant_name ?? "",
      unitLabel: unitById.get(lease.unit_id ?? "") ?? (lease.unit_id ? "Unit not available" : property?.name ?? "Whole property"),
    }]];
  }));
}

function unitOf(lease: LeaseLabel | undefined) {
  return {
    propertyLabel: lease?.propertyLabel ?? "Property not available",
    tenantLabel: lease?.tenantLabel ?? "",
    unitLabel: lease?.unitLabel ?? "Unit not available",
  };
}

function byUnit(left: { unitLabel: string }, right: { unitLabel: string }) {
  return left.unitLabel.localeCompare(right.unitLabel, "en", { numeric: true });
}
