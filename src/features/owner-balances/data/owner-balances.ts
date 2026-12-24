import { compareUnitNames, summarizeUnitNames } from "@/lib/unit-order";
import { requireOwnerBalanceReadContext } from "@/lib/auth/context";
import { retainedDepositStatementDetail, type RetainedDepositStatementClient } from "@/features/reports/data/retained-deposit-statement-detail";
import { createSupabaseServerClient } from "@/lib/db/server";
import { readAllRowsByIds } from "@/lib/db/read-all-rows";
import { readReportSource } from "@/features/reports/data/report-source-completeness";
import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { formatPropertyOptionLabel } from "@/lib/entity-option-labels";
import { canonicalizeSignedOwnerOpeningAmount } from "@/features/owner-balances/owner-balance.money";
import {
  OWNER_BALANCE_COMPONENTS,
  type OwnerAccountRegisterRecord,
  type OwnerBalanceComponent,
  type OwnerBalanceData,
  type OwnerBalancePeriodRecord,
  type OwnerBalancePeriodStatus,
  type OwnerBalanceSourceRecord,
  type OwnerWithdrawalCapacity,
} from "@/features/owner-balances/owner-balance.types";
import type { Database } from "@/types/database";

type OwnerBalanceLedgerRow = Database["public"]["Functions"]["get_owner_balance_ledger"]["Returns"][number] & {
  available_withdrawal: string | null;
  blocked_reason_code: string | null;
  blocked_reason_detail: unknown;
  closing_amount: string | null;
  component: OwnerBalanceComponent | null;
  input_hash: string | null;
  input_watermark: string | null;
  movement_amount: string | null;
  opening_amount: string | null;
};

type OwnerEventQueueRow = Database["public"]["Functions"]["get_owner_event_allocation_queue"]["Returns"][number] & {
  allocation_set_id: string | null;
  remediation_code: string | null;
  remediation_detail: unknown;
};

type GeneratedOwnerBalanceSourceRow =
  Database["public"]["Functions"]["get_owner_balance_source_ledger"]["Returns"][number];
type OwnerBalanceSourceRow = Omit<
  GeneratedOwnerBalanceSourceRow,
  | "component"
  | "movement_id"
  | "reversal_of_allocation_set_id"
  | "reversal_of_movement_id"
  | "signed_amount"
> & {
  component: OwnerBalanceComponent | null;
  movement_id: string | null;
  reversal_of_allocation_set_id: string | null;
  reversal_of_movement_id: string | null;
  signed_amount: string | null;
};

type OwnerBalanceScope = {
  currency: "USD";
  periodStart: string;
  periodEnd: string;
  propertyId?: string;
  ownerPersonId?: string;
  registerPage?: number;
  includeArchivedUnits?: boolean;
  completeStatementSources?: boolean;
};

const OWNER_ACCOUNT_REGISTER_PAGE_SIZE = 12;
const OWNER_ACCOUNT_REGISTER_RPC_CONCURRENCY = 4;

type OwnerAccountReadContext = {
  units?: {id: string; property_id: string; unit_number: string; archived_at?: string | null}[];
  properties: { id: string; code: string; name: string }[];
  people: { id: string; display_name: string }[];
  assignments: { id: string; property_id: string; person_id: string; started_on: string | null; ended_on: string | null }[];
};

const PERIOD_STATUSES = new Set<OwnerBalancePeriodStatus>([
  "blocked",
  "closed",
  "ready",
  "stale",
]);

export async function getOwnerBalanceData(
  scope: OwnerBalanceScope,
): Promise<OwnerBalanceData> {
  const context = await requireOwnerBalanceReadContext();
  return withFinancialReadContext(context.organizationId, async (financialContext) => ({
    ...await loadOwnerBalanceData(scope, context.organizationId),
    financialGeneration: financialContext.generation,
  }), scope.periodStart);
}

