import { loadMonthlyRentGaps } from "./monthly-rent-completeness";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { pilotProfitLossBasisNote } from "./profit-loss-funding";
import { effectiveProfitLossDetail } from "./profit-loss-corrections";
import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { createSupabaseServerClient } from "@/lib/db/server";
import { loadProfitLossFunding } from "./profit-loss-funding-loader";
import { formatDate } from "@/lib/dates/format";
import {
  formatMoney,
  formatMoneyDisplay,
  type CurrencyCode,
} from "@/lib/money/format";
import { addIsoDays, getReportDateRange, getReportMonthRange, isExtendedReport } from "@/features/reports/reports.filters";
import { getMonthlyOwnerActivityReport } from "@/features/reports/data/monthly-owner-activity-report";
import { iteratePropertyCashEvents } from "@/features/finance/data/property-cash-events";
import type {
  PropertyCashEvent,
  PropertyCashEventsRpcClient,
} from "@/features/finance/data/property-cash-events.types";
import { iterateOwnerProfitLossEvents } from "@/features/reports/data/owner-profit-loss-events";
import type {
  OwnerProfitLossEvent,
  OwnerProfitLossEventsRpcClient,
} from "@/features/reports/data/owner-profit-loss-events.types";
import { getPeopleReadinessReport } from "@/features/people/data/people-readiness";
import {
  assertReportSourceWithinLimit,
  compareReportKeys,
  readReportSource,
  readReportSourceById,
  readReportSourceBatches,
} from "@/features/reports/data/report-source-completeness";
import {
  loadReportDocuments,
  type ReportDocumentClient,
} from "@/features/reports/data/report-documents";
import { loadEffectiveRentPolicyCalendarDate } from "@/features/leases/data/leases";
import {
  loadScopedFinanceContext,
  type ScopedFinanceContext,
} from "@/features/finance-operations/data/scoped-finance-context";
import type {
  ReportKind,
  ReportSourceLink,
  ReportStatusFilter,
  ReportsViewQuery,
  TraceableReportMetric,
  TrustedReport,
  TrustedReportColumn,
  TrustedReportRow,
  UnitProfitLossLine,
} from "@/features/reports/reports.types";

export const REPORT_OPTIONS: Array<{ label: string; value: ReportKind }> = [
  { label: "Owner activity", value: "monthly-owner-activity" },
  { label: "Monthly Unit Profit & Loss", value: "unit-profit-loss" },
];

const reportLeaseSelect =
  "id, property_id, unit_id, tenant_name, primary_tenant_person_id, status, lease_start_date, lease_end_date, monthly_rent_amount, monthly_rent_currency";
type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

type PropertyRow = {
  code: string;
  id: string;
  name: string;
  owner: string | null;
  property_type: string;
  status: string;
};

type UnitRow = {
  current_rent_amount: number | null;
  current_rent_currency: CurrencyCode | null;
  floor: string | null;
  id: string;
  property_id: string;
  size_sqm: number | null;
  status: string;
  unit_number: string;
};

type LeaseRow = {
  id: string;
  lease_end_date: string;
  lease_start_date: string;
  monthly_rent_amount: number;
  monthly_rent_currency: CurrencyCode;
  primary_tenant_person_id?: string | null;
  property_id: string;
  status: string;
  tenant_name: string;
  unit_id: string | null;
};

type ReportLeaseTermRow = {
  archived_at: string | null;
  end_date: string;
  id: string;
  lease_id: string;
  rent_amount: number;
  rent_currency: CurrencyCode;
  start_date: string;
  status: string;
  term_sequence: number;
};

type LedgerRow = {
  amount: number;
  category: string;
  currency: CurrencyCode;
  description: string | null;
  direction: string;
  id: string;
  property_id: string;
  transaction_date: string;
  unit_id: string | null;
};

type TimelineRow = {
  cost_amount: number | null;
  cost_currency: CurrencyCode | null;
  description: string | null;
  event_date: string;
  event_type: string;
  id: string;
  lease_id: string | null;
  ledger_entry_id: string | null;
  property_id: string;
  title: string;
  unit_id: string | null;
};

type MaintenanceTaskRow = {
  actual_cost_amount: number | null;
  actual_cost_currency: CurrencyCode | null;
  category: string;
  cost_estimate_amount: number | null;
  cost_estimate_currency: CurrencyCode | null;
  created_at: string;
  due_date: string | null;
  due_time: string | null;
  id: string;
  priority: string;
  property_id: string;
  recurrence_frequency: string;
  status: string;
  timeline_event_id: string | null;
  title: string;
  unit_id: string | null;
};

type DocumentRow = {
  file_name: string;
  id: string;
  lease_id: string | null;
  ledger_entry_id: string | null;
  property_id: string | null;
  timeline_event_id: string | null;
  unit_id: string | null;
};

type OwnerRow = {
  id: string;
  ownership_label: string | null;
  ownership_percent: number | null;
  person_id: string;
  property_id: string;
};

type PersonRow = {
  display_name: string;
  id: string;
};

type TrustedReportInput = {
  pilotMonthlyProfitLoss?: boolean;
  documents: DocumentRow[];
  effectiveLeaseDate?: string;
  generatedAt?: string;
  ledgerEntries: LedgerRow[];
  leases: LeaseRow[];
  leaseTerms?: ReportLeaseTermRow[];
  maintenanceTasks: MaintenanceTaskRow[];
  owners: OwnerRow[];
  people: PersonRow[];
  periodEnd: string;
  periodStart: string;
  properties: PropertyRow[];
  ownerProfitLossEvents?: OwnerProfitLossEvent[];
  propertyCashEvents?: PropertyCashEvent[];
  timelineEvents: TimelineRow[];
  units: UnitRow[];
  viewQuery: ReportsViewQuery;
};

type TrustedReportSourceRequirements = {
  documents: boolean;
  ledgerEntries: boolean;
  leases: boolean;
  maintenanceTasks: boolean;
  owners: boolean;
  ownerProfitLossEvents: boolean;
  people: boolean;
  propertyCashEvents: boolean;
  timelineEvents: boolean;
  units: boolean;
};

type ReportContext = Omit<
  TrustedReportInput,
  "ownerProfitLossEvents" | "propertyCashEvents"
> & {
  activeLeaseByUnitId: Map<string, LeaseRow>;
  documentsByLeaseId: Map<string, DocumentRow[]>;
  documentsByLedgerId: Map<string, DocumentRow[]>;
  documentsByPropertyId: Map<string, DocumentRow[]>;
  documentsByTimelineId: Map<string, DocumentRow[]>;
  documentsByUnitId: Map<string, DocumentRow[]>;
  generatedAt: string;
  ledgerByPropertyId: Map<string, LedgerRow[]>;
  ledgerByUnitId: Map<string, LedgerRow[]>;
  maintenanceByPropertyId: Map<string, MaintenanceTaskRow[]>;
  maintenanceByUnitId: Map<string, MaintenanceTaskRow[]>;
  ownersByPropertyId: Map<string, OwnerRow>;
  ownerProfitLossEvents: OwnerProfitLossEvent[];
  ownerProfitLossEventsByUnitId: Map<string, OwnerProfitLossEvent[]>;
  peopleById: Map<string, PersonRow>;
  periodLabel: string;
  propertiesById: Map<string, PropertyRow>;
  propertyCashEvents: PropertyCashEvent[];
  propertyCashEventsByUnitId: Map<string, PropertyCashEvent[]>;
  scopeLabel: string;
  timelineByPropertyId: Map<string, TimelineRow[]>;
  timelineByUnitId: Map<string, TimelineRow[]>;
  unitsById: Map<string, UnitRow>;
  unitsByPropertyId: Map<string, UnitRow[]>;
};

const activeLeaseStatuses = new Set(["active", "notice_given"]);
const trustedReportSourceRequirements = {
  transactions: requiresReportSources(),
  "management-fees": requiresReportSources(),
  "rent-collections": requiresReportSources(),
  "income-expense": requiresReportSources("ledgerEntries", "units"),
  "lease-expiry": requiresReportSources("leases", "units"),
  "maintenance-cost": requiresReportSources(
    "ledgerEntries",
    "maintenanceTasks",
    "timelineEvents",
    "units",
  ),
  "missing-data": requiresReportSources("documents", "leases", "owners", "units"),
  "monthly-owner-activity": requiresReportSources(),
  "people-readiness": requiresReportSources(),
  "property-performance": requiresReportSources(
    "ledgerEntries",
    "leases",
    "timelineEvents",
    "units",
  ),
  "rent-roll": requiresReportSources("documents", "leases", "units"),
  "unit-performance": requiresReportSources(
    "documents",
    "ledgerEntries",
    "timelineEvents",
    "units",
  ),
  "unit-profit-loss": requiresReportSources("ownerProfitLossEvents", "units", "owners", "people"),
  "vacancy-risk": requiresReportSources("documents", "leases", "units"),
} satisfies Record<ReportKind, TrustedReportSourceRequirements>;

function invalidReportScope(viewQuery: ReportsViewQuery): TrustedReport {
  const message = "Choose an available property and a unit that belongs to it.";
  return {
    kind: viewQuery.report, title: "Report", columns: [], rows: [], summary: [],
    description: "", emptyTitle: "Choose a valid report scope", emptyDescription: "",
    exportFilenameBase: viewQuery.report, generatedAt: new Date().toISOString(),
    periodLabel: "", scopeLabel: "Selected scope", totalsTraceLabel: "",
    scopeValidation: { code: "invalid_report_scope", message },
    exportValidation: { code: "invalid_report_scope", message, status: 400 },
  };
}

type TrustedReportOptions = {
  financeContext?: ScopedFinanceContext;
  organizationId: string;
  supabase?: SupabaseServerClient;
  viewQuery: ReportsViewQuery;
};

export async function getTrustedReport(options: TrustedReportOptions): Promise<TrustedReport> {
  if (options.viewQuery.scopeInvalid) return invalidReportScope(options.viewQuery);
  if (options.viewQuery.report === "people-readiness") return loadTrustedReport(options);
  let periodStart: string | undefined;
  try {
    periodStart = options.viewQuery.report === "rent-roll" ? undefined
      : isExtendedReport(options.viewQuery.report) ? getReportDateRange(options.viewQuery).start
      : getReportMonthRange(options.viewQuery.month).start;
  } catch (error) { return invalidReportRange(options.viewQuery, error); }
  try {
    // All source queries, including completeness and attribution reads, are
    // bounded by the same committed source revision.
    return await withFinancialReadContext(options.organizationId, async (context) => ({
      ...await loadTrustedReport(options),
      financialGeneration: context.generation,
    }), periodStart);
  } catch {
    const message = "Financial data changed or could not be verified. Reload the report and check that the selected period is within the workspace’s financial start date.";
    return {
      kind: options.viewQuery.report, title: "Report unavailable", columns: [], rows: [], summary: [],
      description: message, emptyTitle: "Report unavailable", emptyDescription: message,
      exportFilenameBase: options.viewQuery.report, generatedAt: new Date().toISOString(),
      periodLabel: options.viewQuery.month, scopeLabel: "Selected scope", totalsTraceLabel: "",
      exportValidation: { code: "financial_context_changed", message, status: 409 },
      scopeValidation: { code: "financial_context_changed", message },
    };
  }
}

