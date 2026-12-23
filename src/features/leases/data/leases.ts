import { readCompleteRows } from "@/lib/db/complete-read";
import { compareUnitNames } from "@/lib/unit-order";
import { needsBoundedSearch, readBoundedSearch } from "@/lib/search/bounded-register";
import { loadPortfolioSearch } from "@/lib/search/portfolio.server";
import type { PortfolioSearch } from "@/lib/search/portfolio";
import { createSupabaseServerClient } from "@/lib/db/server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { formatExactCents, parseExactMoneyToCents } from "@/features/finance/data/property-cash-events.money";
import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { measureWorkspaceRead } from "@/lib/observability/workspace-performance.server";
import { readAllRows, readAllRowsByIds } from "@/lib/db/read-all-rows";
import { isMissingSchemaObjectMessage } from "@/lib/db/schema-errors";
import { toRecentChange } from "@/features/activity/recent-changes";
import type { CurrencyCode } from "@/lib/money/format";
import {
  getLeaseEndDateScope,
  parseLeaseSearchParams,
} from "@/features/leases/lease.filters";
import {
  buildLeaseSummary,
  type LeaseDepositRow,
  type LeaseDocumentRow,
  type LeaseOccupancyRow,
  type LeasePartyRow,
  type LeasePropertyRow,
  type LeaseRow,
  type LeaseTermRow,
  type LeaseTimelineRow,
  type LeaseUnitRow,
} from "@/features/leases/data/lease-summary";
import type {
  LeasePagination,
  LeaseBillingFormConfig,
  LeaseBillingRule,
  HistoricalRentCorrectionCandidate,
  LeasePropertyOption,
  LeaseSummary,
  LeaseUnitOption,
  LeaseViewQuery,
} from "@/features/leases/lease.types";
import {
  formatPropertyOptionLabel,
  formatUnitOptionLabel,
} from "@/lib/entity-option-labels";
import { getPersonSelectOptions } from "@/features/people/data/person-options";
import { documentDownloadUrl } from "@/lib/uploads/document-download";
import {
  getCalendarDateInTimeZone,
  getLeaseBillingRuleState,
} from "@/features/leases/lease-billing-rule-state";
import { loadScopedLeaseContext, parseScopedLeaseReadiness, parseScopedLeaseRows } from "@/features/leases/data/scoped-lease-context";
import type { ScopedBillingTerm } from "@/features/finance-operations/data/scoped-finance-context";

export { getCalendarDateInTimeZone } from "@/features/leases/lease-billing-rule-state";

type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;
type OptionalLeaseBackboneResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};
type RentPolicyCalendarDateRow = {
  effective_from: string;
  rent_calculation_timezone: string | null;
  version_number: number;
};
type LeaseBillingTermRow = ScopedBillingTerm;
type LeaseBillingRuleRow = LeaseBillingRule & { lease_id: string };
type LeaseAvailabilityLeaseRow = {
  archived_at: string | null;
  id: string;
  unit_id: string | null;
};
type LeaseAvailabilityTermRow = {
  archived_at: string | null;
  end_date: string;
  lease_id: string;
  start_date: string;
  status: string;
};
const BLOCKING_LEASE_TERM_STATUSES = new Set(["active", "draft", "upcoming"]);

export async function getLeasesScreenData(
  organizationId: string,
  viewQuery: LeaseViewQuery = parseLeaseSearchParams({}),
) {
  return measureWorkspaceRead("leases", () => withFinancialReadContext(organizationId, async (financialContext) => {
    const result = await loadLeasesScreenData(organizationId, viewQuery);
    return { ...result, financialGeneration: financialContext.generation,
      leases: result.leases.map(lease => ({ ...lease, financialGeneration: financialContext.generation })) };
  }));
}