async function loadOwnerBalanceData(scope: OwnerBalanceScope, organizationId: string): Promise<OwnerBalanceData> {
  const context = { organizationId };
  const supabase = await createSupabaseServerClient();

  // This catalog is already limited to properties the caller may read. Load it
  // before applying URL filters so stale IDs can be cleared by the page instead
  // of failing the catalog's optional requested-property authorization check.
  const scopeResult = await supabase.rpc("get_owner_account_read_context", {
    p_organization_id: context.organizationId,
  });
  if (scopeResult.error) {
    throw new Error("Unable to load authoritative owner balance scope.");
  }
  const readContext = scopeResult.data as unknown as OwnerAccountReadContext | null;
  if (!readContext || !Array.isArray(readContext.properties) || !Array.isArray(readContext.people) || !Array.isArray(readContext.assignments)) {
    throw new Error("Unable to load authoritative owner balance scope: Invalid account projection.");
  }

  const unitOptions = (readContext.units ?? []).filter(unit => scope.includeArchivedUnits || !unit.archived_at).map(unit => ({ id: unit.id, propertyId: unit.property_id, label: unit.unit_number }));
  const propertyOptions = readContext.properties.map((property) => ({
    id: property.id,
    label: formatPropertyOptionLabel(property),
  }));
  const assignments = readContext.assignments;
  const explicitOwnerIds = new Set(
    assignments.map((assignment) => assignment.person_id),
  );
  const ownerPropertyIds = new Map<string, Set<string>>();
  for (const assignment of assignments) {
    const propertyIds = ownerPropertyIds.get(assignment.person_id) ?? new Set();
    propertyIds.add(assignment.property_id);
    ownerPropertyIds.set(assignment.person_id, propertyIds);
  }
  const ownerOptions = readContext.people
    .filter((person) => explicitOwnerIds.has(person.id))
    .map((person) => ({
      id: person.id,
      label: person.display_name,
      propertyIds: Array.from(ownerPropertyIds.get(person.id) ?? []).sort(),
    }));

  const propertyLabels = new Map(
    propertyOptions.map((option) => [option.id, option.label]),
  );
  const ownerLabels = new Map(
    ownerOptions.map((option) => [option.id, option.label]),
  );
  const unitNames = new Map<string, string[]>();
  for (const unit of readContext.units ?? []) {
    if (unit.archived_at) continue;
    unitNames.set(unit.property_id, [...(unitNames.get(unit.property_id) ?? []), unit.unit_number]);
  }
  const accountUnitLabels = new Map([...unitNames].map(([propertyId, names]) => [propertyId, summarizeUnitNames(names)]));
  const accountAssignments = uniqueAccountAssignments(
    assignments.filter(
      (assignment) =>
        (!scope.propertyId || assignment.property_id === scope.propertyId) &&
        (!scope.ownerPersonId || assignment.person_id === scope.ownerPersonId) &&
        assignment.started_on !== null &&
        assignment.started_on <= endOfMonth(scope.periodEnd) &&
        (!assignment.ended_on || assignment.ended_on >= scope.periodStart) &&
        propertyLabels.has(assignment.property_id) &&
        ownerLabels.has(assignment.person_id),
    ),
  ).sort(
    (left, right) =>
      compareUnitNames(accountUnitLabels.get(left.property_id), accountUnitLabels.get(right.property_id)) ||
      ownerLabels.get(left.person_id)!.localeCompare(
        ownerLabels.get(right.person_id)!,
      ) ||
      propertyLabels.get(left.property_id)!.localeCompare(
        propertyLabels.get(right.property_id)!,
      ),
  );
  const hasExactScope = Boolean(
    scope.propertyId &&
      scope.ownerPersonId &&
      assignments.some(
        (assignment) =>
          assignment.property_id === scope.propertyId &&
          assignment.person_id === scope.ownerPersonId &&
          propertyLabels.has(assignment.property_id) &&
          ownerLabels.has(assignment.person_id),
      ),
  );

  if (!hasExactScope) {
    const accountTotal = accountAssignments.length;
    const accountPageCount = Math.max(
      1,
      Math.ceil(accountTotal / OWNER_ACCOUNT_REGISTER_PAGE_SIZE),
    );
    const accountPage = Math.min(
      Math.max(scope.registerPage ?? 1, 1),
      accountPageCount,
    );
    const pageStart =
      (accountPage - 1) * OWNER_ACCOUNT_REGISTER_PAGE_SIZE;
    const accounts = await loadOwnerAccountRegister({
      assignments: accountAssignments.slice(
        pageStart,
        pageStart + OWNER_ACCOUNT_REGISTER_PAGE_SIZE,
      ),
      currency: scope.currency,
      organizationId: context.organizationId,
      ownerLabels,
      periodEnd: scope.periodEnd,
      periodStart: scope.periodStart,
      propertyLabels,
      supabase,
      unitLabels: accountUnitLabels,
    });
    return {
      accountPage,
      accountPageCount,
      accountPageSize: OWNER_ACCOUNT_REGISTER_PAGE_SIZE,
      accountTotal,
      accounts,
      unitOptions,
      ownerOptions,
      periods: [],
      propertyOptions,
      queue: [],
      sources: [],
      withdrawalCapacity: null,
    };
  }

  const propertyId = scope.propertyId;
  const ownerPersonId = scope.ownerPersonId;
  if (!propertyId || !ownerPersonId) {
    throw new Error("Invalid authoritative owner balance scope.");
  }

  const asOfDate = endOfMonth(scope.periodEnd);
  const sourceScope = {
    p_currency: scope.currency,
    p_organization_id: organizationId,
    p_owner_person_id: ownerPersonId,
    p_period_end: scope.periodEnd,
    p_period_start: scope.periodStart,
    p_property_id: propertyId,
  };
  const readQueue = () => supabase.rpc("get_owner_event_allocation_queue", {
    p_currency: scope.currency,
    p_organization_id: context.organizationId,
    p_period_end: asOfDate,
    p_period_start: scope.periodStart,
    p_property_id: propertyId,
  });
  const readCapacity = () => supabase.rpc("get_owner_available_withdrawal", {
    p_as_of_date: asOfDate,
    p_currency: scope.currency,
    p_organization_id: context.organizationId,
    p_owner_person_id: ownerPersonId,
    p_property_id: propertyId,
  });
  const [ledgerResult, initialQueueResult, sourcesResult, initialCapacityResult] = await Promise.all([
    supabase.rpc("get_owner_balance_ledger", {
      p_currency: scope.currency,
      p_organization_id: context.organizationId,
      p_owner_person_id: ownerPersonId,
      p_period_end: scope.periodEnd,
      p_period_start: scope.periodStart,
      p_property_id: propertyId,
    }),
    readQueue(),
    scope.completeStatementSources
      ? readReportSource("owner statement source ledger", (from, to) =>
          supabase.rpc("get_owner_balance_source_ledger", sourceScope, { count: "exact" })
            .order("event_date").order("allocation_set_id").order("movement_id").range(from, to),
          row => JSON.stringify([row.allocation_set_id, row.movement_id]))
          .then(data => ({ data, error: null }))
      : supabase.rpc("get_owner_balance_source_ledger", sourceScope),
    readCapacity(),
  ]);

  // Don't add load if any other error already makes this report unusable.
  if (
    ledgerResult.error ||
    sourcesResult.error ||
    (initialQueueResult.error && !isStatementTimeout(initialQueueResult.error)) ||
    (initialCapacityResult.error && !isStatementTimeout(initialCapacityResult.error))
  ) {
    throw new Error("Unable to load authoritative owner balances.");
  }

  // Retry only confirmed statement timeouts, once and sequentially after the
  // initial reads finish. Both attempts remain inside the financial read guard.
  const queueResult = initialQueueResult.error ? await readQueue() : initialQueueResult;
  if (queueResult.error) throw new Error("Unable to load authoritative owner balances.");
  const capacityResult = initialCapacityResult.error ? await readCapacity() : initialCapacityResult;
  if (capacityResult.error) throw new Error("Unable to load authoritative owner balances.");

  const sources = mapSources((sourcesResult.data ?? []) as OwnerBalanceSourceRow[]);
  // This source type also includes legacy invoice cash allocations. Only actual
  // owner_payments IDs can be submitted to reverse_owner_invoice_payment.
  const paymentIds = sources.filter(source => source.sourceType === "owner_invoice_payment").map(source => source.sourceId);
  const distributionIds = sources.filter(source => source.sourceType === "owner_distribution").map(source => source.sourceId);
  const [paymentResult, paymentReversalResult, distributionResult, distributionReversalResult] = await Promise.all([
    readAllRowsByIds(paymentIds, (ids, from, to) => supabase.from("owner_payments")
      .select("id, amount::text, received_date, payment_number, reference")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId)
      .eq("owner_person_id", ownerPersonId).eq("currency", scope.currency)
      .in("id", ids).is("reversal_of_id", null)
      .gte("received_date", scope.periodStart).lte("received_date", endOfMonth(scope.periodEnd))
      .order("id").range(from, to)),
    // Reversals can be recorded in a later month than their original payment.
    readAllRowsByIds(paymentIds, (ids, from, to) => supabase.from("owner_payments")
      .select("id, reversal_of_id")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId)
      .eq("owner_person_id", ownerPersonId).eq("currency", scope.currency)
      .in("reversal_of_id", ids).order("id").range(from, to)),
    readAllRowsByIds(distributionIds, (ids, from, to) => supabase.from("property_withdrawals")
      .select("id, amount::text, withdrawal_date, reference")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId)
      .eq("owner_person_id", ownerPersonId).eq("currency", scope.currency)
      .in("id", ids).is("reversal_of_id", null)
      .gte("withdrawal_date", scope.periodStart).lte("withdrawal_date", endOfMonth(scope.periodEnd))
      .order("id").range(from, to)),
    readAllRowsByIds(distributionIds, (ids, from, to) => supabase.from("property_withdrawals")
      .select("id, reversal_of_id")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId)
      .eq("owner_person_id", ownerPersonId).eq("currency", scope.currency)
      .in("reversal_of_id", ids).order("id").range(from, to)),
  ]);
  if (paymentResult.error || paymentReversalResult.error || distributionResult.error || distributionReversalResult.error) throw new Error("Unable to load owner transaction choices.");
  const reversedPaymentIds = new Set((paymentReversalResult.data ?? []).map(payment => payment.reversal_of_id));
  const ownerInvoicePayments = (paymentResult.data ?? []).filter(payment => !reversedPaymentIds.has(payment.id)).map(payment => ({
    id: payment.id, eventDate: payment.received_date,
    amount: canonicalizeSignedOwnerOpeningAmount(payment.amount),
    reference: payment.reference ? `${payment.payment_number} · ${payment.reference}` : payment.payment_number,
  }));
  const reversedDistributionIds = new Set((distributionReversalResult.data ?? []).map(distribution => distribution.reversal_of_id));
  const ownerDistributions = (distributionResult.data ?? []).filter(distribution => !reversedDistributionIds.has(distribution.id)).map(distribution => ({
    id: distribution.id, eventDate: distribution.withdrawal_date,
    amount: canonicalizeSignedOwnerOpeningAmount(distribution.amount),
    reference: distribution.reference ?? "Owner distribution",
  }));
  const contributionIds = [...new Set(sources.filter(source => ["owner_contribution", "owner_reimbursement", "reversal"].includes(source.sourceType)).map(source => source.sourceLineId))];
  const contributionUnits = new Map<string, string | null>();
  for (let offset = 0; offset < contributionIds.length; offset += 200) {
    const result = await supabase.from("owner_cash_events").select("id, unit_id")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId)
      .in("id", contributionIds.slice(offset, offset + 200));
    if (result.error) throw new Error("Unable to load contribution unit details.");
    for (const event of result.data ?? []) contributionUnits.set(event.id, event.unit_id);
  }
  const unitLabels = new Map((readContext.units ?? []).map(unit => [unit.id, unit.unit_number]));
  const adjustmentIds = [...new Set(sources.filter(source => source.sourceType === "owner_balance_adjustment").map(source => source.sourceLineId))];
  const adjustments = new Map<string, { reason: string; reversal_of_id: string | null }>();
  const removedAdjustments = new Set<string>();
  for (let offset = 0; offset < adjustmentIds.length; offset += 200) {
    const ids = adjustmentIds.slice(offset, offset + 200);
    const result = await supabase.from("owner_balance_adjustments").select("id, reason, reversal_of_id")
      .eq("organization_id", context.organizationId).eq("property_id", propertyId).in("id", ids);
    if (result.error) throw new Error("Unable to load balance adjustment details.");
    for (const row of result.data ?? []) adjustments.set(row.id, row);
    // A removal can be dated in another month than the page shows.
    const removals = await supabase.from("owner_balance_adjustments").select("reversal_of_id")
      .eq("organization_id", context.organizationId).in("reversal_of_id", ids);
    if (removals.error) throw new Error("Unable to load balance adjustment details.");
    for (const row of removals.data ?? []) if (row.reversal_of_id) removedAdjustments.add(row.reversal_of_id);
  }
  const retainedUnits = new Map(await Promise.all(sources.filter(source => source.sourceType === "retained_deposit_owner_credit").map(async source => {
    const detail = await retainedDepositStatementDetail(supabase as unknown as RetainedDepositStatementClient, {
      organizationId: context.organizationId, propertyId, ownerPersonId,
      depositEventId: source.sourceLineId, sourceFingerprint: source.sourceFingerprint,
    }, { properties: readContext.properties, units: readContext.units ?? [] });
    return [source.sourceLineId, detail] as const;
  })));

  return {
    accountPage: 1,
    accountPageCount: 1,
    accountPageSize: OWNER_ACCOUNT_REGISTER_PAGE_SIZE,
    accountTotal: 1,
    ownerInvoicePayments,
    ownerDistributions,
    accounts: [],
    unitOptions,
    ownerOptions,
    periods: mapPeriods((ledgerResult.data ?? []) as OwnerBalanceLedgerRow[]),
    propertyOptions,
    queue: ((queueResult.data ?? []) as OwnerEventQueueRow[]).map((row) => ({
      allocationSetId: row.allocation_set_id,
      allocationState: row.allocation_state,
      eventDate: row.event_date,
      grossSignedAmount: canonicalizeSignedOwnerOpeningAmount(row.gross_signed_amount),
      remediationCode: row.remediation_code,
      remediationDetail: row.remediation_detail,
      sourceId: row.source_id,
      sourceLineId: row.source_line_id,
      sourceType: row.source_type,
    })),
    sources: sources.map(source => {
      const adjustment = adjustments.get(source.sourceLineId);
      if (source.sourceType === "owner_balance_adjustment" && adjustment) {
        return { ...source, adjustment: { reason: adjustment.reason, removesAdjustment: Boolean(adjustment.reversal_of_id),
          removed: removedAdjustments.has(source.sourceLineId) } };
      }
      const retained = retainedUnits.get(source.sourceLineId);
      if (source.sourceType === "retained_deposit_owner_credit" && retained) return { ...source, unitId: retained.unitId, unitLabel: retained.unit };
      const unitId = contributionUnits.get(source.sourceLineId);
      return unitId ? { ...source, unitId, unitLabel: unitLabels.get(unitId) ?? "Unit contribution" } : source;
    }),
    withdrawalCapacity: mapWithdrawalCapacity(capacityResult.data),
  };
}