function invalidReportRange(viewQuery: ReportsViewQuery, error: unknown): TrustedReport {
  const message = error instanceof Error ? error.message : "Choose a valid date range.";
  return {
    kind: viewQuery.report, title: "Report", columns: [], rows: [], summary: [],
    description: "", emptyTitle: "Choose a valid date range", emptyDescription: "", exportFilenameBase: viewQuery.report,
    generatedAt: new Date().toISOString(), periodLabel: "", scopeLabel: "Selected scope", totalsTraceLabel: "",
    exportValidation: { code: "invalid_report_range", message, status: 400 },
    scopeValidation: { code: "invalid_report_range", message },
  };
}

async function loadTrustedReport({
  financeContext: suppliedFinanceContext,
  organizationId,
  supabase: suppliedSupabase,
  viewQuery,
}: TrustedReportOptions): Promise<TrustedReport> {
  if (viewQuery.scopeInvalid) return invalidReportScope(viewQuery);
  if (["transactions", "management-fees", "rent-roll", "rent-collections"].includes(viewQuery.report)) {
    try {
      if (viewQuery.report !== "rent-roll") getReportDateRange(viewQuery);
    } catch (error) {
      return invalidReportRange(viewQuery, error);
    }
    const options = { organizationId, viewQuery, supabase: suppliedSupabase, financeContext: suppliedFinanceContext };
    try {
      const report = viewQuery.report === "transactions" || viewQuery.report === "management-fees"
        ? await (await import("./transaction-report")).getTransactionReport(options)
        : await (await import("./rent-reports")).getRentReport(options);
      const { applyReportPresentation } = await import("../report-presentation");
      return applyReportPresentation(report, viewQuery);
    } catch (error) {
      console.error("Report source loading failed", { report: viewQuery.report, error });
      const message = "We could not load all records. Try again or choose a smaller date range and property scope.";
      return {
        kind: viewQuery.report, title: "Report", columns: [], rows: [], summary: [],
        description: "", emptyTitle: "Report unavailable", emptyDescription: message, exportFilenameBase: viewQuery.report,
        generatedAt: new Date().toISOString(), periodLabel: "", scopeLabel: "Selected scope", totalsTraceLabel: "",
        exportValidation: { code: "report_source_unavailable", message, status: 409 },
        scopeValidation: { code: "report_source_unavailable", message },
      };
    }
  }
  if (["monthly-owner-activity", "unit-profit-loss"].includes(viewQuery.report)) {
    const supabase = suppliedSupabase ?? await createSupabaseServerClient();
    const financeContext = suppliedFinanceContext ?? await loadScopedFinanceContext(supabase, organizationId,
      viewQuery.propertyId === "all" ? undefined : viewQuery.propertyId);
    const gaps = await loadMonthlyRentGaps({ supabase, organizationId, context: financeContext, viewQuery, period: getReportMonthRange(viewQuery.month) });
    const report = await loadReportTotals({ organizationId, supabase, financeContext, viewQuery });
    return gaps.length ? withBillingGaps(report, gaps) : report;
  }
  return loadReportTotals({ organizationId, supabase: suppliedSupabase, financeContext: suppliedFinanceContext, viewQuery });
}

// A missing bill must not hide the money that is recorded. Show the totals and
// say on the page and in the file that they may be incomplete.
function withBillingGaps(report: TrustedReport, gaps: TrustedReportRow[]): TrustedReport {
  const duplicates = gaps.filter(gap => gap.id.startsWith("duplicate-rent:")).length;
  const billingWarning = duplicates === 0 ? "Rent bill missing. Totals may be incomplete."
    : duplicates === gaps.length ? "More than one rent bill. Totals may be too high."
      : "Some rent bills are missing or repeated. Totals may be wrong.";
  return { ...report, billingGaps: gaps, billingWarning, description: `${billingWarning} ${report.description}` };
}

async function loadReportTotals({
  financeContext: suppliedFinanceContext,
  organizationId,
  supabase: suppliedSupabase,
  viewQuery,
}: TrustedReportOptions): Promise<TrustedReport> {
  if (viewQuery.report === "monthly-owner-activity") {
    return getMonthlyOwnerActivityReport({
      financeContext: suppliedFinanceContext,
      organizationId,
      supabase: suppliedSupabase,
      viewQuery,
    });
  }

  if (viewQuery.report === "people-readiness") {
    return getPeopleReadinessReport({
      archiveState: viewQuery.peopleArchiveState,
      organizationId,
      view: viewQuery.peopleView,
    });
  }

  const supabase = suppliedSupabase ?? (await createSupabaseServerClient());
  const period = getReportMonthRange(viewQuery.month);

  if (viewQuery.report === "unit-profit-loss") {
    const financeContext =
      suppliedFinanceContext ??
      (await loadScopedFinanceContext(
        supabase,
        organizationId,
        viewQuery.propertyId === "all" ? undefined : viewQuery.propertyId,
      ));
    const selectedUnitPropertyId = financeContext.units.find(unit => unit.id === viewQuery.unitId)?.property_id;
    const properties: PropertyRow[] = financeContext.properties
      .filter(
        (property) =>
          property.archived_at === null &&
          (viewQuery.propertyId === "all" || property.id === viewQuery.propertyId) &&
          (viewQuery.unitId === "all" || property.id === selectedUnitPropertyId),
      )
      .map((property) => ({
        code: property.code,
        id: property.id,
        name: property.name,
        owner: null,
        property_type: "",
        status: "active",
      }));
    const propertyIds = properties.map((property) => property.id);
    const visiblePropertyIds = new Set(propertyIds);
    const units: UnitRow[] = financeContext.units
      .filter(
        (unit) =>
          visiblePropertyIds.has(unit.property_id),
      )
      .map((unit) => ({
        current_rent_amount: null,
        current_rent_currency: null,
        floor: null,
        id: unit.id,
        property_id: unit.property_id,
        size_sqm: null,
        status: "active",
        unit_number: `${unit.unit_number}${unit.archived_at ? " (archived)" : ""}`,
      }));
    if (
      (viewQuery.propertyId !== "all" && !visiblePropertyIds.has(viewQuery.propertyId)) ||
      (viewQuery.unitId !== "all" && !units.some((unit) => unit.id === viewQuery.unitId))
    ) return invalidReportScope(viewQuery);

    const pilotMonthlyProfitLoss = organizationId === PILOT_ORGANIZATION_ID;
    const ownerProfitLossEvents =
      propertyIds.length === 0
        ? []
        : await loadReportOwnerProfitLossEvents({
            organizationId,
            rentalMonth: pilotMonthlyProfitLoss,
            period,
            propertyIds,
            supabase,
          });
    const owners: OwnerRow[] = (financeContext.owner_assignments ?? [])
      .filter(
        (assignment) =>
          assignment.archived_at === null &&
          assignment.is_primary &&
          visiblePropertyIds.has(assignment.property_id) &&
          (assignment.started_on === null || assignment.started_on <= period.end) &&
          (assignment.ended_on === null || assignment.ended_on >= period.start),
      )
      .map((assignment) => ({
        id: assignment.id,
        ownership_label: null,
        ownership_percent: null,
        person_id: assignment.person_id,
        property_id: assignment.property_id,
      }));
    const people: PersonRow[] = (financeContext.people ?? []).map((person) => ({
      display_name: person.display_name,
      id: person.id,
    }));

    const report = buildTrustedReport({
      pilotMonthlyProfitLoss,
      documents: [],
      ledgerEntries: [],
      leases: [],
      maintenanceTasks: [],
      owners,
      ownerProfitLossEvents,
      people,
      periodEnd: period.end,
      periodStart: period.start,
      properties,
      propertyCashEvents: [],
      timelineEvents: [],
      units,
      viewQuery,
    });
    report.unitProfitLossFunding = await loadProfitLossFunding({ supabase, organizationId, financeContext, propertyIds, viewQuery, period });
    report.summary = report.summary.map(metric => metric.label === "Net income" ? { ...metric, label: "Net operating income" } : metric);
    report.columns = report.columns.map(column => column.key === "netIncome" ? { ...column, label: "Net operating income" } : column);
    return report;
  }

  const properties = await loadReportProperties(supabase, organizationId, viewQuery);
  const propertyIds = properties.map((property) => property.id);
  const sources = getTrustedReportSourceRequirements(viewQuery.report);

  if (propertyIds.length === 0) {
    return buildTrustedReport({
      documents: [],
      ledgerEntries: [],
      leases: [],
      maintenanceTasks: [],
      owners: [],
      people: [],
      ownerProfitLossEvents: [],
      periodEnd: period.end,
      periodStart: period.start,
      properties,
      propertyCashEvents: [],
      timelineEvents: [],
      units: [],
      viewQuery,
    });
  }

  const [
    units,
    leases,
    ledgerEntries,
    ownerProfitLossEvents,
    propertyCashEvents,
    maintenanceTasks,
    timelineEvents,
    documents,
    owners,
  ] =
    await Promise.all([
      sources.units
        ? loadReportUnits(supabase, organizationId, propertyIds)
        : Promise.resolve<UnitRow[]>([]),
      sources.leases
        ? loadReportLeases(supabase, organizationId, propertyIds)
        : Promise.resolve<LeaseRow[]>([]),
      sources.ledgerEntries
        ? loadReportLedger(supabase, organizationId, propertyIds, period)
        : Promise.resolve<LedgerRow[]>([]),
      sources.ownerProfitLossEvents
        ? loadReportOwnerProfitLossEvents({
            organizationId,
            period,
            propertyIds,
            supabase,
          })
        : Promise.resolve<OwnerProfitLossEvent[]>([]),
      sources.propertyCashEvents
        ? loadReportPropertyCashEvents({
            organizationId,
            period,
            propertyIds,
            supabase,
          })
        : Promise.resolve<PropertyCashEvent[]>([]),
      sources.maintenanceTasks
        ? loadReportMaintenanceTasks(supabase, organizationId, propertyIds, period)
        : Promise.resolve<MaintenanceTaskRow[]>([]),
      sources.timelineEvents
        ? loadReportTimeline(supabase, organizationId, propertyIds, period)
        : Promise.resolve<TimelineRow[]>([]),
      sources.documents
        ? loadReportDocuments(
            supabase as unknown as ReportDocumentClient,
            organizationId,
          )
        : Promise.resolve<DocumentRow[]>([]),
      sources.owners
        ? loadReportOwners(supabase, organizationId, propertyIds)
        : Promise.resolve<OwnerRow[]>([]),
    ]);
  const people = sources.people
    ? await loadReportPeople(
        supabase,
        organizationId,
        new Set(owners.map((owner) => owner.person_id)),
      )
    : [];
  const effectiveLeaseDate = sources.leases
    ? await loadEffectiveRentPolicyCalendarDate(supabase, organizationId)
    : undefined;
  const leaseTerms =
    effectiveLeaseDate && leases.length > 0
      ? await loadReportLeaseTerms(
          supabase,
          organizationId,
          leases.map((lease) => lease.id),
          effectiveLeaseDate,
        )
      : [];

  return buildTrustedReport({
    documents,
    effectiveLeaseDate,
    ledgerEntries,
    leases,
    leaseTerms,
    maintenanceTasks,
    owners,
    ownerProfitLossEvents,
    people,
    periodEnd: period.end,
    periodStart: period.start,
    properties,
    propertyCashEvents,
    timelineEvents,
    units,
    viewQuery,
  });
}