async function loadLeasesScreenData(organizationId: string, viewQuery: LeaseViewQuery) {
  const supabase = await createSupabaseServerClient();
  const [
    readContext,
    tenantOptions,
    billingFormConfig,
  ] =
    await Promise.all([
      loadScopedLeaseContext(supabase, organizationId),
      viewQuery.leaseId
        ? getPersonSelectOptions({ organizationId, roles: ["tenant"] })
        : Promise.resolve([]),
      loadLeaseBillingFormConfig(supabase, organizationId, Boolean(viewQuery.leaseId)),
    ]);
  const readinessClock = new Date();
  const readinessDate = getCalendarDateInTimeZone(
    readinessClock,
    billingFormConfig.operationalTimezone,
  );

  const properties = readContext.properties;
  const units = readContext.units;

  const reservationsByUnitId = buildLeaseUnitReservations(
    readContext.availability_leases,
    readContext.availability_terms,
  );
  const portfolio = viewQuery.query.trim() ? await loadPortfolioSearch(supabase, organizationId) : undefined;
  const propertiesById = indexById(properties);
  const unitsById = indexById(units);
  const unitOptions = toUnitOptions(
    units,
    propertiesById,
    reservationsByUnitId,
  );
  const searchGroups = viewQuery.leaseId ? [] : buildLeaseSearchFilters(viewQuery, { properties, units, propertiesById, portfolio });
  const buildFilteredLeasesQuery = ({
    count,
    currency,
    head = false,
    sort = viewQuery.sort,
    filters = searchGroups,
  }: {
    filters?: string[];
    count?: "exact";
    currency?: CurrencyCode;
    head?: boolean;
    sort?: LeaseViewQuery["sort"] | "none";
  } = {}) => {
    const selectOptions: { count?: "exact"; head?: boolean } = {};

    if (count) {
      selectOptions.count = count;
    }

    if (head && !needsBoundedSearch(searchGroups)) {
      selectOptions.head = true;
    }

    let leasesQuery = supabase.rpc(
      "get_scoped_leases_with_effective_rent",
      {
        p_effective_date: readinessDate,
        p_organization_id: organizationId,
      },
      selectOptions,
    );

    if (viewQuery.archiveState === "active") {
      leasesQuery = leasesQuery.is("archived_at", null);
    } else if (viewQuery.archiveState === "archived") {
      leasesQuery = leasesQuery.not("archived_at", "is", null);
    }

    if (viewQuery.leaseId) {
      leasesQuery = leasesQuery.eq("id", viewQuery.leaseId);
    } else {
      if (viewQuery.propertyId !== "all") {
        leasesQuery = leasesQuery.eq("property_id", viewQuery.propertyId);
      }

      if (viewQuery.unitId !== "all") {
        leasesQuery = leasesQuery.eq("unit_id", viewQuery.unitId);
      }

      if (viewQuery.status === "current") {
        leasesQuery = leasesQuery.in("status", ["active", "notice_given"]);
      } else if (viewQuery.status !== "all") {
        leasesQuery = leasesQuery.eq("status", viewQuery.status);
      }

      if (viewQuery.tenantStatus === "missing") {
        leasesQuery = leasesQuery.is("primary_tenant_person_id", null);
      }

      const endDateScope = getLeaseEndDateScope(viewQuery);

      if (endDateScope.from) {
        leasesQuery = leasesQuery.gte("lease_end_date", endDateScope.from);
      }

      if (endDateScope.before) {
        leasesQuery = leasesQuery.lt("lease_end_date", endDateScope.before);
      }
    }

    if (currency) {
      leasesQuery = leasesQuery.eq("monthly_rent_currency", currency);
    }

    for (const filter of filters) leasesQuery = leasesQuery.or(filter);

    if (sort === "none") {
      return leasesQuery;
    }

    if (viewQuery.archiveState === "all" && sort !== "rent_desc") {
      leasesQuery = leasesQuery.order("archived_at", {
        ascending: true,
        nullsFirst: true,
      });
    }

    if (sort === "end_asc") {
      return leasesQuery
        .order("lease_end_date", { ascending: true })
        .order("tenant_name", { ascending: true });
    }

    if (sort === "tenant_asc") {
      return leasesQuery
        .order("tenant_name", { ascending: true })
        .order("lease_start_date", { ascending: false });
    }

    if (sort === "rent_desc") {
      return leasesQuery
        .order("monthly_rent_amount", { ascending: false })
        .order("tenant_name", { ascending: true });
    }

    return leasesQuery
      .order("lease_start_date", { ascending: false })
      .order("tenant_name", { ascending: true });
  };

  // Units live outside the lease list, and "802" must come before "1002", so
  // unit order is worked out here from every matching lease.
  const readLeasesByUnit = async (from: number, to: number) => {
    const rows = await readCompleteRows<LeaseRow>({
      context: "Could not load leases",
      getRowId: (row) => row.id,
      compareRows: (previous, current) => previous.id.localeCompare(current.id),
      readPage: async (start, end) => {
        const result = await readBoundedSearch(searchGroups,
          (first, last, filters) => buildFilteredLeasesQuery({ count: "exact", filters, sort: "none" }).order("id").range(first, last),
          start, end, page => parseScopedLeaseRows(page.data));
        return { count: result.count, data: result.error ? null : parseScopedLeaseRows(result.data), error: result.error };
      },
    });
    const unitName = (row: LeaseRow) => (row.unit_id ? unitsById.get(row.unit_id)?.unit_number : null);
    const propertyName = (row: LeaseRow) => propertiesById.get(row.property_id)?.name;
    rows.sort((left, right) =>
      Number(Boolean(left.archived_at)) - Number(Boolean(right.archived_at)) ||
      compareUnitNames(unitName(left), unitName(right)) ||
      compareUnitNames(propertyName(left), propertyName(right)) ||
      right.lease_start_date.localeCompare(left.lease_start_date) ||
      left.id.localeCompare(right.id));
    return { count: rows.length, data: rows.slice(from, to + 1), error: null };
  };

  const buildLeasesQuery = (options: Parameters<typeof buildFilteredLeasesQuery>[0] = {}) => {
    const range = (from: number, to: number) => viewQuery.sort === "unit_asc" && !viewQuery.leaseId ? readLeasesByUnit(from, to) : readBoundedSearch(searchGroups,
      (start, end, filters) => buildFilteredLeasesQuery({ ...options, filters }).order("id").range(start, end),
      from, to, result => parseScopedLeaseRows(result.data));
    return { range };
  };

  const toLeaseSummaries = (rows: LeaseRow[]) =>
    rows.map((lease) =>
      buildLeaseSummary({
        lease,
        property: propertiesById.get(lease.property_id),
        unit: lease.unit_id ? unitsById.get(lease.unit_id) : undefined,
      }),
    );

  // Rent is USD-only, so the database can sort and page it directly. Fetching
  // the entire prefix would silently truncate deep pages at the server row cap.
  let range = getRange(viewQuery.page, viewQuery.pageSize);
  let leasesResult = await buildLeasesQuery({ count: "exact" }).range(
    range.from,
    range.to,
  );

  if (leasesResult.error) {
    throw new Error(`Could not load leases: ${leasesResult.error.message}`);
  }

  let pagination = buildLeasePagination({
    page: viewQuery.page,
    pageSize: viewQuery.pageSize,
    totalCount: leasesResult.count ?? leasesResult.data?.length ?? 0,
  });

  if (pagination.page !== viewQuery.page) {
    range = getRange(pagination.page, viewQuery.pageSize);
    leasesResult = await buildLeasesQuery({ count: "exact" }).range(
      range.from,
      range.to,
    );

    if (leasesResult.error) {
      throw new Error(`Could not load leases: ${leasesResult.error.message}`);
    }

    pagination = buildLeasePagination({
      page: pagination.page,
      pageSize: viewQuery.pageSize,
      totalCount: leasesResult.count ?? leasesResult.data?.length ?? 0,
    });
  }

  const leases = toLeaseSummaries(parseScopedLeaseRows(leasesResult.data));

  return {
    billingFormConfig,
    leases: await enrichLeaseSummaries({
      leases,
      loadRentReadiness: Boolean(viewQuery.leaseId),
      organizationId,
      propertiesById,
      readinessDate,
      readinessClock,
      supabase,
      unitsById,
    }),
    pagination,
    propertyOptions: toPropertyOptions(properties),
    tenantOptions,
    unitOptions,
  };
}