function isStatementTimeout(error: { code: string; message: string } | null) {
  // SQLSTATE 57014 also covers user cancellation, which must not be retried.
  return error?.code === "57014" &&
    error.message === "canceling statement due to statement timeout";
}

type OwnerAssignment = {
  ended_on: string | null;
  person_id: string;
  property_id: string;
  started_on: string | null;
};

function uniqueAccountAssignments<T extends OwnerAssignment>(assignments: T[]) {
  const unique = new Map<string, T>();
  for (const assignment of assignments) {
    const key = `${assignment.property_id}:${assignment.person_id}`;
    const existing = unique.get(key);
    if (
      !existing ||
      (assignment.started_on ?? "") > (existing.started_on ?? "")
    ) {
      unique.set(key, assignment);
    }
  }
  return [...unique.values()];
}

/** One slow read should not lose the whole list. These reads change nothing, so a second try is safe. */
async function readTwice<T extends { error: unknown }>(read: () => PromiseLike<T>): Promise<T> {
  const first = await read();
  return first.error ? read() : first;
}

async function loadOwnerAccountRegister({
  assignments,
  currency,
  organizationId,
  ownerLabels,
  periodEnd,
  periodStart,
  propertyLabels,
  supabase,
  unitLabels,
}: {
  assignments: OwnerAssignment[];
  currency: "USD";
  organizationId: string;
  ownerLabels: Map<string, string>;
  periodEnd: string;
  periodStart: string;
  propertyLabels: Map<string, string>;
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  unitLabels: Map<string, string>;
}): Promise<OwnerAccountRegisterRecord[]> {
  const asOfDate = endOfMonth(periodEnd);
  const propertyIds = Array.from(
    new Set(assignments.map((assignment) => assignment.property_id)),
  );
  const queueEntries = await mapWithConcurrency(
    propertyIds,
    OWNER_ACCOUNT_REGISTER_RPC_CONCURRENCY,
    async (propertyId) => {
      const result = await readTwice(() => supabase.rpc("get_owner_event_allocation_queue", {
          p_currency: currency,
          p_organization_id: organizationId,
          p_period_end: asOfDate,
          p_period_start: periodStart,
          p_property_id: propertyId,
        }));
      if (result.error) {
        throw new Error("Unable to load authoritative owner account register.");
      }
      return [
        propertyId,
        mapQueue((result.data ?? []) as OwnerEventQueueRow[]),
      ] as const;
    },
  );
  const queueByProperty = new Map(queueEntries);

  // The caller already put these in unit order.
  return mapWithConcurrency(
    assignments,
    Math.max(1, Math.floor(OWNER_ACCOUNT_REGISTER_RPC_CONCURRENCY / 2)),
    async (assignment) => {
      const [ledgerResult, capacityResult] = await Promise.all([
        readTwice(() => supabase.rpc("get_owner_balance_ledger", {
          p_currency: currency,
          p_organization_id: organizationId,
          p_owner_person_id: assignment.person_id,
          p_period_end: periodEnd,
          p_period_start: periodStart,
          p_property_id: assignment.property_id,
        })),
        readTwice(() => supabase.rpc("get_owner_available_withdrawal", {
          p_as_of_date: asOfDate,
          p_currency: currency,
          p_organization_id: organizationId,
          p_owner_person_id: assignment.person_id,
          p_property_id: assignment.property_id,
        })),
      ]);

      if (ledgerResult.error || capacityResult.error) {
        throw new Error("Unable to load authoritative owner account register.");
      }

      const periods = mapPeriods(
        (ledgerResult.data ?? []) as OwnerBalanceLedgerRow[],
      );
      const period = periods.find((item) => item.monthStart === periodStart) ?? null;
      const capacity = mapWithdrawalCapacity(capacityResult.data);
      const queue = (queueByProperty.get(assignment.property_id) ?? []).filter(item => item.allocationState !== "allocated");
      const issueCodes = Array.from(
        new Set(
          queue.map(
            (item) => item.remediationCode ?? item.allocationState,
          ),
        ),
      );
      if (period?.blockedReasonCode) {
        issueCodes.push(period.blockedReasonCode);
      }
      const remediationPath = queue
        .map((item) => ownerRemediationPath(item.remediationDetail))
        .find((value): value is string => value !== null) ?? null;

      return {
        ownerBalance: capacity.ownerBalance,
        availableAmount:
          period && capacity.status === "available"
            ? capacity.availableWithdrawal
            : null,
        issueCodes: Array.from(new Set(issueCodes)),
        issueCount:
          queue.length > 0
            ? queue.length
            : period?.status === "blocked"
              ? blockedIssueCount(period.blockedReasonDetail)
              : 0,
        lastActivityDate:
          registerActivityDate(period?.inputWatermark, capacity.asOfDate),
        lastActivityDetail: period?.inputWatermark ?? null,
        ownerLabel: ownerLabels.get(assignment.person_id)!,
        ownerPersonId: assignment.person_id,
        periodStatus: period?.status ?? null,
        propertyId: assignment.property_id,
        propertyLabel: propertyLabels.get(assignment.property_id)!,
        remediationPath,
        unitLabel: unitLabels.get(assignment.property_id) ?? "",
        withdrawalStatus: capacity.status,
      } satisfies OwnerAccountRegisterRecord;
    },
  );
}