export function getTrustedReportSourceRequirements(
  report: ReportKind,
): TrustedReportSourceRequirements {
  return trustedReportSourceRequirements[report];
}

export function buildTrustedReport(input: TrustedReportInput): TrustedReport {
  const context = buildReportContext(input);

  if (context.viewQuery.report === "unit-profit-loss") {
    return buildUnitProfitLossReport(context);
  }

  if (context.viewQuery.report === "unit-performance") {
    return buildUnitPerformanceReport(context);
  }

  if (context.viewQuery.report === "property-performance") {
    return buildPropertyPerformanceReport(context);
  }

  if (context.viewQuery.report === "people-readiness") {
    throw new Error(
      "People Readiness must be built through the organization-scoped people loader",
    );
  }

  if (context.viewQuery.report === "income-expense") {
    return buildIncomeExpenseReport(context);
  }

  if (context.viewQuery.report === "lease-expiry") {
    return buildLeaseExpiryReport(context);
  }

  if (context.viewQuery.report === "vacancy-risk") {
    return buildVacancyRiskReport(context);
  }

  if (context.viewQuery.report === "maintenance-cost") {
    return buildMaintenanceCostReport(context);
  }

  if (context.viewQuery.report === "missing-data") {
    return buildMissingDataReport(context);
  }

  return buildRentRollReport(context);
}

function requiresReportSources(
  ...enabledSources: Array<keyof TrustedReportSourceRequirements>
): TrustedReportSourceRequirements {
  return {
    documents: enabledSources.includes("documents"),
    ledgerEntries: enabledSources.includes("ledgerEntries"),
    leases: enabledSources.includes("leases"),
    maintenanceTasks: enabledSources.includes("maintenanceTasks"),
    owners: enabledSources.includes("owners"),
    ownerProfitLossEvents: enabledSources.includes("ownerProfitLossEvents"),
    people: enabledSources.includes("people"),
    propertyCashEvents: enabledSources.includes("propertyCashEvents"),
    timelineEvents: enabledSources.includes("timelineEvents"),
    units: enabledSources.includes("units"),
  };
}

function buildRentRollReport(context: ReportContext): TrustedReport {
  const rows = getStatusFilteredUnits(context.units, context.viewQuery.status).map(
    (unit) => {
      const property = context.propertiesById.get(unit.property_id);
      const lease = context.activeLeaseByUnitId.get(unit.id);
      const rent = getUnitRent(unit, lease);
      const documents = context.documentsByUnitId.get(unit.id) ?? [];
      const sources = compactSources([
        property && propertySource(property),
        unitSource(unit),
        lease && leaseSource(lease),
        ...documents.slice(0, 2).map(documentSource),
      ]);

      return reportRow({
        cells: {
          documents: String(documents.length),
          leaseEnd: lease ? formatDate(lease.lease_end_date) : "No active lease",
          property: propertyLabel(property),
          rent: rent ? formatMoney(rent.amount, rent.currency) : "No rent",
          status: formatStatus(unit.status),
          tenant: lease?.tenant_name ?? "No active lease",
          unit: unitLabel(unit),
        },
        href: `/units/${unit.id}`,
        id: unit.id,
        sources,
        title: `${property?.code ?? "Unknown"} / Unit ${unit.unit_number}`,
        tone: getRentRollTone(unit, lease),
      });
    },
  );
  const rentUsd = rows.reduce((total, row) => {
    const unit = context.unitsById.get(row.id);
    const lease = unit ? context.activeLeaseByUnitId.get(unit.id) : undefined;
    const rent = unit ? getUnitRent(unit, lease) : undefined;
    return total + (rent ? toUsd(rent.amount, rent.currency, context) : 0);
  }, 0);

  return baseReport(context, {
    columns: [
      column("property", "Property"),
      column("unit", "Unit"),
      column("status", "Status"),
      column("tenant", "Tenant"),
      column("leaseEnd", "Lease end"),
      column("rent", "Rent", "right"),
      column("documents", "Docs", "right"),
    ],
    description:
      "Current unit rent roll built from active units, active leases, unit rent fields, and attached document counts.",
    emptyDescription: "Add units or adjust the property/status filters.",
    emptyTitle: "No units match this rent roll",
    exportFilenameBase: "rent-roll",
    kind: "rent-roll",
    rows,
    summary: [
      metric("Units", String(rows.length), "Unit rows in this report", rows.length),
      metric(
        "Occupied",
        String(rows.filter((row) => row.cells.status === "Occupied").length),
        "Rows whose unit status is occupied",
        rows.length,
      ),
      metric(
        "Monthly rent",
        moneyFromUsd(rentUsd, context),
        "Sum of unit current rent, falling back to active lease rent",
        rows.length,
      ),
      metric(
        "Linked leases",
        String([...context.activeLeaseByUnitId.keys()].length),
        "Active lease rows linked to visible units",
        context.activeLeaseByUnitId.size,
      ),
    ],
    title: "Rent Roll",
    totalsTraceLabel: `Totals trace to ${rows.length} unit rows plus active lease rows where present.`,
  });
}

function buildUnitPerformanceReport(context: ReportContext): TrustedReport {
  const rows = context.units.map((unit) => {
    const property = context.propertiesById.get(unit.property_id);
    const ledger = context.ledgerByUnitId.get(unit.id) ?? [];
    const timeline = context.timelineByUnitId.get(unit.id) ?? [];
    const documents = context.documentsByUnitId.get(unit.id) ?? [];
    const incomeUsd = sumLedgerUsd(ledger.filter(isIncome), context);
    const expenseUsd = sumLedgerUsd(ledger.filter(isExpense), context, true);
    const maintenanceUsd = sumLedgerUsd(
      ledger.filter(isMaintenanceLedger),
      context,
      true,
    );
    const noiUsd = incomeUsd - expenseUsd;
    const sources = compactSources([
      property && propertySource(property),
      unitSource(unit),
      ...ledger.map(ledgerSource),
      ...timeline.map(timelineSource),
      ...documents.slice(0, 2).map(documentSource),
    ]);

    return reportRow({
      cells: {
        documents: String(documents.length),
        expenses: moneyFromUsd(expenseUsd, context),
        income: moneyFromUsd(incomeUsd, context),
        maintenance: moneyFromUsd(maintenanceUsd, context),
        noi: moneyFromUsd(noiUsd, context),
        property: propertyLabel(property),
        unit: unitLabel(unit),
      },
      href: `/units/${unit.id}`,
      id: unit.id,
      sources,
      title: `${property?.code ?? "Unknown"} / Unit ${unit.unit_number}`,
      tone: noiUsd < 0 ? "danger" : incomeUsd > 0 ? "success" : "warning",
    });
  });
  const incomeUsd = sumLedgerUsd(context.ledgerEntries.filter(isIncome), context);
  const expenseUsd = sumLedgerUsd(
    context.ledgerEntries.filter(isExpense),
    context,
    true,
  );

  return baseReport(context, {
    columns: moneyColumns(["property", "unit", "income", "expenses", "noi", "maintenance", "documents"]),
    description:
      "Unit-level income, expenses, NOI, maintenance costs, and evidence counts for the selected month.",
    emptyDescription: "Add units or ledger entries for the selected period.",
    emptyTitle: "No unit performance rows",
    exportFilenameBase: "unit-performance",
    kind: "unit-performance",
    rows,
    summary: financialSummary(context, incomeUsd, expenseUsd, rows.length),
    title: "Unit Performance",
    totalsTraceLabel: `Financial totals trace to ${context.ledgerEntries.length} ledger rows in ${context.periodLabel}.`,
  });
}