export async function getHistoricalRentCorrectionCandidates(
  organizationId: string,
  leaseId: string,
  options: {
    currentPeriodOnly?: boolean;
    rentBusinessDate?: string;
  } = {},
): Promise<HistoricalRentCorrectionCandidate[]> {
  return withFinancialReadContext(organizationId, (context) =>
    loadHistoricalRentCorrectionCandidates(organizationId, leaseId, options, context.financial_start_date));
}

async function loadHistoricalRentCorrectionCandidates(
  organizationId: string,
  leaseId: string,
  options: { currentPeriodOnly?: boolean; rentBusinessDate?: string },
  financialStartDate: string | null,
): Promise<HistoricalRentCorrectionCandidate[]> {
  const supabase = await createSupabaseServerClient();
  const currentDate =
    options.rentBusinessDate ?? new Date().toISOString().slice(0, 10);
  const allowRepeat = organizationId === PILOT_ORGANIZATION_ID && !options.currentPeriodOnly;
  const { data: invoices, error: invoiceError } = await readAllRows((from, to) => {
    let invoiceQuery = supabase
    .from("tenant_invoice_balances")
    .select(
      "id, invoice_number, billing_period_start, billing_period_end, due_date, currency, payment_status, paid_through_ips, collected_by_owner",
    )
    .eq("organization_id", organizationId)
    .eq("lease_id", leaseId)
    .eq("lifecycle", "issued")
    .lte("billing_period_start", currentDate);
    if (financialStartDate) invoiceQuery = invoiceQuery.gte("billing_period_start", financialStartDate);
    if (options.currentPeriodOnly) {
      invoiceQuery = invoiceQuery.gte("billing_period_end", currentDate);
    }
    return invoiceQuery.order("billing_period_start", { ascending: false })
      .order("id").range(from, to);
  });

  if (invoiceError) {
    throw new Error(
      `Could not load historical rent correction periods: ${invoiceError.message}`,
    );
  }
  const invoiceIds = (invoices ?? [])
    .map((invoice) => invoice.id)
    .filter((invoiceId): invoiceId is string => Boolean(invoiceId));
  if (invoiceIds.length === 0) return [];

  let currentRentInvoiceIds: Set<string> | null = null;
  if (options.currentPeriodOnly || allowRepeat) {
    const { data: currentRentInvoices, error: currentRentInvoiceError } =
      await readAllRowsByIds(invoiceIds, (ids, from, to) => supabase
        .from("tenant_invoices")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("lease_id", leaseId)
        .eq("generation_source", "lease_rules_v1")
        .in("id", ids).order("id").range(from, to));
    if (currentRentInvoiceError) {
      throw new Error(
        `Could not load current rent invoice eligibility: ${currentRentInvoiceError.message}`,
      );
    }
    currentRentInvoiceIds = new Set(
      (currentRentInvoices ?? []).map((invoice) => invoice.id),
    );
  }

  const [{ data: lines, error: lineError }, { data: corrections, error: correctionError }, { data: fees, error: feeError }] =
    await Promise.all([
      readAllRowsByIds(invoiceIds, (ids, from, to) => {
        const query = supabase
        .from("tenant_invoice_lines")
        .select("id, invoice_id, amount, reversal_of_id, supersedes_line_id, correction_occurrence_id")
        .eq("organization_id", organizationId)
        .eq("line_type", "rent");
        if (!allowRepeat) query.is("reversal_of_id", null).is("supersedes_line_id", null);
        return query.in("invoice_id", ids).order("id").range(from, to);
      }),
      readAllRowsByIds(invoiceIds, (ids, from, to) => supabase
        .from("tenant_invoice_corrections")
        .select("id, tenant_invoice_id, action, corrected_due_date")
        .eq("organization_id", organizationId)
        .in("action", ["historical_rent", "management_fee"])
        .in("tenant_invoice_id", ids).order("id").range(from, to)),
      readAllRowsByIds(invoiceIds, (ids, from, to) => supabase.from("management_fee_occurrences")
        .select("id, tenant_invoice_id, amount")
        .eq("organization_id", organizationId)
        .in("tenant_invoice_id", ids).order("id").range(from, to)),
    ]);

  if (lineError) {
    throw new Error(`Could not load historical rent lines: ${lineError.message}`);
  }
  if (feeError) throw new Error(`Could not load issued management fees: ${feeError.message}`);
  if (correctionError) {
    throw new Error(
      `Could not load historical rent corrections: ${correctionError.message}`,
    );
  }

  // Confirming a paid manual invoice creates a lease fee and preserves the original invoice source.
  const confirmedFeeInvoices = new Set<string>();
  if (allowRepeat && currentRentInvoiceIds) {
    const manualFees = (fees ?? []).filter(fee => !currentRentInvoiceIds.has(fee.tenant_invoice_id));
    const { data: confirmations, error } = await readAllRowsByIds(
      manualFees.map(fee => fee.tenant_invoice_id),
      (ids, from, to) => supabase.from("activity_logs")
        .select("id, entity_id, fee_id:new_values->>feeId")
        .eq("organization_id", organizationId)
        .eq("entity_type", "tenant_invoice")
        .eq("action", "confirmed_monthly_rent")
        .in("entity_id", ids).order("id").range(from, to),
    );
    if (error) throw new Error(`Could not load confirmed monthly rent: ${error.message}`);
    const invoiceByFee = new Map(manualFees.map(fee => [fee.id, fee.tenant_invoice_id]));
    for (const confirmation of confirmations ?? []) {
      if (invoiceByFee.get(confirmation.fee_id) === confirmation.entity_id) {
        confirmedFeeInvoices.add(confirmation.entity_id);
      }
    }
  }

  const correctedInvoiceIds = new Set(
    (corrections ?? []).filter((correction) => correction.action === "historical_rent")
      .map((correction) => correction.tenant_invoice_id),
  );
  const feeCorrectedInvoiceIds = new Set(
    (corrections ?? []).filter((correction) => correction.action === "management_fee")
      .map((correction) => correction.tenant_invoice_id),
  );
  const reversedLines = new Set((lines ?? []).map(line => line.reversal_of_id).filter(Boolean));
  const rentCorrections = new Map((corrections ?? []).filter(row => row.action === "historical_rent").map(row => [row.id, row]));
  const feeCentsByInvoice = new Map<string, bigint>();
  for (const fee of fees ?? []) {
    feeCentsByInvoice.set(fee.tenant_invoice_id, (feeCentsByInvoice.get(fee.tenant_invoice_id) ?? BigInt(0)) + parseExactMoneyToCents(fee.amount));
  }
  const linesByInvoiceId = new Map<string, typeof lines>();
  for (const line of lines ?? []) {
    if (!line.invoice_id || line.reversal_of_id || reversedLines.has(line.id)) continue;
    const invoiceLines = linesByInvoiceId.get(line.invoice_id) ?? [];
    invoiceLines.push(line);
    linesByInvoiceId.set(line.invoice_id, invoiceLines);
  }

  return (invoices ?? []).flatMap((invoice) => {
    if (
      !invoice.id ||
      !invoice.invoice_number ||
      !invoice.billing_period_start ||
      !invoice.billing_period_end ||
      !invoice.due_date ||
      !invoice.currency ||
      !invoice.payment_status
    ) {
      return [];
    }
    const managementFeeOnly = confirmedFeeInvoices.has(invoice.id);
    if (currentRentInvoiceIds && !currentRentInvoiceIds.has(invoice.id) && !managementFeeOnly) return [];
    const rentLines = linesByInvoiceId.get(invoice.id) ?? [];
    if ((!allowRepeat && correctedInvoiceIds.has(invoice.id)) || rentLines.length !== 1) return [];
    const rentLine = rentLines[0];
    if (!rentLine) return [];
    const currentCorrection = rentLine.correction_occurrence_id ? rentCorrections.get(rentLine.correction_occurrence_id) : undefined;
    if (rentLine.supersedes_line_id && (!currentCorrection?.corrected_due_date || currentCorrection.tenant_invoice_id !== invoice.id)) return [];
    const effectiveDueDate = currentCorrection?.corrected_due_date ?? invoice.due_date;
    return [{
      billingPeriodEnd: invoice.billing_period_end,
      billingPeriodStart: invoice.billing_period_start,
      currency: invoice.currency,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number,
      originalDueDate: effectiveDueDate,
      originalDueDay: Number(effectiveDueDate.slice(8, 10)),
      originalRentAmount: Number(rentLine.amount),
      managementFeeOnly,
      managementFeeCorrected: !allowRepeat && feeCorrectedInvoiceIds.has(invoice.id),
      originalManagementFeeAmount: Number(formatExactCents(feeCentsByInvoice.get(invoice.id) ?? BigInt(0))),
      paymentStatus: invoice.payment_status,
      settledAmount:
        Number(invoice.paid_through_ips ?? 0) +
        Number(invoice.collected_by_owner ?? 0),
    }];
  });
}