function registerActivityDate(
  inputWatermark: string | null | undefined,
  fallbackDate: string,
) {
  return inputWatermark?.match(/^\d{4}-\d{2}-\d{2}(?=T|$)/)?.[0] ?? fallbackDate;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  map: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await map(items[index]!, index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function ownerRemediationPath(value: unknown) {
  if (!value || typeof value !== "object" || !("setup_path" in value)) {
    return null;
  }
  const path = (value as { setup_path?: unknown }).setup_path;
  return typeof path === "string" && path.startsWith("/properties/")
    ? path
    : null;
}

function blockedIssueCount(value: unknown) {
  if (!value || typeof value !== "object" || !("source_count" in value)) {
    return 1;
  }
  const count = (value as { source_count?: unknown }).source_count;
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0
    ? count
    : 1;
}

function mapQueue(rows: OwnerEventQueueRow[]) {
  return rows.map((row) => ({
    allocationSetId: row.allocation_set_id,
    allocationState: row.allocation_state,
    eventDate: row.event_date,
    grossSignedAmount: canonicalizeSignedOwnerOpeningAmount(row.gross_signed_amount),
    remediationCode: row.remediation_code,
    remediationDetail: row.remediation_detail,
    sourceId: row.source_id,
    sourceLineId: row.source_line_id,
    sourceType: row.source_type,
  }));
}

function readOwnerBalance(row: Record<string, unknown>, held: string) {
  // Old and non-Pilot responses only describe withdrawal capacity.
  if (!("owner_balance" in row)) return undefined;
  const amount = row.owner_balance;
  const postedDue = row.posted_owner_due;
  const pendingCharges = row.pending_owner_charges;
  const pendingCount = row.pending_charge_count;
  const money = (input: unknown): input is string =>
    typeof input === "string" && /^-?(?:0|[1-9]\d{0,12})\.\d{2}$/.test(input);
  const cents = (value: string) => BigInt(value.replace(".", ""));
  if (!money(amount) || !money(postedDue) || !money(pendingCharges) ||
      typeof pendingCount !== "number" || !Number.isSafeInteger(pendingCount) || pendingCount < 0 ||
      (pendingCount === 0 && cents(pendingCharges) !== BigInt(0)) ||
      cents(amount) !== cents(held) - cents(postedDue) - cents(pendingCharges)) {
    throw new Error("Invalid owner balance breakdown.");
  }
  return { amount, postedDue, pendingCharges, pendingCount };
}

function mapWithdrawalCapacity(value: unknown): OwnerWithdrawalCapacity {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid authoritative owner distribution capacity.");
  }
  const row = value as Record<string, unknown>;
  if (
    typeof row.as_of_date !== "string" ||
    typeof row.authoritative_held_cash !== "string" ||
    (row.available_withdrawal !== null &&
      typeof row.available_withdrawal !== "string") ||
    typeof row.committed_reserved !== "string" ||
    (row.period_status !== null && typeof row.period_status !== "string") ||
    typeof row.status !== "string"
  ) {
    throw new Error("Invalid authoritative owner distribution capacity.");
  }
  const authoritativeHeldCash = canonicalizeSignedOwnerOpeningAmount(row.authoritative_held_cash);
  return {
    ownerBalance: readOwnerBalance(row, authoritativeHeldCash),
    asOfDate: row.as_of_date,
    authoritativeHeldCash,
    availableWithdrawal: row.available_withdrawal === null
      ? null
      : canonicalizeSignedOwnerOpeningAmount(row.available_withdrawal),
    committedReserved: canonicalizeSignedOwnerOpeningAmount(
      row.committed_reserved,
    ),
    periodStatus: row.period_status,
    status: row.status,
  };
}

function mapSources(rows: OwnerBalanceSourceRow[]): OwnerBalanceSourceRecord[] {
  const sources = new Map<string, OwnerBalanceSourceRecord>();

  for (const row of rows) {
    if (!/^\d{1,3}\.\d{3}$/.test(row.ownership_percent_snapshot)) {
      throw new Error("Invalid authoritative ownership percentage snapshot.");
    }
    // A timing correction can append movements in another month under the
    // original allocation. Keep each movement date in the statement source.
    const key = `${row.allocation_set_id}:${row.event_date}`;
    const existing = sources.get(key) ?? {
      allocatedGrossSignedAmount: canonicalizeSignedOwnerOpeningAmount(
        row.allocated_gross_signed_amount,
      ),
      allocationBasis: row.allocation_basis,
      allocationSetId: row.allocation_set_id,
      eventDate: row.event_date,
      grossSignedAmount: canonicalizeSignedOwnerOpeningAmount(row.gross_signed_amount),
      movements: [],
      ownershipPercentSnapshot: row.ownership_percent_snapshot,
      ownershipRosterHash: row.ownership_roster_hash,
      reversalOfAllocationSetId: row.reversal_of_allocation_set_id,
      sourceFingerprint: row.source_fingerprint,
      sourceId: row.source_id,
      sourceLineId: row.source_line_id,
      sourceType: row.source_type,
    };
    if (row.movement_id !== null) {
      if (row.component === null || row.signed_amount === null) {
        throw new Error("Incomplete authoritative owner component movement.");
      }
      existing.movements.push({
        component: row.component,
        id: row.movement_id,
        reversalOfMovementId: row.reversal_of_movement_id,
        signedAmount: canonicalizeSignedOwnerOpeningAmount(row.signed_amount),
      });
    }
    sources.set(key, existing);
  }

  return [...sources.values()].sort((left, right) =>
    left.eventDate.localeCompare(right.eventDate) ||
    left.sourceLineId.localeCompare(right.sourceLineId),
  );
}

function endOfMonth(monthStart: string) {
  const date = new Date(`${monthStart}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

function mapPeriods(rows: OwnerBalanceLedgerRow[]): OwnerBalancePeriodRecord[] {
  const periods = new Map<string, OwnerBalancePeriodRecord>();

  for (const row of rows) {
    if (!PERIOD_STATUSES.has(row.period_status as OwnerBalancePeriodStatus)) {
      throw new Error("Invalid authoritative owner balance period status.");
    }
    const existing = periods.get(row.period_id) ?? {
      availableWithdrawal: row.available_withdrawal === null
        ? null
        : canonicalizeSignedOwnerOpeningAmount(row.available_withdrawal),
      blockedReasonCode: row.blocked_reason_code,
      blockedReasonDetail: row.blocked_reason_detail,
      components: [],
      id: row.period_id,
      inputHash: row.input_hash,
      inputWatermark: row.input_watermark,
      monthStart: row.month_start,
      status: row.period_status as OwnerBalancePeriodStatus,
    };

    if (row.component !== null) {
      if (
        row.opening_amount === null ||
        row.movement_amount === null ||
        row.closing_amount === null ||
        !OWNER_BALANCE_COMPONENTS.includes(row.component)
      ) {
        throw new Error("Incomplete authoritative owner balance component.");
      }
      if (existing.components.some((item) => item.component === row.component)) {
        throw new Error("Duplicate authoritative owner balance component.");
      }
      existing.components.push({
        closingAmount: canonicalizeSignedOwnerOpeningAmount(row.closing_amount),
        component: row.component,
        movementAmount: canonicalizeSignedOwnerOpeningAmount(row.movement_amount),
        openingAmount: canonicalizeSignedOwnerOpeningAmount(row.opening_amount),
      });
    }
    periods.set(row.period_id, existing);
  }

  const componentRank = new Map(
    OWNER_BALANCE_COMPONENTS.map((component, index) => [component, index]),
  );
  const result = [...periods.values()].sort((left, right) =>
    left.monthStart.localeCompare(right.monthStart),
  );
  for (const period of result) {
    period.components.sort(
      (left, right) =>
        (componentRank.get(left.component) ?? 0) -
        (componentRank.get(right.component) ?? 0),
    );
    if (period.status !== "blocked" && period.components.length !== 4) {
      throw new Error("Authoritative owner balance period is missing a component.");
    }
  }
  return result;
}