function buildUnitProfitLossReport(context: ReportContext): TrustedReport {
  const singleUnit = context.viewQuery.unitId !== "all";
  if (context.ownerProfitLossEvents.some(event => event.unitId !== null && context.unitsById.get(event.unitId)?.property_id !== event.propertyId)) {
    throw new Error("Profit and loss unit identity is unavailable in the report scope.");
  }
  const reportEvents = context.pilotMonthlyProfitLoss ? effectiveProfitLossDetail(context.ownerProfitLossEvents) : context.ownerProfitLossEvents;
  const eventsByUnit = context.pilotMonthlyProfitLoss ? groupByNullable(reportEvents, "unitId") : context.ownerProfitLossEventsByUnitId;
  const unassignedCount = reportEvents.filter(event => event.unitId === null).length;
  const reportSource = (event: OwnerProfitLossEvent) => {
    const source = ownerProfitLossEventSource(event);
    return context.pilotMonthlyProfitLoss ? { ...source, label: event.categoryLabel } : source;
  };
  const unitRows = context.units
    .toSorted((first, second) => {
      const firstProperty = context.propertiesById.get(first.property_id);
      const secondProperty = context.propertiesById.get(second.property_id);
      return (
        propertyLabel(firstProperty).localeCompare(
          propertyLabel(secondProperty),
          undefined,
          { numeric: true, sensitivity: "base" },
        ) ||
        first.unit_number.localeCompare(second.unit_number, undefined, {
          numeric: true,
          sensitivity: "base",
        })
      );
    })
    .map((unit) => {
      const property = context.propertiesById.get(unit.property_id);
      const events = eventsByUnit.get(unit.id) ?? [];
      const incomeEvents = events.filter(
        (event) => event.economicClass === "owner_income",
      );
      const expenseEvents = events.filter(
        (event) => event.economicClass === "owner_expense",
      );
      const incomeCents = sumOwnerProfitLossEvents(incomeEvents);
      const expenseCents = sumOwnerProfitLossEvents(expenseEvents);
      const netIncomeCents = incomeCents - expenseCents;

      return reportRow({
        cells: {
          expenses: formatUsdCents(expenseCents),
          income: formatUsdCents(incomeCents),
          netIncome: formatUsdCents(netIncomeCents),
          property: propertyLabel(property),
          unit: `Unit ${unit.unit_number}`,
        },
        href: `/units/${unit.id}`,
        id: unit.id,
        sources: compactSources([
          property && propertySource(property),
          unitSource(unit),
          ...events.map(reportSource),
        ]),
        title: `${property?.code ?? "Unknown"} / Unit ${unit.unit_number}`,
        tone:
          netIncomeCents < BigInt(0)
            ? "danger"
            : incomeCents > BigInt(0)
              ? "success"
              : "neutral",
      });
    });
  const propertyLevelRows = singleUnit ? [] : context.properties.flatMap((property) => {
    const events = reportEvents.filter(
      (event) => event.propertyId === property.id && event.unitId === null,
    );
    if (events.length === 0) return [];

    const incomeCents = sumOwnerProfitLossEvents(
      events.filter((event) => event.economicClass === "owner_income"),
    );
    const expenseCents = sumOwnerProfitLossEvents(
      events.filter((event) => event.economicClass === "owner_expense"),
    );
    const netIncomeCents = incomeCents - expenseCents;

    return [
      reportRow({
        cells: {
          expenses: formatUsdCents(expenseCents),
          income: formatUsdCents(incomeCents),
          netIncome: formatUsdCents(netIncomeCents),
          property: propertyLabel(property),
          unit: "Property-level",
        },
        href: `/properties/${property.id}`,
        id: `property-level:${property.id}`,
        sources: compactSources([
          propertySource(property),
          ...events.map(reportSource),
        ]),
        title: `${property.code} / Property-level`,
        tone:
          netIncomeCents < BigInt(0)
            ? "danger"
            : incomeCents > BigInt(0)
              ? "success"
              : "neutral",
      }),
    ];
  });
  const rows = [...unitRows, ...propertyLevelRows];
  const recognizedEvents = singleUnit
    ? reportEvents.filter(event => event.unitId === context.viewQuery.unitId)
    : reportEvents;
  const unitProfitLossLines =
    recognizedEvents
          .map<UnitProfitLossLine>((event) => {
            const unit = event.unitId
              ? context.unitsById.get(event.unitId)
              : undefined;
            return {
              sourceHref: ownerProfitLossEventHref(event),
              recognitionBasis: event.recognitionBasis,
              sourceType: event.sourceType,
              name: event.partyName ?? "",
              type: event.sourceType === "retained_deposit_owner_credit" ? "Credit" : event.isReversal ? (context.pilotMonthlyProfitLoss ? "Credit" : "Correction") : event.economicClass === "owner_income" ? "Invoice" : "Expense",
              amountCents: event.signedAmountCents,
              category: event.categoryLabel,
              categoryCode: event.categoryCode,
              categoryId: event.categoryId,
              currency: event.currency,
              date: event.recognizedOn,
              description: event.description,
              direction:
                event.economicClass === "owner_expense"
                  ? "expense"
                  : "income",
              id: event.eventKey,
              propertyId: event.propertyId,
              unitId: event.unitId,
              property: propertyLabel(
                context.propertiesById.get(event.propertyId),
              ),
              reportingGroup: event.categoryReportingGroup,
              unit: event.unitId === null ? "Property-level" : `Unit ${unit!.unit_number}`,
            };
          })
          .toSorted(
            (first, second) =>
              compareStrings(first.date, second.date) ||
              compareStrings(first.reportingGroup, second.reportingGroup) ||
              compareStrings(first.category, second.category) ||
              compareStrings(first.id, second.id),
          );
  const incomeEvents = recognizedEvents.filter(
    (event) => event.economicClass === "owner_income",
  );
  const expenseEvents = recognizedEvents.filter(
    (event) => event.economicClass === "owner_expense",
  );
  const incomeCents = sumOwnerProfitLossEvents(incomeEvents);
  const expenseCents = sumOwnerProfitLossEvents(expenseEvents);
  const netIncomeCents = incomeCents - expenseCents;
  const incomeSourceCount = incomeEvents.length;
  const expenseSourceCount = expenseEvents.length;
  const propertyLevelCount = recognizedEvents.filter(
    (event) => event.unitId === null,
  ).length;

  return baseReport(context, {
    columns: [
      { key: "property", label: "Property" },
      { key: "unit", label: "Unit" },
      { align: "right", key: "income", label: "Income" },
      { align: "right", key: "expenses", label: "Expenses" },
      { align: "right", key: "netIncome", label: "Net income" },
    ],
    description: context.pilotMonthlyProfitLoss ? pilotProfitLossBasisNote
      : "Owner income and expense recognized by invoice or owner-cost obligation date, shown by unit with property-level activity kept explicit.",
    emptyDescription:
      "Add units or issue owner-recognized income and expense obligations for this scope.",
    emptyTitle: "No unit profit and loss rows",
    exportFilenameBase: "unit-profit-loss",
    kind: "unit-profit-loss",
    rows,
    summary: [
      metric(
        "Income",
        formatUsdCents(incomeCents),
        context.pilotMonthlyProfitLoss ? "Rent for the selected rental month and other invoiced income"
          : "Owner income recognized when tenant invoice lines are issued",
        incomeSourceCount,
      ),
      metric(
        "Expenses",
        formatUsdCents(expenseCents),
        "Management fees and owner-responsibility costs recognized when earned",
        expenseSourceCount,
      ),
      metric(
        "Net income",
        formatUsdCents(netIncomeCents),
        "Income less expenses",
        incomeSourceCount + expenseSourceCount,
      ),
      metric("Scopes", String(rows.length), "Unit and property-level rows", rows.length),
    ],
    title: "Monthly Unit Profit & Loss",
    totalsTraceLabel: `Totals trace to ${recognizedEvents.length} recognized owner event${recognizedEvents.length === 1 ? "" : "s"} in ${context.periodLabel}, including ${propertyLevelCount} property-level event${propertyLevelCount === 1 ? "" : "s"}. Tenant settlements, Ledger rows, and tenant-recharge company costs are not recognition sources.`,
    unitProfitLossBasisNote: context.pilotMonthlyProfitLoss ? pilotProfitLossBasisNote : undefined,
    unitProfitLossDetailScope:
      context.viewQuery.unitId === "all" ? undefined : "single-unit",
    unitProfitLossScopeNote: singleUnit
      ? unassignedCount > 0
        ? `Excludes ${unassignedCount} unassigned property transaction${unassignedCount === 1 ? "" : "s"}. Shared amounts have not been allocated to this unit.`
        : "Includes only income and expenses assigned to this unit."
      : undefined,
    unitProfitLossLines,
    unitProfitLossOwnerProperties: context.properties.map(property => {
      const names = context.owners.filter(owner => owner.property_id === property.id)
        .map(owner => context.peopleById.get(owner.person_id)?.display_name)
        .filter((name): name is string => Boolean(name));
      return { ownerName: [...new Set(names)].join(", ") || property.owner || "Not provided", propertyName: property.name };
    }),
  });
}

function buildPropertyPerformanceReport(context: ReportContext): TrustedReport {
  const rows = context.properties.map((property) => {
    const units = context.unitsByPropertyId.get(property.id) ?? [];
    const ledger = context.ledgerByPropertyId.get(property.id) ?? [];
    const timeline = context.timelineByPropertyId.get(property.id) ?? [];
    const incomeUsd = sumLedgerUsd(ledger.filter(isIncome), context);
    const expenseUsd = sumLedgerUsd(ledger.filter(isExpense), context, true);
    const maintenanceUsd = sumLedgerUsd(
      ledger.filter(isMaintenanceLedger),
      context,
      true,
    );
    const occupancy =
      units.length === 0
        ? "No units"
        : `${units.filter((unit) => normalizeUnitStatus(unit.status) === "occupied").length}/${units.length}`;
    const riskCount = units.filter((unit) => {
      const lease = context.activeLeaseByUnitId.get(unit.id);

      return !lease || !getUnitRent(unit, lease);
    }).length;

    return reportRow({
      cells: {
        expenses: moneyFromUsd(expenseUsd, context),
        income: moneyFromUsd(incomeUsd, context),
        maintenance: moneyFromUsd(maintenanceUsd, context),
        noi: moneyFromUsd(incomeUsd - expenseUsd, context),
        occupancy,
        property: propertyLabel(property),
        risk: String(riskCount),
      },
      href: `/properties/${property.id}`,
      id: property.id,
      sources: compactSources([
        propertySource(property),
        ...units.map(unitSource),
        ...ledger.map(ledgerSource),
        ...timeline.map(timelineSource),
      ]),
      title: propertyLabel(property),
      tone: incomeUsd - expenseUsd < 0 || riskCount > 0 ? "warning" : "success",
    });
  });
  const incomeUsd = sumLedgerUsd(context.ledgerEntries.filter(isIncome), context);
  const expenseUsd = sumLedgerUsd(
    context.ledgerEntries.filter(isExpense),
    context,
    true,
  );

  return baseReport(context, {
    columns: moneyColumns(["property", "occupancy", "income", "expenses", "noi", "maintenance", "risk"]),
    description:
      "Property-level occupancy, income, expenses, NOI, maintenance, and missing operating-record risks.",
    emptyDescription: "Add active properties or adjust the property filter.",
    emptyTitle: "No property performance rows",
    exportFilenameBase: "property-performance",
    kind: "property-performance",
    rows,
    summary: financialSummary(context, incomeUsd, expenseUsd, rows.length),
    title: "Property Performance",
    totalsTraceLabel: `Totals trace to ${context.ledgerEntries.length} ledger rows and ${context.units.length} unit rows.`,
  });
}