async function enrichLeaseSummaries({
  leases,
  loadRentReadiness,
  organizationId,
  propertiesById,
  readinessDate,
  readinessClock,
  supabase,
  unitsById,
}: {
  leases: LeaseSummary[];
  loadRentReadiness: boolean;
  organizationId: string;
  propertiesById: Map<string, LeasePropertyRow>;
  readinessDate: string;
  readinessClock: Date;
  supabase: SupabaseServerClient;
  unitsById: Map<string, LeaseUnitRow>;
}) {
  if (leases.length === 0) {
    return leases;
  }

  const detailLeaseIds = leases.map((lease) => lease.id);
  const unitIds = new Set(
    leases
      .map((lease) => lease.unitId)
      .filter((unitId): unitId is string => Boolean(unitId)),
  );
  const wholePropertyIds = new Set(leases.filter((lease) => !lease.unitId).map((lease) => lease.propertyId));
  const [
    readContext,
    documentsResult,
    timelineResult,
    activityResult,
    ledgerResult,
    activationSchedulesResult,
    readinessResults,
  ] = await Promise.all([
    loadScopedLeaseContext(supabase, organizationId, detailLeaseIds),
    readAllRowsByIds(detailLeaseIds, (ids, from, to) => supabase
      .from("documents")
      .select(
        "id, lease_id, category, file_name, storage_path, mime_type, size_bytes, uploaded_at",
      )
      .eq("organization_id", organizationId)
      .in("lease_id", ids)
      .is("archived_at", null)
      .order("uploaded_at", { ascending: false })
      .order("id").range(from, to)),
    readAllRowsByIds(detailLeaseIds, (ids, from, to) => supabase
      .from("timeline_events")
      .select("id, lease_id, event_date, event_type, title")
      .eq("organization_id", organizationId)
      .in("lease_id", ids)
      .is("archived_at", null)
      .order("event_date", { ascending: false })
      .order("id", { ascending: false }).range(from, to)),
    readAllRowsByIds(detailLeaseIds, (ids, from, to) => supabase
      .from("activity_logs")
      .select(
        "id, entity_type, entity_id, action, previous_values, new_values, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("entity_type", "lease")
      .in("entity_id", ids)
      .order("created_at", { ascending: false })
      .order("id").range(from, to)),
    loadLeaseLedgerRows(supabase, organizationId, wholePropertyIds, unitIds),
    readAllRowsByIds(detailLeaseIds, (ids, from, to) => supabase
      .from("lease_activation_schedules")
      .select("id, lease_id, activation_date, status, failure_message")
      .eq("organization_id", organizationId)
      .in("lease_id", ids)
      .in("status", ["pending", "failed"])
      .order("created_at", { ascending: false })
      .order("id").range(from, to)),
    loadRentReadiness
      ? Promise.all(
          leases.map(async (lease) => ({
            leaseId: lease.id,
            result: await supabase.rpc("get_scoped_lease_rent_readiness", {
              p_effective_date: readinessDate,
              p_lease_id: lease.id,
              p_organization_id: organizationId,
            }),
          })),
        )
      : Promise.resolve([]),
  ]);

  const partyData = readContext.parties;
  const termData = readContext.terms;
  const billingTermData = readContext.billing_terms;
  const occupancyData = readContext.occupancies;
  const depositData: LeaseDepositRow[] = readContext.deposits;
  const depositIds = (depositData as LeaseDepositRow[]).map((deposit) => deposit.id);
  const depositEventsResult = depositIds.length
    ? await supabase.from("lease_deposit_events").select("id, lease_deposit_id, event_type, event_date, amount, currency, reference, reversal_of_id, liability_account_id").eq("organization_id", organizationId).in("lease_deposit_id", depositIds).order("event_date", { ascending: false })
    : { data: [], error: null };
  if (depositEventsResult.error) throw new Error(`Could not load lease deposit events: ${depositEventsResult.error.message}`);
  const depositLedgerEvidenceResult = depositIds.length
    ? await supabase
        .from("ledger_entries")
        .select("source_id")
        .eq("organization_id", organizationId)
        .in("source_id", depositIds)
    : { data: [], error: null };
  if (depositLedgerEvidenceResult.error) {
    throw new Error(
      `Could not load deposit ledger evidence: ${depositLedgerEvidenceResult.error.message}`,
    );
  }
  const depositLedgerEvidenceIds = new Set(
    (depositLedgerEvidenceResult.data ?? [])
      .map((entry) => entry.source_id)
      .filter((sourceId): sourceId is string => Boolean(sourceId)),
  );
  const eventsByDepositId = new Map<string, Array<{ id: string; event_type: string; event_date: string; amount: number; currency: CurrencyCode; reference: string | null; reversal_of_id: string | null; liability_account_id?: string | null }>>();
  // Scoped amounts supply the complete permitted history. Independently
  // authorized direct rows retain references without counting an event twice.
  const depositEvents = [...new Map(
    [...readContext.deposit_events, ...(depositEventsResult.data ?? [])]
      .map((event) => [event.id, event]),
  ).values()].sort((left, right) => right.event_date.localeCompare(left.event_date));
  for (const event of depositEvents) {
    const rows = eventsByDepositId.get(event.lease_deposit_id) ?? [];
    rows.push(event as typeof rows[number]); eventsByDepositId.set(event.lease_deposit_id, rows);
  }
  for (const deposit of depositData as LeaseDepositRow[]) deposit.events = eventsByDepositId.get(deposit.id) ?? [];

  if (documentsResult.error) {
    throw new Error(
      `Could not load lease documents: ${documentsResult.error.message}`,
    );
  }

  if (timelineResult.error) {
    throw new Error(
      `Could not load lease timeline: ${timelineResult.error.message}`,
    );
  }

  if (activityResult.error) {
    throw new Error(
      `Could not load lease activity: ${activityResult.error.message}`,
    );
  }

  if (ledgerResult.error) {
    throw new Error(
      `Could not load lease ledger context: ${ledgerResult.error.message}`,
    );
  }

  if (activationSchedulesResult.error) {
    throw new Error(
      `Could not load Lease activation schedules: ${activationSchedulesResult.error.message}`,
    );
  }

  for (const { result } of readinessResults) {
    if (
      result.error &&
      !isStrictPostgrestTransportFailure(result)
    ) {
      throw new Error(
        `Could not resolve lease rent readiness: ${result.error.message}`,
      );
    }
  }

  const partyRows = await addLeasePartyPeople(
    partyData,
    organizationId,
    supabase,
    readContext.people,
  );
  const billingRules = await addLeaseBillingRecipientLabels(
    billingTermData,
    organizationId,
    readinessClock,
    supabase,
    readContext.people,
  );
  const documents = addDocumentDownloadUrls(documentsResult.data ?? []);
  const partiesByLeaseId = groupByLeaseId(partyRows);
  const termsByLeaseId = groupByLeaseId(termData as LeaseTermRow[]);
  const billingRulesByLeaseId = groupByLeaseId(billingRules);
  const occupanciesByLeaseId = groupByLeaseId(
    occupancyData as LeaseOccupancyRow[],
  );
  const depositsByLeaseId = groupByLeaseId(depositData as LeaseDepositRow[]);
  const documentsByLeaseId = groupByLeaseId(documents);
  const timelineByLeaseId = groupByLeaseId(
    (timelineResult.data ?? []) as LeaseTimelineRow[],
  );
  const activityByLeaseId = groupActivityByLeaseId(activityResult.data ?? []);
  const ledgerRows = ledgerResult.data ?? [];
  const readinessByLeaseId = new Map(
    readinessResults.map(({ leaseId, result }) => [
      leaseId,
      result.error
        ? null
        : parseScopedLeaseReadiness(result.data),
    ]),
  );
  const activationScheduleByLeaseId = new Map(
    (activationSchedulesResult.data ?? []).map((schedule) => [
      schedule.lease_id,
      {
        activationDate: schedule.activation_date,
        failureMessage: schedule.failure_message,
        id: schedule.id,
        status: schedule.status as "cancelled" | "failed" | "pending" | "processed",
      },
    ]),
  );

  return leases.map((lease) => {
    const leaseRow = summaryToLeaseRow(lease);

    return {
      ...buildLeaseSummary({
      activationSchedule: activationScheduleByLeaseId.get(lease.id),
      activity: activityByLeaseId.get(lease.id) ?? [],
      depositLedgerEvidenceIds,
      documents: documentsByLeaseId.get(lease.id) ?? [],
      ledgerEntryCount: countRelatedLedgerRows(lease, ledgerRows),
      lease: leaseRow,
      occupancies: occupanciesByLeaseId.get(lease.id) ?? [],
      parties: partiesByLeaseId.get(lease.id) ?? [],
      property: propertiesById.get(lease.propertyId),
      readiness: readinessByLeaseId.get(lease.id) ?? null,
      terms: termsByLeaseId.get(lease.id) ?? [],
      deposits: depositsByLeaseId.get(lease.id) ?? [],
      timelineEvents: timelineByLeaseId.get(lease.id) ?? [],
        unit: lease.unitId ? unitsById.get(lease.unitId) : undefined,
      }),
      billingRules: billingRulesByLeaseId.get(lease.id) ?? [],
    };
  });
}

function isStrictPostgrestTransportFailure(result: {
  data: unknown;
  error: { code: string } | null;
  status: number;
}) {
  return result.data === null && result.error?.code === "" && result.status === 0;
}

export function getEffectiveRentPolicyCalendarDate(
  policies: readonly RentPolicyCalendarDateRow[],
  date: Date,
) {
  const sortedPolicies = [...policies].sort(
    (left, right) =>
      left.effective_from.localeCompare(right.effective_from) ||
      left.version_number - right.version_number,
  );
  let effectivePolicy: RentPolicyCalendarDateRow | undefined;

  for (const policy of sortedPolicies) {
    // The current policy owns the next effective-date boundary. A future
    // policy cannot bootstrap itself early by using its own timezone.
    const boundaryTimeZone =
      effectivePolicy?.rent_calculation_timezone ?? "UTC";
    const boundaryDate = getCalendarDateInTimeZone(date, boundaryTimeZone);

    if (policy.effective_from > boundaryDate) {
      break;
    }

    effectivePolicy = policy;
  }

  if (!effectivePolicy) {
    return getCalendarDateInTimeZone(date, "UTC");
  }

  const calendarDate = getCalendarDateInTimeZone(
    date,
    effectivePolicy.rent_calculation_timezone ?? "UTC",
  );

  return calendarDate < effectivePolicy.effective_from
    ? effectivePolicy.effective_from
    : calendarDate;
}

async function loadLeaseBillingFormConfig(
  supabase: SupabaseServerClient,
  organizationId: string,
  includeCompanyOptions = true,
): Promise<LeaseBillingFormConfig> {
  const [organizationResult, companiesResult, businessDateResult] = await Promise.all([
    supabase
      .from("organizations")
      .select("name, operational_timezone")
      .eq("id", organizationId)
      .single(),
    includeCompanyOptions ? readAllRows((from, to) => supabase
      .from("people")
      .select("id, display_name")
      .eq("organization_id", organizationId)
      .eq("party_type", "company")
      .is("archived_at", null)
      .order("display_name").order("id").range(from, to)) : Promise.resolve({ data: [], error: null }),
    supabase.rpc("get_lease_rent_business_date", { p_organization_id: organizationId }),
  ]);

  if (organizationResult.error) {
    throw new Error(
      `Could not load lease billing organization: ${organizationResult.error.message}`,
    );
  }
  if (companiesResult.error) {
    throw new Error(
      `Could not load lease billing recipients: ${companiesResult.error.message}`,
    );
  }

  if (businessDateResult.error || typeof businessDateResult.data !== "string") {
    throw new Error("Could not load the company rent business date");
  }

  return {
    companyOptions: (companiesResult.data ?? []).map((person) => ({
      id: person.id,
      label: person.display_name,
    })),
    rentBusinessDate: businessDateResult.data,
    operationalTimezone:
      organizationResult.data.operational_timezone || "UTC",
    organizationName: organizationResult.data.name || "our company",
  };
}

export async function getLeaseBillingFormConfig(
  organizationId: string,
): Promise<LeaseBillingFormConfig> {
  return loadLeaseBillingFormConfig(
    await createSupabaseServerClient(),
    organizationId,
  );
}

export async function loadEffectiveRentPolicyCalendarDate(
  supabase: SupabaseServerClient,
  organizationId: string,
  date = new Date(),
) {
  const result = await readAllRows((from, to) => supabase
    .from("rent_policy_versions")
    .select(
      "id, effective_from, rent_calculation_timezone, version_number",
    )
    .eq("organization_id", organizationId)
    .eq("lifecycle", "approved")
    .order("effective_from", { ascending: true })
    .order("version_number", { ascending: true })
    .order("id").range(from, to));

  if (
    result.error &&
    !isMissingSchemaObjectMessage(result.error.message, [
      "rent_policy_versions",
    ])
  ) {
    throw new Error(
      `Could not load effective rent policy timezone: ${result.error.message}`,
    );
  }

  return getEffectiveRentPolicyCalendarDate(result.data ?? [], date);
}

export function getOptionalLeaseBackboneRows<T>(
  result: OptionalLeaseBackboneResult<T>,
  label: string,
  schemaObject: string,
) {
  if (!result.error) {
    return result.data ?? [];
  }

  if (isMissingSchemaObjectMessage(result.error.message, [schemaObject])) {
    return [];
  }

  throw new Error(`Could not load ${label}: ${result.error.message}`);
}

async function loadLeaseLedgerRows(
  supabase: SupabaseServerClient,
  organizationId: string,
  wholePropertyIds: ReadonlySet<string>,
  unitIds: ReadonlySet<string>,
) {
  const [unitRows, propertyRows] = await Promise.all([
    readAllRowsByIds([...unitIds], (ids, from, to) => supabase
      .from("ledger_entries").select("id, property_id, unit_id")
      .eq("organization_id", organizationId).is("archived_at", null)
      .in("unit_id", ids).order("id").range(from, to)),
    readAllRowsByIds([...wholePropertyIds], (ids, from, to) => supabase
      .from("ledger_entries").select("id, property_id, unit_id")
      .eq("organization_id", organizationId).is("archived_at", null)
      .in("property_id", ids).is("unit_id", null).order("id").range(from, to)),
  ]);
  if (unitRows.error) return unitRows;
  if (propertyRows.error) return propertyRows;
  return { data: [...(unitRows.data ?? []), ...(propertyRows.data ?? [])], error: null };
}

async function addLeasePartyPeople(
  rows: Array<{
    archived_at: string | null;
    ended_on: string | null;
    id: string;
    is_primary: boolean;
    lease_id: string;
    party_role: string;
    person_id: string;
    started_on: string | null;
  }>,
  organizationId: string,
  supabase: SupabaseServerClient,
  scopedPeople: Array<{ id: string; display_name: string }>,
): Promise<LeasePartyRow[]> {
  const personIds = new Set(rows.map((row) => row.person_id));

  if (personIds.size === 0) {
    return rows;
  }

  const peopleResult = await readAllRowsByIds([...personIds], (ids, from, to) => supabase
    .from("people")
    .select("id, display_name, primary_email, primary_phone")
    .eq("organization_id", organizationId)
    .in("id", ids).order("id").range(from, to));

  if (peopleResult.error) {
    if (isMissingSchemaObjectMessage(peopleResult.error.message, ["people"])) {
      return rows.map((row) => ({
        ...row,
        person_name: "Linked person",
        primary_email: null,
        primary_phone: null,
      }));
    }

    throw new Error(
      `Could not load lease party people: ${peopleResult.error.message}`,
    );
  }

  const peopleById = new Map(
    (peopleResult.data ?? []).map((person) => [person.id, person]),
  );

  return rows.map((row) => {
    const person = peopleById.get(row.person_id);

    return {
      ...row,
      person_name: person?.display_name ?? scopedPeople.find((entry) => entry.id === row.person_id)?.display_name ?? "Linked person",
      primary_email: person?.primary_email ?? null,
      primary_phone: person?.primary_phone ?? null,
    };
  });
}

async function addLeaseBillingRecipientLabels(
  rows: LeaseBillingTermRow[],
  organizationId: string,
  readinessClock: Date,
  supabase: SupabaseServerClient,
  scopedPeople: Array<{ id: string; display_name: string }>,
): Promise<LeaseBillingRuleRow[]> {
  const personIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.billing_recipient_person_id
          ? [row.billing_recipient_person_id]
          : [],
      ),
    ),
  ];
  const scopedPersonIds = new Set(scopedPeople.map((person) => person.id));
  const missingPersonIds = personIds.filter((id) => !scopedPersonIds.has(id));
  const peopleResult = missingPersonIds.length
    ? await readAllRowsByIds(missingPersonIds, (ids, from, to) => supabase
        .from("people")
        .select("id, display_name")
        .eq("organization_id", organizationId)
        .in("id", ids).order("id").range(from, to))
    : { data: [], error: null };

  if (peopleResult.error) {
    throw new Error(
      `Could not load lease billing recipients: ${peopleResult.error.message}`,
    );
  }

  const recipientById = new Map(
    [...scopedPeople, ...(peopleResult.data ?? [])].map((person) => [person.id, person.display_name]),
  );
  const billingRowsByLeaseId = groupByLeaseId(
    rows.filter((row) => row.archived_at === null),
  );

  return rows
    .filter((row) => row.archived_at === null)
    .map((row) => ({
      billingRecipientKind: row.billing_recipient_kind as
        | "company"
        | "individual"
        | null,
      billingRecipientLabel: row.billing_recipient_person_id
        ? recipientById.get(row.billing_recipient_person_id) ??
          "Recipient unavailable"
        : "Recipient not set",
      billingRecipientPersonId: row.billing_recipient_person_id,
      chargeManagementFeeWhenActive:
        row.charge_management_fee_when_active,
      chargeThroughLeaseEnd: row.charge_through_lease_end,
      collectionRoute: row.collection_route as
        | "direct_to_owner"
        | "through_ips"
        | null,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      finalPeriodProratedAmount:
        row.final_period_prorated_amount === null
          ? null
          : Number(row.final_period_prorated_amount),
      firstPeriodProratedAmount:
        row.first_period_prorated_amount === null
          ? null
          : Number(row.first_period_prorated_amount),
      fullManagementFeeDuringProration:
        row.full_management_fee_during_proration,
      id: row.id,
      leaseEndProrationRule: row.lease_end_proration_rule as "actual_days",
      leaseStartProrationRule: row.lease_start_proration_rule as "actual_days",
      lease_id: row.lease_id,
      managementFeeMode: row.management_fee_mode as
        | "flat"
        | "percentage"
        | null,
      managementFeeValue:
        row.management_fee_value === null
          ? null
          : Number(row.management_fee_value),
      midPeriodRentChangeRule:
        row.mid_period_rent_change_rule as "next_full_month",
      rentCalculationTimezone: row.rent_calculation_timezone,
      shortMonthDueDayRule:
        row.short_month_due_day_rule as "last_calendar_day",
      state: getLeaseBillingRuleState(
        row,
        billingRowsByLeaseId.get(row.lease_id) ?? [],
        readinessClock,
      ),
    }))
    .sort(compareLeaseBillingRules);
}