function buildIncomeExpenseReport(context: ReportContext): TrustedReport {
  const rows = context.ledgerEntries
    .toSorted((first, second) => first.transaction_date.localeCompare(second.transaction_date))
    .map((entry) => {
      const property = context.propertiesById.get(entry.property_id);
      const unit = entry.unit_id ? context.unitsById.get(entry.unit_id) : undefined;

      return reportRow({
        cells: {
          amount: formatMoney(entry.amount, entry.currency),
          category: normalizeCategory(entry.category),
          date: formatDate(entry.transaction_date),
          description: entry.description ?? "-",
          direction: isExpense(entry) ? "Expense" : "Income",
          property: propertyLabel(property),
          unit: unit ? unitLabel(unit) : "Property-level",
        },
        href: `/ledger?archiveState=all&entryId=${entry.id}`,
        id: entry.id,
        sources: compactSources([
          property && propertySource(property),
          unit && unitSource(unit),
          ledgerSource(entry),
        ]),
        title: `${formatDate(entry.transaction_date)} / ${normalizeCategory(entry.category)}`,
        tone: isExpense(entry) ? "warning" : "success",
      });
    });
  const incomeUsd = sumLedgerUsd(context.ledgerEntries.filter(isIncome), context);
  const expenseUsd = sumLedgerUsd(
    context.ledgerEntries.filter(isExpense),
    context,
    true,
  );

  return baseReport(context, {
    columns: [
      column("date", "Date"),
      column("direction", "Type"),
      column("category", "Category"),
      column("property", "Property"),
      column("unit", "Unit"),
      column("amount", "Amount", "right"),
      column("description", "Description"),
    ],
    description: "Ledger income and expense rows for the selected month.",
    emptyDescription: "Add ledger entries or choose another month.",
    emptyTitle: "No ledger rows in this period",
    exportFilenameBase: "income-expense",
    kind: "income-expense",
    rows,
    summary: financialSummary(context, incomeUsd, expenseUsd, rows.length),
    title: "Income & Expense",
    totalsTraceLabel: `Totals trace directly to ${rows.length} ledger rows.`,
  });
}

function buildLeaseExpiryReport(context: ReportContext): TrustedReport {
  const rows = context.leases
    .filter(
      (lease) =>
        lease.lease_end_date >= context.periodStart &&
        lease.lease_end_date <= context.periodEnd,
    )
    .toSorted((first, second) => first.lease_end_date.localeCompare(second.lease_end_date))
    .map((lease) => {
      const property = context.propertiesById.get(lease.property_id);
      const unit = lease.unit_id ? context.unitsById.get(lease.unit_id) : undefined;
      const daysToEnd = diffDays(context.periodStart, lease.lease_end_date);

      return reportRow({
        cells: {
          endDate: formatDate(lease.lease_end_date),
          property: propertyLabel(property),
          rent: formatMoney(lease.monthly_rent_amount, lease.monthly_rent_currency),
          status: formatStatus(lease.status),
          tenant: lease.tenant_name,
          unit: unit ? unitLabel(unit) : "No unit assigned",
          window: `${daysToEnd} days from period start`,
        },
        href: `/leases?archiveState=all&leaseId=${lease.id}`,
        id: lease.id,
        sources: compactSources([
          property && propertySource(property),
          unit && unitSource(unit),
          leaseSource(lease),
        ]),
        title: `${lease.tenant_name} / ${formatDate(lease.lease_end_date)}`,
        tone: activeLeaseStatuses.has(normalizeValue(lease.status)) ? "warning" : "neutral",
      });
    });

  return baseReport(context, {
    columns: [
      column("endDate", "Lease end"),
      column("tenant", "Tenant"),
      column("property", "Property"),
      column("unit", "Unit"),
      column("status", "Status"),
      column("rent", "Rent", "right"),
      column("window", "Runway"),
    ],
    description: "Lease rows whose end date falls inside the selected month.",
    emptyDescription: "Choose another month or add lease end dates.",
    emptyTitle: "No leases expire in this period",
    exportFilenameBase: "lease-expiry",
    kind: "lease-expiry",
    rows,
    summary: [
      metric("Expiring leases", String(rows.length), "Lease rows ending in period", rows.length),
      metric(
        "Active/notice",
        String(rows.filter((row) => row.tone === "warning").length),
        "Expiring leases still active or in notice",
        rows.length,
      ),
      metric("Period", context.periodLabel, "Lease end-date window", rows.length),
      metric("Properties", String(context.properties.length), "Properties in scope", context.properties.length),
    ],
    title: "Lease Expiry",
    totalsTraceLabel: `Expiry counts trace directly to ${rows.length} lease rows.`,
  });
}

function buildVacancyRiskReport(context: ReportContext): TrustedReport {
  const rows = getStatusFilteredUnits(context.units, context.viewQuery.status)
    .map((unit) => {
      const property = context.propertiesById.get(unit.property_id);
      const lease = context.activeLeaseByUnitId.get(unit.id);
      const documents = context.documentsByUnitId.get(unit.id) ?? [];
      const risks = getUnitRisks(unit, lease, documents);

      if (risks.length === 0) {
        return null;
      }

      return reportRow({
        cells: {
          documents: String(documents.length),
          property: propertyLabel(property),
          rent: getUnitRent(unit, lease)
            ? formatMoney(
                getUnitRent(unit, lease)?.amount ?? 0,
                getUnitRent(unit, lease)?.currency ?? "USD",
              )
            : "Missing",
          risk: risks.join("; "),
          status: formatStatus(unit.status),
          unit: unitLabel(unit),
        },
        href: `/units/${unit.id}`,
        id: unit.id,
        sources: compactSources([
          property && propertySource(property),
          unitSource(unit),
          lease && leaseSource(lease),
          ...documents.slice(0, 2).map(documentSource),
        ]),
        title: `${property?.code ?? "Unknown"} / Unit ${unit.unit_number}`,
        tone: risks.some((risk) => risk.includes("missing")) ? "danger" : "warning",
      });
    })
    .filter((row): row is TrustedReportRow => Boolean(row));

  return baseReport(context, {
    columns: [
      column("property", "Property"),
      column("unit", "Unit"),
      column("status", "Status"),
      column("rent", "Rent", "right"),
      column("documents", "Docs", "right"),
      column("risk", "Risk"),
    ],
    description:
      "Units where status, active lease, rent, or evidence suggests vacancy or reporting risk.",
    emptyDescription: "No vacancy or missing-record risk matched the current filters.",
    emptyTitle: "No vacancy or risk rows",
    exportFilenameBase: "vacancy-risk",
    kind: "vacancy-risk",
    rows,
    summary: [
      metric("Risk rows", String(rows.length), "Units with at least one risk", rows.length),
      metric(
        "Vacant",
        String(rows.filter((row) => row.cells.status === "Vacant").length),
        "Risk rows with vacant unit status",
        rows.length,
      ),
      metric(
        "Missing lease",
        String(rows.filter((row) => row.cells.risk.includes("lease")).length),
        "Rows where current lease is missing or mismatched",
        rows.length,
      ),
      metric(
        "Missing evidence",
        String(rows.filter((row) => row.cells.documents === "0").length),
        "Rows with no unit-linked documents",
        rows.length,
      ),
    ],
    title: "Vacancy & Lease Risk",
    totalsTraceLabel: `Risk counts trace to ${rows.length} unit rows and their lease/document links.`,
  });
}

function buildMaintenanceCostReport(context: ReportContext): TrustedReport {
  const taskRows = context.maintenanceTasks.map((task) => {
    const property = context.propertiesById.get(task.property_id);
    const unit = task.unit_id ? context.unitsById.get(task.unit_id) : undefined;
    const linkedTimeline = task.timeline_event_id
      ? context.timelineEvents.find((event) => event.id === task.timeline_event_id)
      : undefined;
    const actualCost =
      task.actual_cost_amount !== null && task.actual_cost_currency
        ? formatMoney(task.actual_cost_amount, task.actual_cost_currency)
        : "No actual cost";
    const estimate =
      task.cost_estimate_amount !== null && task.cost_estimate_currency
        ? `Est. ${formatMoney(task.cost_estimate_amount, task.cost_estimate_currency)}`
        : "No estimate";

    return reportRow({
      cells: {
        amount: `${actualCost} / ${estimate}`,
        category: normalizeCategory(task.category),
        date: formatDate(getTaskReportDate(task)),
        property: propertyLabel(property),
        source: "Case",
        status: formatStatus(task.status),
        summary: `${formatStatus(task.priority)} / ${task.title}`,
        unit: unit ? unitLabel(unit) : "Property-level",
      },
      href: `/maintenance?archiveState=all&taskId=${task.id}`,
      id: `task-${task.id}`,
      sources: compactSources([
        property && propertySource(property),
        unit && unitSource(unit),
        maintenanceTaskSource(task),
        linkedTimeline && timelineSource(linkedTimeline),
      ]),
      title: task.title,
      tone: getMaintenanceTaskTone(task, context.periodEnd),
    });
  });
  const rows = taskRows.toSorted((first, second) =>
    first.cells.date.localeCompare(second.cells.date),
  );
  const totalActualUsd = sumMaintenanceTaskActualUsd(context.maintenanceTasks);
  const totalEstimateUsd = sumMaintenanceTaskEstimateUsd(context.maintenanceTasks);
  const openTasks = context.maintenanceTasks.filter((task) =>
    isOpenMaintenanceTask(task.status),
  );

  return baseReport(context, {
    columns: [
      column("date", "Date"),
      column("source", "Source"),
      column("property", "Property"),
      column("unit", "Unit"),
      column("category", "Category"),
      column("status", "Status"),
      column("summary", "Maintenance record"),
      column("amount", "Amount", "right"),
    ],
    description:
      "Maintenance case report with category, status, property/unit, recorded costs, and estimates.",
    emptyDescription: "No maintenance cases exist for this period.",
    emptyTitle: "No maintenance records",
    exportFilenameBase: "maintenance-cost",
    kind: "maintenance-cost",
    rows,
    summary: [
      metric("Cases", String(taskRows.length), "Maintenance task/case rows", taskRows.length),
      metric("Open", String(openTasks.length), "Open maintenance cases", openTasks.length),
      metric(
        "Actual cost",
        moneyFromUsd(totalActualUsd, context),
        "Recorded maintenance case costs",
        rows.length,
      ),
      metric(
        "Estimated",
        moneyFromUsd(totalEstimateUsd, context),
        "Maintenance case cost estimates",
        taskRows.length,
      ),
    ],
    title: "Maintenance Cost",
    totalsTraceLabel: `Maintenance report traces to ${taskRows.length} maintenance cases.`,
  });
}

function buildMissingDataReport(context: ReportContext): TrustedReport {
  const rows: TrustedReportRow[] = [];

  for (const property of context.properties) {
    const owner = context.ownersByPropertyId.get(property.id);
    if (!owner && !property.owner) {
      rows.push(missingDataRow({
        issue: "Missing owner link",
        nextAction: "Open the property and attach a current owner.",
        record: propertyLabel(property),
        rowId: `property-owner-${property.id}`,
        source: propertySource(property),
      }));
    }
  }

  for (const unit of context.units) {
    const lease = context.activeLeaseByUnitId.get(unit.id);
    const rent = getUnitRent(unit, lease);
    const documents = context.documentsByUnitId.get(unit.id) ?? [];

    if (!rent) {
      rows.push(missingDataRow({
        issue: "Missing rent",
        nextAction: "Add unit rent or a current lease rent.",
        record: unitLabel(unit),
        rowId: `unit-rent-${unit.id}`,
        source: unitSource(unit),
      }));
    }

    if (normalizeUnitStatus(unit.status) === "occupied" && !lease) {
      rows.push(missingDataRow({
        href: buildLeaseCreateHref(unit),
        issue: "Occupied without active lease",
        nextAction: "Create or link the active lease.",
        record: unitLabel(unit),
        rowId: `unit-lease-${unit.id}`,
        source: unitSource(unit),
      }));
    }

    if (documents.length === 0) {
      rows.push(missingDataRow({
        href: buildDocumentCreateHref(unit),
        issue: "Missing unit evidence",
        nextAction: "Attach lease, inspection, handover, or repair evidence.",
        record: unitLabel(unit),
        rowId: `unit-docs-${unit.id}`,
        source: unitSource(unit),
      }));
    }
  }

  for (const lease of context.leases.filter(isActiveLease)) {
    if (!lease.primary_tenant_person_id) {
      rows.push(missingDataRow({
        href: `/leases?archiveState=all&leaseId=${lease.id}`,
        issue: "Lease tenant not linked to People",
        nextAction: "Attach the durable tenant/person record.",
        record: lease.tenant_name,
        rowId: `lease-person-${lease.id}`,
        source: leaseSource(lease),
      }));
    }
  }

  return baseReport(context, {
    columns: [
      column("issue", "Issue"),
      column("record", "Record"),
      column("nextAction", "Next action"),
    ],
    description:
      "Operational cleanup queue for missing owners, rent, active leases, tenant links, and evidence.",
    emptyDescription: "The current scope has the basic links needed for reporting.",
    emptyTitle: "No missing data found",
    exportFilenameBase: "missing-data",
    kind: "missing-data",
    rows,
    summary: [
      metric("Issues", String(rows.length), "Missing data rows", rows.length),
      metric(
        "Owner gaps",
        String(rows.filter((row) => row.cells.issue.includes("owner")).length),
        "Properties missing owner links",
        rows.length,
      ),
      metric(
        "Lease gaps",
        String(rows.filter((row) => row.cells.issue.includes("lease") || row.cells.issue.includes("tenant")).length),
        "Lease or tenant-link gaps",
        rows.length,
      ),
      metric(
        "Evidence gaps",
        String(rows.filter((row) => row.cells.issue.includes("evidence")).length),
        "Records missing documents",
        rows.length,
      ),
    ],
    title: "Record Readiness",
    totalsTraceLabel: `Missing-data rows trace to property, unit, and lease source records.`,
  });
}

function missingDataRow({
  href,
  issue,
  nextAction,
  record,
  rowId,
  source,
}: {
  href?: string;
  issue: string;
  nextAction: string;
  record: string;
  rowId: string;
  source: ReportSourceLink;
}) {
  return reportRow({
    cells: { issue, nextAction, record },
    href: href ?? source.href,
    id: rowId,
    sources: [source],
    title: issue,
    tone: "warning",
  });
}

function buildReportContext(input: TrustedReportInput): ReportContext {
  const scopedInput = filterReportInputByUnit({
    ...input,
    leases: projectEffectiveLeaseRent(
      input.leases,
      input.leaseTerms ?? [],
      input.effectiveLeaseDate,
    ),
    ownerProfitLossEvents: input.ownerProfitLossEvents ?? [],
    propertyCashEvents: input.propertyCashEvents ?? [],
  });
  const propertiesById = indexById(scopedInput.properties);
  const unitsById = indexById(scopedInput.units);
  const activeLeaseByUnitId = new Map<string, LeaseRow>();

  for (const lease of scopedInput.leases.filter(isActiveLease).toSorted(compareLeaseStartDesc)) {
    if (lease.unit_id && !activeLeaseByUnitId.has(lease.unit_id)) {
      activeLeaseByUnitId.set(lease.unit_id, lease);
    }
  }

  return {
    ...scopedInput,
    activeLeaseByUnitId,
    documentsByLeaseId: groupByNullable(scopedInput.documents, "lease_id"),
    documentsByLedgerId: groupByNullable(scopedInput.documents, "ledger_entry_id"),
    documentsByPropertyId: groupByNullable(scopedInput.documents, "property_id"),
    documentsByTimelineId: groupByNullable(scopedInput.documents, "timeline_event_id"),
    documentsByUnitId: groupByNullable(scopedInput.documents, "unit_id"),
    generatedAt: scopedInput.generatedAt ?? new Date().toISOString(),
    ledgerByPropertyId: groupBy(scopedInput.ledgerEntries, "property_id"),
    ledgerByUnitId: groupByNullable(scopedInput.ledgerEntries, "unit_id"),
    maintenanceByPropertyId: groupBy(scopedInput.maintenanceTasks, "property_id"),
    maintenanceByUnitId: groupByNullable(scopedInput.maintenanceTasks, "unit_id"),
    ownersByPropertyId: indexPrimaryOwners(scopedInput.owners),
    ownerProfitLossEvents: scopedInput.ownerProfitLossEvents ?? [],
    ownerProfitLossEventsByUnitId: groupByNullable(
      scopedInput.ownerProfitLossEvents ?? [],
      "unitId",
    ),
    peopleById: indexById(scopedInput.people),
    periodLabel: `${formatDate(scopedInput.periodStart)} - ${formatDate(scopedInput.periodEnd)}`,
    propertiesById,
    propertyCashEvents: scopedInput.propertyCashEvents ?? [],
    propertyCashEventsByUnitId: groupByNullable(
      scopedInput.propertyCashEvents ?? [],
      "unitId",
    ),
    scopeLabel: getScopeLabel(scopedInput.viewQuery, propertiesById, unitsById),
    timelineByPropertyId: groupBy(scopedInput.timelineEvents, "property_id"),
    timelineByUnitId: groupByNullable(scopedInput.timelineEvents, "unit_id"),
    unitsById,
    unitsByPropertyId: groupBy(scopedInput.units, "property_id"),
  };
}

function filterReportInputByUnit(input: TrustedReportInput): TrustedReportInput {
  if (input.viewQuery.unitId === "all") {
    return input;
  }

  const unitId = input.viewQuery.unitId;
  const propertyId = input.units.find((unit) => unit.id === unitId)?.property_id;

  return {
    ...input,
    ...(input.viewQuery.report === "unit-profit-loss" ? { properties: input.properties.filter(property => property.id === propertyId) } : {}),
    documents: input.documents.filter((document) => document.unit_id === unitId),
    ledgerEntries: input.ledgerEntries.filter((entry) => entry.unit_id === unitId),
    leases: input.leases.filter((lease) => lease.unit_id === unitId),
    maintenanceTasks: input.maintenanceTasks.filter((task) => task.unit_id === unitId),
    ownerProfitLossEvents: (input.ownerProfitLossEvents ?? []).filter(
      (event) =>
        event.unitId === unitId ||
        (event.unitId === null && event.propertyId === propertyId),
    ),
    propertyCashEvents: (input.propertyCashEvents ?? []).filter(
      (event) => event.unitId === unitId || event.unitId === null,
    ),
    timelineEvents: input.timelineEvents.filter((event) => event.unit_id === unitId),
    units: input.units.filter((unit) => unit.id === unitId),
  };
}

function baseReport(
  context: ReportContext,
  report: Omit<TrustedReport, "generatedAt" | "periodLabel" | "scopeLabel">,
): TrustedReport {
  return {
    ...report,
    generatedAt: context.generatedAt,
    periodLabel: context.periodLabel,
    scopeLabel: context.scopeLabel,
  };
}

function reportRow({
  cells,
  href,
  id,
  sources,
  title,
  tone,
}: {
  cells: Record<string, string>;
  href?: string;
  id: string;
  sources: ReportSourceLink[];
  title: string;
  tone?: TrustedReportRow["tone"];
}): TrustedReportRow {
  return {
    cells,
    href,
    id,
    sourceCount: sources.length,
    sourceLinks: sources,
    sourceSummary:
      sources.length === 1 ? "1 source row" : `${sources.length} source rows`,
    title,
    tone,
  };
}

function financialSummary(
  context: ReportContext,
  incomeUsd: number,
  expenseUsd: number,
  rowCount: number,
): TraceableReportMetric[] {
  const incomeSourceCount = context.ledgerEntries.filter(isIncome).length;
  const expenseSourceCount = context.ledgerEntries.filter(isExpense).length;
  const ledgerSourceCount = incomeSourceCount + expenseSourceCount;

  return [
    metric(
      "Income",
      moneyFromUsd(incomeUsd, context),
      "Income ledger rows in period",
      incomeSourceCount,
    ),
    metric(
      "Expenses",
      moneyFromUsd(expenseUsd, context),
      "Expense ledger rows in period",
      expenseSourceCount,
    ),
    metric(
      "NOI",
      moneyFromUsd(incomeUsd - expenseUsd, context),
      "Income less expenses",
      ledgerSourceCount,
    ),
    metric("Rows", String(rowCount), "Visible report rows", rowCount),
  ];
}

function metric(
  label: string,
  value: string,
  detail: string,
  sourceCount: number,
): TraceableReportMetric {
  return { detail, label, sourceCount, value };
}

function column(
  key: string,
  label: string,
  align: TrustedReportColumn["align"] = "left",
): TrustedReportColumn {
  return { align, key, label };
}

function moneyColumns(keys: string[]) {
  return keys.map((key) =>
    column(
      key,
      {
        documents: "Docs",
        expenses: "Expenses",
        income: "Income",
        maintenance: "Maintenance",
        net: "Net",
        noi: "NOI",
        occupancy: "Occupancy",
        owner: "Owner",
        ownership: "Ownership",
        property: "Property",
        risk: "Risk",
        unit: "Unit",
      }[key] ?? key,
      ["documents", "expenses", "income", "maintenance", "net", "noi", "risk"].includes(key)
        ? "right"
        : "left",
    ),
  );
}

function propertySource(property: PropertyRow): ReportSourceLink {
  return {
    href: `/properties/${property.id}`,
    id: property.id,
    label: property.code,
    recordType: "property",
  };
}

function unitSource(unit: UnitRow): ReportSourceLink {
  return {
    href: `/units/${unit.id}`,
    id: unit.id,
    label: `Unit ${unit.unit_number}`,
    recordType: "unit",
  };
}

function buildDocumentCreateHref(unit: UnitRow) {
  const params = new URLSearchParams({
    action: "create",
    category: "Unit",
    propertyId: unit.property_id,
    unitId: unit.id,
  });

  return `/documents?${params.toString()}`;
}

function buildLeaseCreateHref(unit: UnitRow) {
  const params = new URLSearchParams({
    action: "create",
    propertyId: unit.property_id,
    unitId: unit.id,
  });

  return `/leases?${params.toString()}`;
}