function compareLeaseBillingRules(
  left: LeaseBillingRuleRow,
  right: LeaseBillingRuleRow,
) {
  const rank = { current: 0, scheduled: 1, historical: 2 } as const;
  const stateOrder = rank[left.state] - rank[right.state];
  if (stateOrder !== 0) return stateOrder;
  return left.state === "historical"
    ? right.effectiveFrom.localeCompare(left.effectiveFrom)
    : left.effectiveFrom.localeCompare(right.effectiveFrom);
}

function addDocumentDownloadUrls(
  rows: Array<LeaseDocumentRow & { storage_path: string }>,
): LeaseDocumentRow[] {
  return rows.map((row) => ({
    category: row.category,
    file_name: row.file_name,
    id: row.id,
    lease_id: row.lease_id,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    uploaded_at: row.uploaded_at,
    url: documentDownloadUrl(row.id),
  }));
}

function groupByLeaseId<T extends { lease_id: string | null }>(rows: T[]) {
  const grouped = new Map<string, T[]>();

  for (const row of rows) {
    if (!row.lease_id) {
      continue;
    }

    const group = grouped.get(row.lease_id) ?? [];
    group.push(row);
    grouped.set(row.lease_id, group);
  }

  return grouped;
}

function groupActivityByLeaseId(
  rows: Array<Parameters<typeof toRecentChange>[0]>,
) {
  const grouped = new Map<string, ReturnType<typeof toRecentChange>[]>();

  for (const row of rows) {
    const group = grouped.get(row.entity_id) ?? [];
    group.push(toRecentChange(row));
    grouped.set(row.entity_id, group);
  }

  return grouped;
}