function leaseSource(lease: LeaseRow): ReportSourceLink {
  return {
    href: `/leases?archiveState=all&leaseId=${lease.id}`,
    id: lease.id,
    label: `Lease ${lease.tenant_name}`,
    recordType: "lease",
  };
}

function ledgerSource(entry: LedgerRow): ReportSourceLink {
  return {
    href: `/ledger?archiveState=all&entryId=${entry.id}`,
    id: entry.id,
    label: normalizeCategory(entry.category),
    recordType: "ledger",
  };
}

function timelineSource(event: TimelineRow): ReportSourceLink {
  return {
    href: `/timeline?archiveState=all&eventId=${event.id}`,
    id: event.id,
    label: event.title,
    recordType: "timeline",
  };
}

function maintenanceTaskSource(task: MaintenanceTaskRow): ReportSourceLink {
  return {
    href: `/maintenance?archiveState=all&taskId=${task.id}`,
    id: task.id,
    label: task.title,
    recordType: "maintenance",
  };
}

function documentSource(document: DocumentRow): ReportSourceLink {
  return {
    href: `/documents?archiveState=all&documentId=${document.id}`,
    id: document.id,
    label: document.file_name,
    recordType: "document",
  };
}

function compactSources(
  sources: Array<ReportSourceLink | false | null | undefined>,
) {
  const seen = new Set<string>();
  const compacted: ReportSourceLink[] = [];

  for (const source of sources) {
    if (!source) {
      continue;
    }

    const key = `${source.recordType}:${source.id}`;
    if (!seen.has(key)) {
      compacted.push(source);
      seen.add(key);
    }
  }

  return compacted;
}

function getUnitRisks(unit: UnitRow, lease: LeaseRow | undefined, docs: DocumentRow[]) {
  const risks: string[] = [];
  const status = normalizeUnitStatus(unit.status);

  if (status === "vacant") {
    risks.push("Vacant");
  }

  if (status === "occupied" && !lease) {
    risks.push("Occupied but active lease missing");
  } else if (!lease && status !== "inactive") {
    risks.push("Active lease missing");
  }

  if (!getUnitRent(unit, lease)) {
    risks.push("Rent missing");
  }

  if (docs.length === 0) {
    risks.push("Evidence missing");
  }

  return risks;
}

function getRentRollTone(unit: UnitRow, lease?: LeaseRow): TrustedReportRow["tone"] {
  if (normalizeUnitStatus(unit.status) === "occupied" && !lease) {
    return "danger";
  }

  if (!getUnitRent(unit, lease)) {
    return "warning";
  }

  return normalizeUnitStatus(unit.status) === "occupied" ? "success" : "neutral";
}

function getUnitRent(unit: UnitRow, lease?: LeaseRow) {
  if (unit.current_rent_amount !== null && unit.current_rent_currency) {
    return { amount: unit.current_rent_amount, currency: unit.current_rent_currency };
  }

  if (lease) {
    return {
      amount: lease.monthly_rent_amount,
      currency: lease.monthly_rent_currency,
    };
  }

  return null;
}

function getStatusFilteredUnits(units: UnitRow[], status: ReportStatusFilter) {
  return units
    .filter((unit) => status === "all" || normalizeUnitStatus(unit.status) === status)
    .toSorted(compareUnits);
}

function normalizeUnitStatus(status: string) {
  const normalized = normalizeValue(status);

  if (
    normalized === "occupied" ||
    normalized === "reserved" ||
    normalized === "maintenance" ||
    normalized === "inactive"
  ) {
    return normalized;
  }

  return "vacant";
}

function formatStatus(value: string) {
  return normalizeValue(value)
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeValue(value: string) {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function normalizeCategory(category: string) {
  const normalized = category.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

  return normalized
    ? normalized
        .split(" ")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(" ")
    : "Uncategorized";
}

function unitLabel(unit: UnitRow) {
  return `Unit ${unit.unit_number}${unit.floor ? ` / Floor ${unit.floor}` : ""}`;
}

function propertyLabel(property?: PropertyRow) {
  return property ? `${property.code} - ${property.name}` : "Unknown property";
}

function isIncome(entry: LedgerRow) {
  return entry.direction !== "expense";
}

function isExpense(entry: LedgerRow) {
  return entry.direction === "expense";
}

const ownerProfitLossSourceLabels: Record<string, string> = {
  expense_customer_adjustment: "cost charged to tenant",
  management_fee_occurrence: "management fee",
  owner_invoice_line: "owner bill line",
  tenant_invoice_line: "rent bill line",
  retained_deposit_owner_credit: "retained deposit credit",
};

function ownerProfitLossEventSource(
  event: OwnerProfitLossEvent,
): ReportSourceLink {
  const sourceLabel = ownerProfitLossSourceLabels[event.sourceType] ?? "entry";
  const reportingGroupLabel = normalizeCategory(event.categoryReportingGroup);
  const categoryContext =
    reportingGroupLabel.toLocaleLowerCase() ===
    event.categoryLabel.toLocaleLowerCase()
      ? event.categoryLabel
      : `${reportingGroupLabel} · ${event.categoryLabel}`;

  return {
    href: ownerProfitLossEventHref(event),
    id: event.sourceId,
    label: `${categoryContext} ${sourceLabel}`,
    recordType:
      event.economicClass === "owner_income"
        ? "income-obligation"
        : "expense-obligation",
  };
}

function sumOwnerProfitLossEvents(events: OwnerProfitLossEvent[]) {
  return events.reduce(
    (total, event) => total + event.signedAmountCents,
    BigInt(0),
  );
}

function formatUsdCents(cents: bigint) {
  const sign = cents < BigInt(0) ? "-" : "";
  const magnitude = cents < BigInt(0) ? -cents : cents;
  const dollars = magnitude / BigInt(100);
  const fraction = (magnitude % BigInt(100)).toString().padStart(2, "0");
  const groupedDollars = dollars
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return `${sign}USD ${groupedDollars}.${fraction}`;
}

function isMaintenanceLedger(entry: LedgerRow) {
  const value = `${entry.category} ${entry.description ?? ""}`.toLowerCase();

  return (
    value.includes("maintenance") ||
    value.includes("repair") ||
    value.includes("renovation") ||
    value.includes("service")
  );
}

function isOpenMaintenanceTask(status: string) {
  const normalized = normalizeValue(status);

  return normalized !== "completed" && normalized !== "cancelled";
}

function getMaintenanceTaskTone(
  task: MaintenanceTaskRow,
  periodEnd: string,
): TrustedReportRow["tone"] {
  if (normalizeValue(task.status) === "ready_for_review") {
    return "warning";
  }

  if (isOpenMaintenanceTask(task.status) && task.due_date && task.due_date < periodEnd) {
    return "danger";
  }

  if (normalizeValue(task.priority) === "urgent" || normalizeValue(task.priority) === "high") {
    return "warning";
  }

  if (normalizeValue(task.status) === "completed") {
    return "success";
  }

  return "neutral";
}

function isActiveLease(lease: LeaseRow) {
  return activeLeaseStatuses.has(normalizeValue(lease.status));
}

function compareLeaseStartDesc(first: LeaseRow, second: LeaseRow) {
  return second.lease_start_date.localeCompare(first.lease_start_date);
}

function compareUnits(first: UnitRow, second: UnitRow) {
  return (
    compareStrings(first.property_id, second.property_id) ||
    compareStrings(first.unit_number, second.unit_number)
  );
}

function compareStrings(first: string, second: string) {
  return first.localeCompare(second, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function sumLedgerUsd(
  entries: LedgerRow[],
  _context?: unknown,
  absolute = false,
) {
  return entries.reduce((total, entry) => {
    const amount = toUsd(entry.amount, entry.currency);
    const signedAmount = absolute ? Math.abs(amount) : isExpense(entry) ? -amount : amount;

    return total + signedAmount;
  }, 0);
}

function sumMaintenanceTaskActualUsd(tasks: MaintenanceTaskRow[]) {
  return tasks.reduce((total, task) => {
    if (task.actual_cost_amount === null || !task.actual_cost_currency) {
      return total;
    }

    return total + Math.abs(toUsd(task.actual_cost_amount, task.actual_cost_currency));
  }, 0);
}

function sumMaintenanceTaskEstimateUsd(tasks: MaintenanceTaskRow[]) {
  return tasks.reduce((total, task) => {
    if (task.cost_estimate_amount === null || !task.cost_estimate_currency) {
      return total;
    }

    return total + Math.abs(toUsd(task.cost_estimate_amount, task.cost_estimate_currency));
  }, 0);
}

function taskFallsInPeriod(
  task: MaintenanceTaskRow,
  period: { end: string; start: string },
) {
  const reportDate = getTaskReportDate(task);

  return reportDate >= period.start && reportDate <= period.end;
}

function getTaskReportDate(task: MaintenanceTaskRow) {
  return task.due_date ?? task.created_at.slice(0, 10);
}

function toUsd(
  amount: number,
  _currency: CurrencyCode,
  _context?: unknown,
) {
  void _currency;
  void _context;

  return amount;
}

function moneyFromUsd(
  amount: number,
  _context?: unknown,
) {
  void _context;

  return formatMoneyDisplay(amount, "USD").primary;
}

function diffDays(start: string, end: string) {
  const startMs = Date.parse(`${start}T00:00:00.000Z`);
  const endMs = Date.parse(`${end}T00:00:00.000Z`);

  return Math.round((endMs - startMs) / 86_400_000);
}

function indexById<T extends { id: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

function indexPrimaryOwners(rows: OwnerRow[]) {
  const owners = new Map<string, OwnerRow>();

  for (const owner of rows) {
    if (!owners.has(owner.property_id)) {
      owners.set(owner.property_id, owner);
    }
  }

  return owners;
}

function groupBy<T, K extends keyof T & string>(rows: T[], key: K) {
  const grouped = new Map<string, T[]>();

  for (const row of rows) {
    const value = row[key];
    if (typeof value !== "string") {
      continue;
    }

    const group = grouped.get(value) ?? [];
    group.push(row);
    grouped.set(value, group);
  }

  return grouped;
}

function groupByNullable<T, K extends keyof T & string>(rows: T[], key: K) {
  const grouped = new Map<string, T[]>();

  for (const row of rows) {
    const value = row[key];
    if (typeof value !== "string" || value.length === 0) {
      continue;
    }

    const group = grouped.get(value) ?? [];
    group.push(row);
    grouped.set(value, group);
  }

  return grouped;
}

function getScopeLabel(
  viewQuery: ReportsViewQuery,
  propertiesById: Map<string, PropertyRow>,
  unitsById: Map<string, UnitRow>,
) {
  if (viewQuery.unitId !== "all") {
    const unit = unitsById.get(viewQuery.unitId);
    const property = unit ? propertiesById.get(unit.property_id) : undefined;

    return unit
      ? `${propertyLabel(property)} / ${unitLabel(unit)}`
      : "Selected unit";
  }

  if (viewQuery.propertyId === "all") {
    return "All properties";
  }

  return propertyLabel(propertiesById.get(viewQuery.propertyId));
}

async function loadReportProperties(
  supabase: SupabaseServerClient,
  organizationId: string,
  viewQuery: ReportsViewQuery,
) {
  const rows = await readReportSourceById("report properties", (from, to) => {
    let query = supabase
    .from("properties")
    .select("id, code, name, owner, property_type, status", { count: "exact" })
    .eq("organization_id", organizationId)
    .is("archived_at", null);

  if (viewQuery.propertyId !== "all") {
    query = query.eq("id", viewQuery.propertyId);
  }

    return query.order("id").range(from, to);
  });
  return rows.sort((first, second) => first.code.localeCompare(second.code));
}

async function loadReportUnits(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
) {
  return readReportSourceBatches("report units", propertyIds, ids =>
    readReportSourceById("report units", (from, to) => supabase
    .from("units")
    .select(
      "id, property_id, unit_number, floor, size_sqm, status, current_rent_amount, current_rent_currency",
      { count: "exact" },
    )
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .is("archived_at", null)
    .order("id").range(from, to)), row => row.id);
}

async function loadReportLeases(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
) {
  return readReportSourceBatches("report leases", propertyIds, ids =>
    readReportSourceById("report leases", (from, to) => supabase
    .from("current_leases")
    .select(reportLeaseSelect, { count: "exact" })
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .is("archived_at", null)
    .order("id").range(from, to)), row => row.id);
}

async function loadReportLeaseTerms(
  supabase: SupabaseServerClient,
  organizationId: string,
  leaseIds: string[],
  effectiveDate: string,
) {
  return readReportSourceBatches("report lease terms", leaseIds, ids =>
    readReportSourceById("report lease terms", (from, to) => supabase
    .from("lease_terms")
    .select(
      "id, lease_id, term_sequence, start_date, end_date, rent_amount, rent_currency, status, archived_at",
      { count: "exact" },
    )
    .eq("organization_id", organizationId)
    .in("lease_id", ids)
    .in("status", ["active", "upcoming"])
    .is("archived_at", null)
    .lte("start_date", effectiveDate)
    .gte("end_date", effectiveDate)
    .order("id").range(from, to)), row => row.id);
}

function projectEffectiveLeaseRent(
  leases: LeaseRow[],
  terms: ReportLeaseTermRow[],
  effectiveDate?: string,
) {
  if (!effectiveDate || terms.length === 0) {
    return leases;
  }

  const termsByLeaseId = new Map<string, ReportLeaseTermRow[]>();

  for (const term of terms) {
    if (
      term.archived_at ||
      !["active", "upcoming"].includes(term.status) ||
      term.start_date > effectiveDate ||
      term.end_date < effectiveDate
    ) {
      continue;
    }

    const leaseTerms = termsByLeaseId.get(term.lease_id) ?? [];
    leaseTerms.push(term);
    termsByLeaseId.set(term.lease_id, leaseTerms);
  }

  return leases.map((lease) => {
    const applicableTerms = termsByLeaseId.get(lease.id) ?? [];

    if (applicableTerms.length !== 1) {
      return lease;
    }

    const term = applicableTerms[0];

    return {
      ...lease,
      monthly_rent_amount: Number(term.rent_amount),
      monthly_rent_currency: term.rent_currency,
    };
  });
}

async function loadReportLedger(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
  period: { end: string; start: string },
) {
  return readReportSourceBatches("report ledger entries", propertyIds, ids =>
    readReportSourceById("report ledger entries", (from, to) => supabase
    .from("ledger_entries")
    .select(
      "id, property_id, unit_id, transaction_date, direction, category, amount, currency, description",
      { count: "exact" },
    )
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .is("archived_at", null)
    .gte("transaction_date", period.start)
    .lte("transaction_date", period.end)
    .order("id").range(from, to)), row => row.id);
}

async function loadReportPropertyCashEvents({
  organizationId,
  period,
  propertyIds,
  supabase,
}: {
  organizationId: string;
  period: { end: string; start: string };
  propertyIds: string[];
  supabase: SupabaseServerClient;
}) {
  const eventLists: PropertyCashEvent[][] = [];
  let loadedEvents = 0;
  for (let offset = 0; offset < propertyIds.length; offset += 4) {
    eventLists.push(...await Promise.all(propertyIds.slice(offset, offset + 4).map(async (propertyId) => {
      const events: PropertyCashEvent[] = [];

      for await (const event of iteratePropertyCashEvents(
        supabase as unknown as PropertyCashEventsRpcClient,
        {
          currency: "USD",
          organizationId,
          periodEnd: period.end,
          periodStart: period.start,
          propertyId,
        },
      )) {
        assertReportSourceWithinLimit("report property cash events", ++loadedEvents);
        events.push(event);
      }

      return events;
    })));
  }

  return eventLists.flat();
}

async function loadReportOwnerProfitLossEvents({
  organizationId,
  period,
  propertyIds,
  rentalMonth,
  supabase,
}: {
  organizationId: string;
  period: { end: string; start: string };
  propertyIds: string[];
  rentalMonth?: boolean;
  supabase: SupabaseServerClient;
}) {
  const eventLists: OwnerProfitLossEvent[][] = [];
  let loadedEvents = 0;
  for (let offset = 0; offset < propertyIds.length; offset += 4) {
    eventLists.push(...await Promise.all(propertyIds.slice(offset, offset + 4).map(async (propertyId) => {
      const events: OwnerProfitLossEvent[] = [];

      for await (const event of iterateOwnerProfitLossEvents(
        supabase as unknown as OwnerProfitLossEventsRpcClient,
        {
          currency: "USD",
          organizationId,
          rentalMonth,
          periodEnd: period.end,
          periodStart: period.start,
          propertyId,
        },
      )) {
        assertReportSourceWithinLimit("report owner profit and loss events", ++loadedEvents);
        events.push(event);
      }

      const names = new Map<string, string>();
      for (let offset = 0; offset < events.length; offset += 200) {
        const keys = events.slice(offset, offset + 200).map((event) => event.eventKey);
        const nameRows = await readReportSource("profit and loss transaction names", (from, to) => supabase.rpc("get_owner_profit_loss_names", {
          p_organization_id: organizationId,
          p_property_id: propertyId,
          p_event_keys: keys,
        }, { count: "exact" }).order("event_key").range(from, to), row => row.event_key,
          (previous, current) => compareReportKeys(previous.event_key, current.event_key));
        for (const row of nameRows) {
          if (!keys.includes(row.event_key) || names.has(row.event_key)) {
            throw new Error("Profit and loss transaction names are ambiguous.");
          }
          names.set(row.event_key, row.party_name);
        }
      }
      return events.map((event) => ({
        ...event,
        partyName: names.get(event.eventKey) ?? "",
      }));
    })));
  }

  return eventLists.flat();
}

async function loadReportTimeline(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
  period: { end: string; start: string },
) {
  return readReportSourceBatches("report timeline events", propertyIds, ids =>
    readReportSourceById("report timeline events", (from, to) => supabase
    .from("timeline_events")
    .select(
      "id, property_id, unit_id, lease_id, ledger_entry_id, event_date, event_type, title, description, cost_amount, cost_currency",
      { count: "exact" },
    )
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .is("archived_at", null)
    .gte("event_date", period.start)
    .lte("event_date", period.end)
    .order("id").range(from, to)), row => row.id);
}

async function loadReportMaintenanceTasks(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
  period: { end: string; start: string },
) {
  const periodEndExclusive = addIsoDays(period.end, 1);
  const rows = await readReportSourceBatches("report maintenance cases", propertyIds, ids =>
    readReportSourceById("report maintenance cases", (from, to) => supabase
    .from("tasks")
    .select(
      "id, property_id, unit_id, title, category, priority, status, due_date, due_time, cost_estimate_amount, cost_estimate_currency, actual_cost_amount, actual_cost_currency, recurrence_frequency, timeline_event_id, created_at",
      { count: "exact" },
    )
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .is("archived_at", null)
    .or(
      `and(due_date.gte.${period.start},due_date.lte.${period.end}),and(due_date.is.null,created_at.gte.${period.start}T00:00:00.000Z,created_at.lt.${periodEndExclusive}T00:00:00.000Z)`,
    )
    .order("id").range(from, to)), row => row.id);

  return (rows as MaintenanceTaskRow[]).filter((task) =>
    taskFallsInPeriod(task, period),
  );
}

async function loadReportOwners(
  supabase: SupabaseServerClient,
  organizationId: string,
  propertyIds: string[],
) {
  return readReportSourceBatches("report owners", propertyIds, ids =>
    readReportSourceById("report owners", (from, to) => supabase
    .from("property_owners")
    .select("id, property_id, person_id, ownership_label, ownership_percent", {
      count: "exact",
    })
    .eq("organization_id", organizationId)
    .in("property_id", ids)
    .eq("is_primary", true)
    .is("archived_at", null)
    .is("ended_on", null)
    .order("id").range(from, to)), row => row.id);
}

async function loadReportPeople(
  supabase: SupabaseServerClient,
  organizationId: string,
  personIds: ReadonlySet<string>,
) {
  if (personIds.size === 0) {
    return [];
  }

  return readReportSourceBatches("report owner people", personIds, ids =>
    readReportSourceById("report owner people", (from, to) => supabase
    .from("people")
    .select("id, display_name", { count: "exact" })
    .eq("organization_id", organizationId)
    .in("id", ids)
    .is("archived_at", null)
    .order("id").range(from, to)), row => row.id);
}

function ownerProfitLossEventHref(event: OwnerProfitLossEvent): string | undefined {
  if (event.sourceType === "retained_deposit_owner_credit" && event.leaseId) {
    return `/leases/${encodeURIComponent(event.leaseId)}?section=rent`;
  }
  if (event.sourceParentType === "tenant_invoice" && event.sourceParentId) {
    return `/rent-income?invoiceId=${encodeURIComponent(event.sourceParentId)}${event.leaseId ? `&leaseId=${encodeURIComponent(event.leaseId)}` : ""}`;
  }
  if (event.sourceType === "owner_invoice_line" || event.sourceType === "expense_customer_adjustment") {
    return `/bills-expenses?sourceType=${event.sourceType}&sourceId=${encodeURIComponent(event.sourceType === "owner_invoice_line" ? event.reversalOfId ?? event.sourceId : event.sourceId)}`;
  }
}