function countRelatedLedgerRows(
  lease: LeaseSummary,
  rows: Array<{ property_id: string; unit_id: string | null }>,
) {
  return rows.filter((row) =>
    lease.unitId
      ? row.unit_id === lease.unitId
      : row.property_id === lease.propertyId && !row.unit_id,
  ).length;
}

function summaryToLeaseRow(lease: LeaseSummary): LeaseRow {
  return {
    archived_at: lease.isArchived ? "archived" : null,
    deposit_amount: lease.formValues.depositAmount ?? null,
    deposit_currency: lease.formValues.depositCurrency ?? null,
    id: lease.id,
    lease_end_date: lease.formValues.leaseEndDate,
    lease_start_date: lease.formValues.leaseStartDate,
    monthly_rent_amount: lease.formValues.monthlyRentAmount,
    monthly_rent_currency: lease.formValues.monthlyRentCurrency,
    primary_tenant_person_id: lease.formValues.tenantPersonId,
    property_id: lease.propertyId,
    status: lease.statusValue,
    tenant_name: lease.tenantName,
    unit_id: lease.unitId,
  };
}

function indexById<T extends { id: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

function toPropertyOptions(
  properties: Array<LeasePropertyRow & { archived_at?: string | null }>,
): LeasePropertyOption[] {
  return properties.map((property) => ({
    id: property.id,
    label: `${formatPropertyOptionLabel(property)}${
      property.archived_at ? " (archived)" : ""
    }`,
  }));
}

function toUnitOptions(
  units: Array<LeaseUnitRow & { archived_at?: string | null }>,
  propertiesById: Map<string, LeasePropertyRow>,
  reservationsByUnitId: ReadonlyMap<
    string,
    NonNullable<LeaseUnitOption["reservations"]>
  >,
): LeaseUnitOption[] {
  return units.map((unit) => {
    const property = propertiesById.get(unit.property_id);

    return {
      id: unit.id,
      label: `${formatUnitOptionLabel({
        propertyCode: property?.code,
        unitNumber: unit.unit_number,
      })}${
        unit.archived_at ? " (archived)" : ""
      }`,
      propertyId: unit.property_id,
      reservations: reservationsByUnitId.get(unit.id) ?? [],
    };
  });
}

export function buildLeaseUnitReservations(
  leases: LeaseAvailabilityLeaseRow[],
  terms: LeaseAvailabilityTermRow[],
) {
  const unitByLeaseId = new Map(
    leases
      .filter((lease) => !lease.archived_at && lease.unit_id)
      .map((lease) => [lease.id, lease.unit_id as string]),
  );
  const reservationsByUnitId = new Map<
    string,
    NonNullable<LeaseUnitOption["reservations"]>
  >();

  for (const term of terms) {
    const unitId = unitByLeaseId.get(term.lease_id);

    if (
      !unitId ||
      term.archived_at ||
      !BLOCKING_LEASE_TERM_STATUSES.has(term.status)
    ) {
      continue;
    }

    const reservations = reservationsByUnitId.get(unitId) ?? [];
    reservations.push({
      endDate: term.end_date,
      leaseId: term.lease_id,
      startDate: term.start_date,
    });
    reservationsByUnitId.set(unitId, reservations);
  }

  return reservationsByUnitId;
}

function buildLeaseSearchFilters(
  viewQuery: LeaseViewQuery,
  {
    portfolio,
    properties,
    propertiesById,
    units,
  }: {
    portfolio?: PortfolioSearch;
    properties: LeasePropertyRow[];
    propertiesById: Map<string, LeasePropertyRow>;
    units: LeaseUnitRow[];
  },
) {
  return getLeaseSearchTokens(viewQuery.query).map((token) => {
    const conditions = [
      ...(portfolio?.conditions(token) ?? []),
      `tenant_name.ilike.*${token}*`,
      `status.ilike.*${token}*`,
    ];
    const amountToken = parseSearchAmountToken(token);
    const currencyToken = parseCurrencySearchToken(token);
    const propertyIds = properties
      .filter((property) =>
        normalizeSearchText(`${property.code} ${property.name}`).includes(
          token,
        ),
      )
      .map((property) => property.id);
    const unitIds = units
      .filter((unit) => {
        const property = propertiesById.get(unit.property_id);

        return normalizeSearchText(
          ["unit", unit.unit_number, unit.floor, property?.code, property?.name]
            .filter(Boolean)
            .join(" "),
        ).includes(token);
      })
      .map((unit) => unit.id);

    if (amountToken !== null) {
      conditions.push(`monthly_rent_amount.eq.${amountToken}`);
      conditions.push(`deposit_amount.eq.${amountToken}`);
    }

    if (currencyToken) {
      conditions.push(`monthly_rent_currency.eq.${currencyToken}`);
      conditions.push(`deposit_currency.eq.${currencyToken}`);
    }

    if (propertyIds.length > 0) {
      conditions.push(
        `property_id.in.(${uniqueStrings(propertyIds).join(",")})`,
      );
    }

    if (token === "unit" || token === "units") {
      conditions.push("unit_id.not.is.null");
    } else if (unitIds.length > 0) {
      conditions.push(`unit_id.in.(${uniqueStrings(unitIds).join(",")})`);
    }

    return conditions.join(",");
  });
}

function getLeaseSearchTokens(query: string) {
  return query
    .trim()
    .split(/\s+/)
    .map(sanitizePostgrestSearchToken)
    .filter(Boolean);
}

function sanitizePostgrestSearchToken(token: string) {
  return token.replace(/[^\p{L}\p{N}_.-]+/gu, "").toLowerCase();
}

function normalizeSearchText(value: string) {
  return value.toLowerCase();
}

function parseSearchAmountToken(token: string) {
  if (!/^\d+(\.\d+)?$/.test(token)) {
    return null;
  }

  const amount = Number(token);

  return Number.isFinite(amount) ? amount : null;
}

function parseCurrencySearchToken(token: string): CurrencyCode | null {
  const normalized = token.toUpperCase();

  return normalized === "USD" ? "USD" : null;
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)];
}

function buildLeasePagination({
  page,
  pageSize,
  totalCount,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
}): LeasePagination {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(page, 1), totalPages);
  const from = totalCount === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = totalCount === 0 ? 0 : Math.min(safePage * pageSize, totalCount);

  return {
    from,
    page: safePage,
    pageSize,
    to,
    totalCount,
    totalPages,
  };
}

function getRange(page: number, pageSize: number) {
  const from = (page - 1) * pageSize;

  return {
    from,
    to: from + pageSize - 1,
  };
}
