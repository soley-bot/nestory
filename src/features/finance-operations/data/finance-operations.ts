import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { measureWorkspaceRead } from "@/lib/observability/workspace-performance.server";
import { expiredRentTermEndDate } from "../expired-rent-term";
import { createSupabaseServerClient } from "@/lib/db/server";
import { readAllRows, readAllRowsByIds } from "@/lib/db/read-all-rows";
import { loadRentInvoicePage } from "./rent-invoice-page";
import { RentPropertyUnavailableError, type RentInvoiceQuery } from "../rent-invoice-query";
import { loadScopedFinanceContext, type ScopedBillingTerm } from "@/features/finance-operations/data/scoped-finance-context";
import {
  getExpenseAccountOptions,
  getFinanceAccountsData,
  getLeaseChargeAccountOptions,
  getLeaseDepositAccountOptions,
  getPayFromAccountOptions,
} from "@/features/finance-accounts/data/finance-accounts";
import { getBusinessDateValue } from "@/lib/dates/business-date";
import { selectCurrentLeaseBillingRulesByLeaseId } from "@/features/leases/lease-billing-rule-state";
import {
  formatPropertyOptionLabel,
  formatUnitOptionLabel,
} from "@/lib/entity-option-labels";
import type { Database } from "@/types/database";
import type {
  ExpenseSubmissionSummary,
  CommercialDocumentLink,
  CurrentLeaseRentStatus,
  FinanceCategory,
  FinanceLease,
  FinanceOperationsData,
  FinanceOption,
  LeasePaymentResolutionData,
  LeaseBillingSummary,
  OwnerInvoiceSummary,
  PropertyAccountEntry,
  PropertyFinancePosition,
  RentGenerationException,
  RentUnitTarget,
  TenantInvoiceLine,
  TenantInvoicePublicationSnapshot,
  TenantInvoiceSettlement,
  TenantInvoiceSummary,
} from "@/features/finance-operations/finance-operations.types";
import { sortPropertyAccountEntriesNewestFirst } from "@/features/finance-operations/property-account";
import { hydrateAccountEntrySources } from "./account-entry-sources";
import { documentDownloadUrl } from "@/lib/uploads/document-download";
import { groupExpenseTransactionSummaries } from "../expense-transaction-read-model";
import { attachLegacyExpenseLinks, loadLegacyExpenseLinks } from "../legacy-expense-links";

export { groupExpenseTransactionSummaries } from "../expense-transaction-read-model";
export type {
  ExpenseTransactionSnapshot,
  ExpenseTransactionLineSnapshot,
} from "../expense-transaction-read-model";

type TenantInvoiceBalanceRow =
  Database["public"]["Views"]["tenant_invoice_balances"]["Row"];
type TenantInvoiceGenerationRow = Pick<
  Database["public"]["Tables"]["tenant_invoices"]["Row"],
  "billing_period_start" | "generation_source" | "id" | "is_prorated"
>;
type TenantInvoiceLineBalanceRow = Pick<
  Database["public"]["Views"]["tenant_invoice_line_balances"]["Row"],
  | "amount"
  | "balance_due"
  | "customer_label"
  | "id"
  | "income_item_id"
  | "invoice_id"
  | "line_type"
  | "sort_order"
>;
type OwnerInvoiceBalanceRow =
  Database["public"]["Views"]["owner_invoice_balances"]["Row"];
const positionColumns = "property_id, property_code, property_name, owner_person_id, running_balance, cash_held_by_ips, owner_owes_ips, available_withdrawal";
type PositionRow = Pick<Database["public"]["Views"]["property_finance_positions"]["Row"],
  "property_id" | "property_code" | "property_name" | "owner_person_id" | "running_balance" | "cash_held_by_ips" | "owner_owes_ips" | "available_withdrawal">;
type AccountEntryRow =
  Database["public"]["Views"]["property_account_entries"]["Row"];
type ExpenseSubmissionRow =
  Database["public"]["Tables"]["expense_submissions"]["Row"];
type LeaseBillingTermRow = ScopedBillingTerm;
type LeaseTermPreviewRow = Pick<
  Database["public"]["Tables"]["lease_terms"]["Row"],
  "end_date" | "lease_id" | "rent_amount" | "start_date"
>;
type MaintenanceTaskRow = Pick<
  Database["public"]["Tables"]["tasks"]["Row"],
  "completed_at" | "description" | "id" | "status" | "title"
>;
type InvoiceSettlementRow = {
  amount: number;
  date: string;
  id: string;
  invoiceId: string;
  reference: string | null;
  reversalOfId: string | null;
  reversalReason: string | null;
  route: TenantInvoiceSettlement["route"];
};
type CommercialDocumentArtifactRow = Pick<
  Database["public"]["Tables"]["tenant_commercial_document_artifacts"]["Row"],
  | "document_number"
  | "id"
  | "organization_id"
  | "publication_status"
  | "presentation_snapshot"
  | "published_at"
  | "source_id"
  | "source_kind"
>;
type CommercialDocumentLinks = {
  invoices: Map<string, CommercialDocumentLink>;
  invoicePublicationSnapshots: Map<
    string,
    TenantInvoicePublicationSnapshot | null
  >;
  receiptNumbers: Map<string, string>;
  receipts: Map<string, CommercialDocumentLink>;
};
type FinancePropertyRow = {
  archived_at: string | null;
  code: string;
  id: string;
  name: string;
};
type FinanceUnitRow = {
  archived_at: string | null;
  id: string;
  property_id: string;
  unit_number: string;
};
type RentGenerationExceptionRow =
  Database["public"]["Tables"]["rent_generation_exceptions"]["Row"];
type ExpenseEvidenceRow = {
  content_sha256: string;
  document_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  submission_id: string;
};
type DataPageResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
  count?: number | null;
};

type FinanceServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type FinanceReadTask = () => PromiseLike<unknown>;
type FinanceReadResults<Tasks extends readonly FinanceReadTask[]> = {
  -readonly [Index in keyof Tasks]: Awaited<ReturnType<Tasks[Index]>>;
};

const FINANCE_INITIAL_READ_CONCURRENCY = 4;

type LeasePaymentResolutionInput = {
  invoiceId: string;
  leaseId: string;
  organizationId: string;
  operationalTimezone?: string;
};

export async function fetchAllActionableRows<T>(
  fetchPage: (from: number, to: number) => Promise<DataPageResult<T>>,
  pageSize = 500,
): Promise<DataPageResult<T>> {
  return readAllRows(fetchPage, pageSize);
}

export async function fetchRowsByIdBatches<T>(
  ids: readonly string[],
  fetchPage: (
    batchIds: readonly string[],
    from: number,
    to: number,
  ) => Promise<DataPageResult<T>>,
  batchSize = 100,
  pageSize = 500,
): Promise<DataPageResult<T>> {
  return readAllRowsByIds(ids, fetchPage, batchSize, pageSize);
}

async function runFinanceReadTasks<
  const Tasks extends readonly FinanceReadTask[],
>(tasks: Tasks): Promise<FinanceReadResults<Tasks>> {
  const results: unknown[] = new Array(tasks.length);
  let nextIndex = 0;
  const workerCount = Math.min(
    FINANCE_INITIAL_READ_CONCURRENCY,
    tasks.length,
  );

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < tasks.length) {
        const taskIndex = nextIndex;
        nextIndex += 1;
        results[taskIndex] = await tasks[taskIndex]();
      }
    }),
  );

  return results as FinanceReadResults<Tasks>;
}

export function mergeRowsById<T extends { id: string | null }>(
  actionableRows: T[],
  historyRows: T[],
): T[] {
  const rowsById = new Map<string, T>();

  for (const row of [...historyRows, ...actionableRows]) {
    if (row.id) rowsById.set(row.id, row);
  }

  return [...rowsById.values()];
}

export function toExpenseSubmissionSummary(
  submission: ExpenseSubmissionRow,
  propertyById: ReadonlyMap<string, FinancePropertyRow>,
  unitById: ReadonlyMap<string, FinanceUnitRow>,
  sourceById: ReadonlyMap<string, string>,
  evidenceBySubmissionId: ReadonlyMap<
    string,
    NonNullable<ExpenseSubmissionSummary["evidence"]>
  >,
  maintenanceTaskById: ReadonlyMap<string, MaintenanceTaskRow> = new Map(),
  submitterLabelByUserId: ReadonlyMap<string, string> = new Map(),
  financeCategories: readonly FinanceCategory[] = [],
): ExpenseSubmissionSummary {
  const property = propertyById.get(submission.property_id);
  const unit = submission.unit_id
    ? unitById.get(submission.unit_id)
    : undefined;
  const maintenanceTask =
    submission.source_type === "maintenance_task" && submission.source_id
      ? maintenanceTaskById.get(submission.source_id)
      : undefined;
  const categoryNamespace =
    submission.responsibility === "tenant"
      ? "tenant_billing"
      : "owner_expense";
  const financeCategory = financeCategories.find(
    (category) =>
      category.namespace === categoryNamespace &&
      category.code === submission.customer_category,
  );

  return {
    tenantInvoiceId: submission.tenant_invoice_id,
    adjustsSubmissionId: submission.adjusts_submission_id,
    category: submission.customer_category,
    categoryLabel: financeCategory?.displayLabel ?? null,
    customerTotal: Number(submission.customer_total_amount),
    date: submission.expense_date,
    evidence: evidenceBySubmissionId.get(submission.id),
    fundingSourceLabel:
      (submission.reconciliation_source_id
        ? sourceById.get(submission.reconciliation_source_id)
        : null) ??
      (submission.source_type === "maintenance_task" &&
      submission.status === "submitted"
        ? "Choose at approval"
        : "Pay-from account unavailable"),
    id: submission.id,
    internalCost: Number(submission.internal_cost_amount),
    internalMarkup: Number(submission.internal_markup_amount),
    maintenanceTask: maintenanceTask
      ? {
          completedAt: maintenanceTask.completed_at,
          description: maintenanceTask.description,
          href: `/maintenance?archiveState=all&taskId=${maintenanceTask.id}`,
          status: maintenanceTask.status,
          title: maintenanceTask.title,
        }
      : undefined,
    propertyId: submission.property_id,
    propertyLabel: property ? propertyLabel(property) : "Property unavailable",
    previouslyApproved:
      submission.previously_approved_amount === null
        ? null
        : Number(submission.previously_approved_amount),
    recordedTotal:
      submission.recorded_total_amount === null
        ? null
        : Number(submission.recorded_total_amount),
    reference: submission.reference,
    responsibility: submission.responsibility as "owner" | "tenant",
    reviewedAt: submission.reviewed_at,
    reviewReason: submission.review_reason,
    reversalReason: submission.reversal_reason,
    sourceId: submission.source_id,
    sourceType: submission.source_type as "general" | "maintenance_task",
    status: submission.status as
      | "approved"
      | "rejected"
      | "reversed"
      | "submitted",
    submittedAt: submission.submitted_at,
    submittedByLabel:
      submitterLabelByUserId.get(submission.submitted_by) ?? "Workspace member",
    submittedByUserId: submission.submitted_by,
    unitId: submission.unit_id,
    unitLabel:
      unit && property
        ? unitLabel(unit, property)
        : submission.unit_id
          ? "Unit unavailable"
          : "All units",
    vendorLabel: submission.vendor_label,
  };
}

type FinanceOperationsReadOptions = {
  listView?: "work" | "expenses";
  includeAccountSources?: boolean;
  completeTransactionHistory?: boolean;
  expenseMonth?: string;
  includeExpenses?: boolean;
  accountActivityOnly?: boolean;
  rentInvoiceQuery?: RentInvoiceQuery;
};

async function emptyRows<T = never>(): Promise<DataPageResult<T>> {
  return { data: [], error: null };
}

export async function getFinanceOperationsData(
  organizationId: string,
  propertyId?: string | null,
  options: FinanceOperationsReadOptions = {},
): Promise<FinanceOperationsData> {
  if (options.expenseMonth && !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(options.expenseMonth)) throw new Error("Choose a valid expense month.");
  if (options.completeTransactionHistory && !propertyId) throw new Error("Choose a property before loading complete transaction history.");
  if (options.accountActivityOnly && (!propertyId || options.completeTransactionHistory)) throw new Error("Recent account activity requires a property and bounded history.");
  if (options.rentInvoiceQuery && (options.accountActivityOnly || options.completeTransactionHistory)) throw new Error("Rent invoice pages require bounded rent history.");
  if (options.rentInvoiceQuery && propertyId) propertyId = propertyId.toLowerCase();
  return measureWorkspaceRead("finance", () => withFinancialReadContext(organizationId, async (financialContext) => ({
    ...await loadFinanceOperationsData(organizationId, propertyId, options),
    financialGeneration: financialContext.generation,
  }), options.expenseMonth ? `${options.expenseMonth}-01` : undefined));
}

async function loadFinanceOperationsData(
  organizationId: string, propertyId: string | null | undefined, options: FinanceOperationsReadOptions,
): Promise<FinanceOperationsData> {
  const supabase = await createSupabaseServerClient();
  const workList = options.listView === "work";
  const expenseList = options.listView === "expenses";
  const includeExpenses = !workList && options.includeExpenses !== false;
  const pagedRentOnly = Boolean(options.rentInvoiceQuery && !includeExpenses);
  let rentInvoiceResult: Awaited<ReturnType<typeof loadRentInvoicePage>> | undefined;
  // Resolve the selected property through the checked finance reader before any
  // dependent reads. Reuse its result below; never retry an unavailable scope as
  // an unfiltered portfolio query.
  const rentReadContext = options.rentInvoiceQuery && propertyId
    ? await loadScopedFinanceContext(supabase, organizationId, propertyId)
    : undefined;
  if (rentReadContext && !rentReadContext.properties.some(property => property.id === propertyId)) {
    throw new RentPropertyUnavailableError();
  }
  const rentBusinessDateResult = await supabase.rpc(
    "get_lease_rent_business_date",
    { p_organization_id: organizationId },
  );
  if (rentBusinessDateResult.error) {
    throw new Error(
      `Could not load the rent business date: ${rentBusinessDateResult.error.message}`,
    );
  }
  const [
    organizationResult,
    readContext,
    peopleResult,
    personRolesResult,
    tenantInvoicesResult,
    rentGenerationExceptionsResult,
    ownerInvoicesResult,
    expenseSubmissionsResult,
    positionsResult,
    entriesResult,
    sourcesResult,
    financeCategoriesResult,
  ] = await runFinanceReadTasks([
    () => supabase
      .from("organizations")
      .select("operational_timezone")
      .eq("id", organizationId)
      .single(),
    async () => rentReadContext ?? loadScopedFinanceContext(supabase, organizationId, propertyId),
    () => fetchAllActionableRows(async (from, to) => supabase
      .from("people")
      .select("id, display_name, party_type, archived_at")
      .eq("organization_id", organizationId)
      .order("display_name").order("id").range(from, to)),
    () => fetchAllActionableRows(async (from, to) => supabase.from("person_roles").select("person_id, role")
      .eq("organization_id", organizationId).eq("status", "active").is("archived_at", null)
      .order("person_id").order("role").range(from, to)),
    async () => {
      if (options.accountActivityOnly) return { data: [] as TenantInvoiceBalanceRow[], error: null };
      if (!options.rentInvoiceQuery) return getTenantInvoiceBalanceRows(
        supabase, organizationId, propertyId,
        options.completeTransactionHistory ? "complete" : expenseList ? "open" : "recent",
      );
      rentInvoiceResult = await loadRentInvoicePage(supabase, organizationId, propertyId, options.rentInvoiceQuery);
      return { data: mergeRowsById(rentInvoiceResult.invoices, rentInvoiceResult.selectedInvoice ? [rentInvoiceResult.selectedInvoice] : []), error: null };
    },
    () => expenseList ? emptyRows<RentGenerationExceptionRow>() : getUnresolvedRentGenerationExceptions(supabase, organizationId, propertyId),
    () => options.rentInvoiceQuery || expenseList ? emptyRows<OwnerInvoiceBalanceRow>() : getOwnerInvoiceBalanceRows(supabase, organizationId, propertyId),
    () => !includeExpenses || options.accountActivityOnly ? emptyRows<ExpenseSubmissionRow>() : getExpenseSubmissionRows(supabase, organizationId, propertyId, options.expenseMonth),
    () => workList || pagedRentOnly ? emptyRows<PositionRow>() : fetchAllActionableRows(async (from, to) => {
      let query = supabase.from("property_finance_positions").select(positionColumns, { count: "exact" }).eq("organization_id", organizationId);
      // Multi-property expense lines retain their authorized held-cash hints.
      if (propertyId && (!includeExpenses || options.accountActivityOnly || options.rentInvoiceQuery)) query = query.eq("property_id", propertyId);
      return query.order("property_code").order("property_id").range(from, to);
    }),
    () => {
      if (options.rentInvoiceQuery || options.listView) return emptyRows<AccountEntryRow>();
      if (options.completeTransactionHistory) return fetchAllActionableRows(async (from, to) =>
        buildAccountEntryQuery(supabase, organizationId, propertyId, { from, to }));
      return buildAccountEntryQuery(supabase, organizationId, propertyId);
    },
    () => workList || pagedRentOnly ? emptyRows() : fetchAllActionableRows(async (from, to) => supabase
      .from("financial_reconciliation_sources")
      .select("id, property_id, code, display_name, archived_at")
      .eq("organization_id", organizationId)
      .order("code").order("id").range(from, to)),
    () => workList || pagedRentOnly ? emptyRows() : fetchAllActionableRows(async (from, to) => supabase
      .from("finance_categories")
      .select(
        "id, namespace, code, display_label, reporting_group, sort_order, is_default, is_active, archived_at",
      )
      .eq("organization_id", organizationId)
      .order("namespace")
      .order("sort_order")
      .order("display_label").order("id").range(from, to)),
  ] as const);

  const results = [
    organizationResult,
    peopleResult,
    personRolesResult,
    tenantInvoicesResult,
    rentGenerationExceptionsResult,
    ownerInvoicesResult,
    expenseSubmissionsResult,
    positionsResult,
    entriesResult,
    sourcesResult,
    financeCategoriesResult,
  ];
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    throw new Error(
      `Could not load finance operations: ${failed.error.message}`,
    );
  }

  const accountEntries = sortPropertyAccountEntriesNewestFirst(
      (entriesResult.data ?? []).flatMap((row) =>
        toAccountEntry(row as AccountEntryRow),
      ),
    );
  const sourcedEntries = (options.includeAccountSources || options.accountActivityOnly)
    ? await hydrateAccountEntrySources(supabase, organizationId, accountEntries, { requireComplete: options.completeTransactionHistory || options.accountActivityOnly })
    : accountEntries;
  if (options.accountActivityOnly) {
    const expenseIds = sourcedEntries.flatMap(entry => entry.source?.kind === "expense" ? [entry.source.id] : []);
    const invoiceIds = sourcedEntries.flatMap(entry => entry.source?.kind === "rent" ? [entry.source.id] : []);
    const [expenses, invoices] = await Promise.all([
      options.includeExpenses === false ? Promise.resolve<DataPageResult<ExpenseSubmissionRow>>({ data: [], error: null }) : fetchRowsByIdBatches<ExpenseSubmissionRow>(expenseIds, async (ids, from, to) => supabase
        .from("expense_submissions").select("*").eq("organization_id", organizationId)
        .eq("property_id", propertyId!).in("id", [...ids]).order("id").range(from, to)),
      fetchRowsByIdBatches<TenantInvoiceBalanceRow>(invoiceIds, async (ids, from, to) => supabase
        .from("tenant_invoice_balances").select("*").eq("organization_id", organizationId)
        .eq("property_id", propertyId!).in("id", [...ids]).order("id").range(from, to)),
    ]);
    if (expenses.error || invoices.error) throw new Error("Could not load account transaction details.");
    expenseSubmissionsResult.data = expenses.data ?? [];
    tenantInvoicesResult.data = invoices.data ?? [];
  }

  const expenseTransactions = !includeExpenses ? { submissions: [], childLinks: [], transactions: [], lines: [] } : await loadExpenseTransactions(
    supabase, organizationId, expenseSubmissionsResult.data ?? [], Boolean(propertyId || options.expenseMonth),
  );
  expenseSubmissionsResult.data = expenseTransactions.submissions;
  const legacyExpenseLinks = await loadLegacyExpenseLinks(supabase, organizationId, expenseTransactions.submissions.map(item => item.id), expenseTransactions.transactions.map(item => item.id));

  const leasesResult = { data: readContext.leases.filter((lease) =>
    lease.archived_at === null && ["active", "notice_given", "ended", "terminated"].includes(lease.status),
  ).sort((left, right) => right.lease_start_date.localeCompare(left.lease_start_date)) };
  const activePropertyIds = new Set(readContext.properties.filter(property => property.archived_at === null).map(property => property.id));
  const rentTargetRows = options.rentInvoiceQuery ? (() => {
    const currentLeaseById = new Map(readContext.leases.map(lease => [lease.id, lease]));
    return (readContext.recovery_leases ?? readContext.leases).flatMap(lease => {
      const current = currentLeaseById.get(lease.id);
      const status = "status" in lease ? lease.status ?? current?.status : current?.status;
      const unitId = "unit_id" in lease ? lease.unit_id === undefined ? current?.unit_id : lease.unit_id : current?.unit_id;
      const personId = "primary_tenant_person_id" in lease ? lease.primary_tenant_person_id ?? current?.primary_tenant_person_id : current?.primary_tenant_person_id;
      return lease.archived_at === null && (status === "active" || status === "notice_given") &&
        unitId !== undefined && personId && activePropertyIds.has(lease.property_id)
        ? [{ id: lease.id, propertyId: lease.property_id, unitId, personId }] : [];
    });
  })() : [];
  const currentRentStatuses = options.rentInvoiceQuery
    ? await loadCurrentRentStatuses(supabase, organizationId, rentTargetRows
      .filter(lease => !options.rentInvoiceQuery?.unitId || lease.unitId === options.rentInvoiceQuery.unitId)
      .map(lease => lease.id))
    : undefined;
  const leaseTermsResult = { data: readContext.terms };
  const billingResult = { data: readContext.billing_terms };

  const financeAccounts = workList ? [] : (await getFinanceAccountsData(organizationId)).groups.flatMap(
    (group) => group.accounts,
  );

  // Work links to payment details on a separate route. Expenses only uses
  // invoices as recharge choices. Neither screen displays invoice history.
  const tenantInvoiceIds = options.listView ? [] : (tenantInvoicesResult.data ?? []).flatMap(
    (invoice) => (invoice.id ? [invoice.id] : []),
  );
  // These reads depend only on the selected invoices. Settlements use two
  // requests, so this phase stays within four concurrent database reads.
  // Account loading above has its own fan-out and completes before this phase.
  const [tenantLinesResult, tenantInvoiceGenerationResult, tenantInvoiceSettlementResult] =
    await Promise.all([
      getTenantInvoiceLineRows(supabase, organizationId, tenantInvoiceIds),
      getTenantInvoiceGenerationRows(supabase, organizationId, tenantInvoiceIds),
      getTenantInvoiceSettlementRows(supabase, organizationId, tenantInvoiceIds),
    ]);
  if (tenantLinesResult.error) {
    throw new Error(
      `Could not load tenant invoice lines: ${tenantLinesResult.error.message}`,
    );
  }

  if (tenantInvoiceGenerationResult.error) {
    throw new Error(
      `Could not load tenant invoice generation metadata: ${tenantInvoiceGenerationResult.error.message}`,
    );
  }

  if (tenantInvoiceSettlementResult.error) {
    throw new Error(
      `Could not load tenant invoice settlements: ${tenantInvoiceSettlementResult.error.message}`,
    );
  }

  const ipsPaymentIds = (tenantInvoiceSettlementResult.data ?? []).flatMap(
    (settlement) =>
      settlement.route === "through_ips" && !settlement.reversalOfId
        ? [settlement.id]
        : [],
  );
  const commercialDocuments = await loadCommercialDocumentLinks(
    supabase,
    organizationId,
    tenantInvoiceIds,
    ipsPaymentIds,
  );

  const properties = readContext.properties;
  const units = readContext.units;
  // Keep separately authorized selector choices (for example, an unlinked
  // vendor). Scoped labels supply context when the People domain is denied.
  const people = [...new Map(
    [...readContext.people, ...(peopleResult.data ?? [])].map((person) => [person.id, person]),
  ).values()].sort((left, right) => left.display_name.localeCompare(right.display_name));
  const owners = readContext.owner_assignments.filter((assignment) =>
    assignment.is_primary && assignment.ended_on === null && assignment.archived_at === null,
  );
  // Base Lease metadata distinguishes active and archived termless leases.
  // The optional fallback supports an older schema during a rolling release.
  const recoveryLeaseById = new Map(
    (readContext.recovery_leases ?? readContext.leases).map((lease) => [lease.id, lease]),
  );
  const propertyById = new Map(
    properties.map((property) => [property.id, property]),
  );
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const personById = new Map(
    people.map((person) => [person.id, person.display_name]),
  );
  const ownerByPropertyId = new Map(
    owners.map((owner) => [owner.property_id, owner.person_id]),
  );
  const leaseTermsByLeaseId = new Map<string, LeaseTermPreviewRow[]>();
  for (const term of leaseTermsResult.data ?? []) {
    const terms = leaseTermsByLeaseId.get(term.lease_id) ?? [];
    terms.push(term);
    leaseTermsByLeaseId.set(term.lease_id, terms);
  }
  const operationalTimezone =
    organizationResult.data?.operational_timezone || "UTC";
  const billingClock = new Date();
  const billingByLeaseId = new Map<string, LeaseBillingSummary>();
  for (const [leaseId, billing] of selectCurrentFinanceLeaseBillingRulesByLeaseId(
    billingResult.data ?? [],
    billingClock,
  )) {
    billingByLeaseId.set(leaseId, toBilling(billing));
  }
  const billingRuleIdByLeaseId =
    selectCurrentFinanceLeaseBillingRuleIdsByLeaseId(
      billingResult.data ?? [],
      billingClock,
    );
  const generationByInvoiceId = new Map(
    (tenantInvoiceGenerationResult.data ?? []).map((invoice) => [
      invoice.id,
      invoice,
    ]),
  );
  const settlementsByInvoiceId = buildSettlementsByInvoiceId(
    tenantInvoiceSettlementResult.data ?? [],
    commercialDocuments,
  );
  const linesByInvoiceId = new Map<string, TenantInvoiceLine[]>();

  for (const line of tenantLinesResult.data ?? []) {
    if (
      !line.invoice_id ||
      !line.id ||
      !line.customer_label ||
      !line.line_type
    ) {
      continue;
    }
    const invoiceLines = linesByInvoiceId.get(line.invoice_id) ?? [];
    invoiceLines.push({
      amount: Number(line.amount),
      balanceDue: Number(line.balance_due ?? 0),
      id: line.id,
      label: line.customer_label,
      lineType: line.line_type,
    });
    linesByInvoiceId.set(line.invoice_id, invoiceLines);
  }

  const sourceById = new Map(
    (sourcesResult.data ?? []).map((source) => [
      source.id,
      `${source.code} · ${source.display_name}`,
    ]),
  );
  const evidenceResult = await getExpenseEvidenceRows(
    supabase,
    organizationId,
    (expenseSubmissionsResult.data ?? []).map((submission) => submission.id),
  );
  if (evidenceResult.error) {
    throw new Error(
      `Could not load finance expense evidence: ${evidenceResult.error.message}`,
    );
  }
  const maintenanceTaskIds = (expenseSubmissionsResult.data ?? []).flatMap(
    (submission) =>
      submission.source_type === "maintenance_task" && submission.source_id
        ? [submission.source_id]
        : [],
  );
  const maintenanceTaskResult =
    maintenanceTaskIds.length > 0
      ? await fetchRowsByIdBatches<MaintenanceTaskRow>(maintenanceTaskIds, async (ids, from, to) => supabase
          .from("tasks")
          .select("id, title, description, status, completed_at")
          .eq("organization_id", organizationId)
          .in("id", [...ids]).order("id").range(from, to))
      : { data: [] as MaintenanceTaskRow[], error: null };
  if (maintenanceTaskResult.error) {
    throw new Error(
      `Could not load maintenance review context: ${maintenanceTaskResult.error.message}`,
    );
  }
  const maintenanceTaskById = new Map(
    (maintenanceTaskResult.data ?? []).map((task) => [task.id, task]),
  );
  const submitterIds = [
    ...new Set(
      (expenseSubmissionsResult.data ?? []).map(
        (submission) => submission.submitted_by,
      ),
    ),
  ];
  const submitterLabelsResult =
    submitterIds.length > 0
      ? await supabase.rpc("get_finance_submission_actor_labels", {
          p_organization_id: organizationId,
          p_user_ids: submitterIds,
        })
      : { data: [], error: null };
  if (submitterLabelsResult.error) {
    throw new Error(
      `Could not load finance submission actor labels: ${submitterLabelsResult.error.message}`,
    );
  }
  const submitterLabelByUserId = new Map(
    (submitterLabelsResult.data ?? []).map((actor) => [
      actor.user_id,
      actor.label,
    ]),
  );

  const evidenceRows = evidenceResult.data ?? [];
  const evidenceBySubmissionId = new Map(
    evidenceRows.map((row) => [
      row.submission_id,
      {
        documentId: row.document_id,
        fileName: row.file_name,
        href: documentDownloadUrl(row.document_id),
        mimeType: row.mime_type,
        sha256: row.content_sha256,
        sizeBytes: Number(row.size_bytes),
      },
    ]),
  );
  const financeCategories = (financeCategoriesResult.data ?? []).map(
    (category) =>
      ({
        archivedAt: category.archived_at,
        code: category.code,
        displayLabel: category.display_label,
        id: category.id,
        isActive: category.is_active ?? category.archived_at === null,
        isDefault: category.is_default,
        namespace: category.namespace as FinanceCategory["namespace"],
        reportingGroup: category.reporting_group,
        sortOrder: category.sort_order,
      }) satisfies FinanceCategory,
  );
  return {
    currentRentStatuses,
    rentUnitTargets: options.rentInvoiceQuery ? rentTargetRows.map(target => ({
      id: target.id,
      propertyId: target.propertyId,
      unitId: target.unitId,
      tenantLabel: personById.get(target.personId) ?? "Tenant unavailable",
    } satisfies RentUnitTarget)) : undefined,
    tenantInvoicePage: rentInvoiceResult?.page,
    selectedTenantInvoice: rentInvoiceResult?.selectedInvoice ? toTenantInvoice(
      rentInvoiceResult.selectedInvoice, propertyById, unitById, linesByInvoiceId,
      generationByInvoiceId, settlementsByInvoiceId, commercialDocuments.invoices,
      commercialDocuments.invoicePublicationSnapshots,
    )[0] : undefined,
    accountActivityIsRecent: Boolean(options.accountActivityOnly),
    accountSourcesComplete: Boolean(options.completeTransactionHistory && options.includeAccountSources),
    historicalLeases: readContext.leases.map(lease => {
      const property = propertyById.get(lease.property_id);
      const unit = lease.unit_id ? unitById.get(lease.unit_id) : undefined;
      return {id:lease.id,propertyId:lease.property_id,unitId:lease.unit_id,unitLabel:unit && property ? unitLabel(unit,property) : "No unit",tenantLabel:lease.tenant_name};
    }),
    accountEntries: sourcedEntries.map(entry => {
      const unit = entry.unitId ? unitById.get(entry.unitId) : undefined;
      const property = propertyById.get(entry.propertyId);
      return { ...entry, unitLabel: unit && property ? unitLabel(unit, property) : undefined };
    }),
    expenseAccounts: getExpenseAccountOptions(financeAccounts),
    expenseSubmissions: attachLegacyExpenseLinks(groupExpenseTransactionSummaries((expenseSubmissionsResult.data ?? []).map(
      (submission) =>
        toExpenseSubmissionSummary(
          submission,
          propertyById,
          unitById,
          sourceById,
          evidenceBySubmissionId,
          maintenanceTaskById,
          submitterLabelByUserId,
          financeCategories,
        ),
    ), expenseTransactions.transactions, expenseTransactions.lines, expenseTransactions.childLinks,
    new Map(financeAccounts.map((account) => [account.id, account.displayName]))), legacyExpenseLinks),
    financeCategories,
    leaseChargeAccounts: getLeaseChargeAccountOptions(financeAccounts),
    leaseDepositAccounts: getLeaseDepositAccountOptions(financeAccounts),
    leases: (leasesResult.data ?? []).flatMap((lease) => {
      const property = propertyById.get(lease.property_id);
      if (!property) return [];
      const unit = lease.unit_id ? unitById.get(lease.unit_id) : null;
      const ownerPersonId = ownerByPropertyId.get(lease.property_id) ?? null;
      return [
        {
          billing: billingByLeaseId.get(lease.id) ?? null,
          billingPreview: toFinanceLeaseBillingPreview(
            leaseTermsByLeaseId.get(lease.id) ?? [],
          ),
          endDate: lease.lease_end_date,
          expectedCurrentBillingRuleId:
            billingRuleIdByLeaseId.get(lease.id) ?? null,
          id: lease.id,
          monthlyRent: Number(lease.monthly_rent_amount),
          ownerLabel: ownerPersonId
            ? (personById.get(ownerPersonId) ?? "Unknown owner")
            : "Owner needed",
          ownerPersonId,
          propertyId: lease.property_id,
          propertyLabel: propertyLabel(property),
          startDate: lease.lease_start_date,
          status: lease.status,
          tenantLabel: lease.tenant_name,
          tenantPersonId: lease.primary_tenant_person_id,
          unitId: lease.unit_id,
          unitLabel: unit ? unitLabel(unit, property) : "No unit",
        } satisfies FinanceLease,
      ];
    }),
    ownerInvoices: (ownerInvoicesResult.data ?? []).flatMap((row) =>
      toOwnerInvoice(row as OwnerInvoiceBalanceRow, propertyById, personById),
    ),
    payFromAccounts: getPayFromAccountOptions(financeAccounts),
    operationalTimezone,
    rentBusinessDate: rentBusinessDateResult.data,
    peopleOptions: people
      .filter((person) => person.archived_at === null)
      .map((person) => ({
        id: person.id,
        label: person.display_name,
        partyType: person.party_type,
        ...((personRolesResult.data ?? []).some((role) => role.person_id === person.id) ? {
          roles: (personRolesResult.data ?? []).filter((role) => role.person_id === person.id).map((role) => role.role),
        } : {}),
      })),
    positions: (positionsResult.data ?? []).flatMap((row) =>
      toPosition(row as PositionRow, personById).map(position => ({
        ...position,
        ownerSearchLabels: readContext.owner_assignments
          .filter(owner => owner.property_id === position.propertyId && !owner.archived_at && !owner.ended_on)
          .flatMap(owner => personById.get(owner.person_id) ?? []),
      })),
    ),
    propertyOptions: properties
      .filter((property) => property.archived_at === null)
      .map((property) => ({
        id: property.id,
        label: propertyLabel(property),
      })),
    reconciliationSources: (sourcesResult.data ?? [])
      .filter((source) => source.archived_at === null)
      .map((source) => ({
        id: source.id,
        label: `${source.code} · ${source.display_name}`,
        propertyId: source.property_id,
      })),
    rentGenerationExceptions: (rentGenerationExceptionsResult.data ?? []).filter(
      (exception) => {
        const lease = recoveryLeaseById.get(exception.lease_id);
        return activePropertyIds.has(exception.property_id)
          && (lease ? lease.archived_at === null && lease.property_id === exception.property_id
            : readContext.recovery_leases === undefined);
      },
    ).map(
      (exception) => ({
        expiredTermEndDate: expiredRentTermEndDate(
          exception.error_code, exception.billing_period_start,
          leaseTermsByLeaseId.get(exception.lease_id) ?? [],
        ),
        attemptCount: exception.attempt_count,
        billingPeriodStart: exception.billing_period_start,
        code: exception.error_code,
        id: exception.id,
        lastAttemptAt: exception.last_attempt_at,
        leaseId: exception.lease_id,
        message: exception.safe_message,
        propertyId: exception.property_id,
      } satisfies RentGenerationException),
    ),
    tenantInvoices: (rentInvoiceResult?.invoices ?? tenantInvoicesResult.data ?? []).flatMap((row) =>
      toTenantInvoice(
        row as TenantInvoiceBalanceRow,
        propertyById,
        unitById,
        linesByInvoiceId,
        generationByInvoiceId,
        settlementsByInvoiceId,
        commercialDocuments.invoices,
        commercialDocuments.invoicePublicationSnapshots,
      ),
    ),
    unitOptions: units.flatMap((unit) => {
      const property = propertyById.get(unit.property_id);
      if (
        unit.archived_at !== null ||
        !property ||
        !activePropertyIds.has(unit.property_id)
      ) {
        return [];
      }
      return [
        {
          id: unit.id,
          label: unitLabel(unit, property),
          propertyId: unit.property_id,
        } satisfies FinanceOption,
      ];
    }),
  };
}

function toFinanceLeaseBillingPreview(
  terms: readonly LeaseTermPreviewRow[],
): FinanceLease["billingPreview"] {
  if (terms.length === 0) return undefined;

  const firstTerm = terms.reduce((first, term) =>
    term.start_date < first.start_date ? term : first,
  );
  const finalTerm = terms.reduce((final, term) =>
    term.end_date > final.end_date ? term : final,
  );
  const finalMonthStart = `${finalTerm.end_date.slice(0, 7)}-01`;
  const finalMonthTerms = terms
    .filter(
      (term) =>
        term.start_date <= finalTerm.end_date &&
        term.end_date >= finalMonthStart,
    )
    .sort((left, right) => {
      const leftStartsByMonth = left.start_date <= finalMonthStart;
      const rightStartsByMonth = right.start_date <= finalMonthStart;
      if (leftStartsByMonth !== rightStartsByMonth) {
        return leftStartsByMonth ? -1 : 1;
      }
      return left.start_date.localeCompare(right.start_date);
    });

  return {
    endDate: finalTerm.end_date,
    finalMonthRent: Number(
      (finalMonthTerms[0] ?? finalTerm).rent_amount,
    ),
    firstMonthRent: Number(firstTerm.rent_amount),
    startDate: firstTerm.start_date,
  };
}

export async function getLeasePaymentResolutionData(
  input: LeasePaymentResolutionInput,
): Promise<LeasePaymentResolutionData | null> {
  return withFinancialReadContext(input.organizationId, async (financialContext) => {
    const accountData = await getFinanceAccountsData(input.organizationId);
    const resolution = await loadLeasePaymentResolutionData(
      await createSupabaseServerClient(), input,
      getPayFromAccountOptions(accountData.groups.flatMap((group) => group.accounts)),
    );
    if (resolution && financialContext.financial_start_date && resolution.invoice.billingPeriodStart < financialContext.financial_start_date) {
      throw new Error(`Financial reporting starts on ${financialContext.financial_start_date}. Choose an invoice in the current accounting period.`);
    }
    return resolution ? { ...resolution, financialGeneration: financialContext.generation } : null;
  });
}

export async function loadLeasePaymentResolutionData(
  supabase: FinanceServerClient,
  { invoiceId, leaseId, organizationId, operationalTimezone }: LeasePaymentResolutionInput,
  payFromAccounts: LeasePaymentResolutionData["payFromAccounts"] = [],
): Promise<LeasePaymentResolutionData | null> {
  const selectedResult = await supabase
    .from("tenant_invoice_balances")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("lease_id", leaseId)
    .eq("id", invoiceId)
    .maybeSingle();

  if (selectedResult.error) {
    throw new Error(
      `Could not load Lease payment resolution: ${selectedResult.error.message}`,
    );
  }
  if (!selectedResult.data) return null;

  const row = selectedResult.data as TenantInvoiceBalanceRow;
  if (
    row.id !== invoiceId ||
    !row.property_id ||
    row.organization_id !== organizationId ||
    row.lease_id !== leaseId
  ) {
    return null;
  }

  const [
    readContext,
    linesResult,
    generationResult,
    settlementsResult,
    nextInvoiceResult,
  ] = await Promise.all([
    loadScopedFinanceContext(supabase, organizationId, row.property_id),
    getTenantInvoiceLineRows(supabase, organizationId, [invoiceId]),
    getTenantInvoiceGenerationRows(supabase, organizationId, [invoiceId]),
    getTenantInvoiceSettlementRows(supabase, organizationId, [invoiceId]),
    supabase
      .from("tenant_invoice_balances")
      .select("id, due_date")
      .eq("organization_id", organizationId)
      .eq("lease_id", leaseId)
      .neq("id", invoiceId)
      .in("payment_status", ["unpaid", "partly_paid"])
      .gte("due_date", getBusinessDateValue(new Date(), operationalTimezone))
      .order("due_date", { ascending: true })
      .limit(1),
  ]);

  const supportingError = [
    linesResult,
    generationResult,
    settlementsResult,
    nextInvoiceResult,
  ].find((result) => result.error)?.error;
  if (supportingError) {
    throw new Error(
      `Could not load Lease payment resolution: ${supportingError.message}`,
    );
  }

  const ipsPaymentIds = (settlementsResult.data ?? []).flatMap((settlement) =>
    settlement.route === "through_ips" && !settlement.reversalOfId
      ? [settlement.id]
      : [],
  );
  let commercialDocuments: CommercialDocumentLinks;
  try {
    commercialDocuments = await loadCommercialDocumentLinks(
      supabase,
      organizationId,
      [invoiceId],
      ipsPaymentIds,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    throw new Error(`Could not load Lease payment resolution: ${message}`);
  }

  const properties = new Map(
    readContext.properties.filter((property) => property.id === row.property_id).map((property) => [property.id, property]),
  );
  const units = new Map(
    readContext.units.filter((unit) => unit.id === row.unit_id && unit.property_id === row.property_id).map((unit) => [unit.id, unit]),
  );
  const linesByInvoiceId = new Map<string, TenantInvoiceLine[]>();
  for (const line of linesResult.data ?? []) {
    if (
      !line.invoice_id ||
      !line.id ||
      !line.customer_label ||
      !line.line_type
    ) {
      continue;
    }
    const invoiceLines = linesByInvoiceId.get(line.invoice_id) ?? [];
    invoiceLines.push({
      amount: Number(line.amount),
      balanceDue: Number(line.balance_due ?? 0),
      id: line.id,
      label: line.customer_label,
      lineType: line.line_type,
    });
    linesByInvoiceId.set(line.invoice_id, invoiceLines);
  }
  const generationByInvoiceId = new Map(
    (generationResult.data ?? []).map((generation) => [
      generation.id,
      generation,
    ]),
  );
  const settlementsByInvoiceId = buildSettlementsByInvoiceId(
    settlementsResult.data ?? [],
    commercialDocuments,
  );
  const invoice = toTenantInvoice(
    row,
    properties,
    units,
    linesByInvoiceId,
    generationByInvoiceId,
    settlementsByInvoiceId,
    commercialDocuments.invoices,
    commercialDocuments.invoicePublicationSnapshots,
  )[0];
  if (!invoice) return null;
  const owner = readContext.owner_assignments.find((assignment) =>
    assignment.property_id === row.property_id && assignment.is_primary && assignment.archived_at === null && assignment.ended_on === null,
  );
  const ownerPerson = readContext.people.find((person) => person.id === owner?.person_id);

  return {
    invoice,
    nextInvoiceDueDate: nextInvoiceResult.data?.[0]?.due_date ?? null,
    ownerLabel: ownerPerson?.display_name ?? "Owner needed",
    payFromAccounts: payFromAccounts.filter(
      (account) => account.propertyId === null || account.propertyId === row.property_id,
    ),
  };
}

export function selectCurrentFinanceLeaseBillingRulesByLeaseId(
  rules: readonly LeaseBillingTermRow[],
  clock: Date,
) {
  return selectCurrentLeaseBillingRulesByLeaseId(
    rules.filter((rule) => rule.rule_source === "lease_default_v1"),
    clock,
  );
}

export function selectCurrentFinanceLeaseBillingRuleIdsByLeaseId(
  rules: readonly LeaseBillingTermRow[],
  clock: Date,
) {
  const leasesWithAuthoritativeRules = new Set(
    rules.flatMap((rule) =>
      rule.rule_source === "lease_default_v1" ? [rule.lease_id] : [],
    ),
  );
  const clockRules = rules.filter(
    (rule) =>
      rule.rule_source === "lease_default_v1" ||
      !leasesWithAuthoritativeRules.has(rule.lease_id),
  );

  return new Map(
    [...selectCurrentLeaseBillingRulesByLeaseId(clockRules, clock)].flatMap(
      ([leaseId, rule]) => (rule.id ? [[leaseId, rule.id] as const] : []),
    ),
  );
}

export function scopeFinanceOperationsData(
  data: FinanceOperationsData,
  scope: { propertyId: string; unitId?: string | null },
): FinanceOperationsData {
  const inScope = (propertyId: string, unitId?: string | null) =>
    propertyId === scope.propertyId &&
    (!scope.unitId || unitId === scope.unitId);
  const scopedRentTargetIds = new Set((data.rentUnitTargets ?? data.leases)
    .filter(lease => inScope(lease.propertyId, lease.unitId)).map(lease => lease.id));

  return {
    currentRentStatuses: data.currentRentStatuses?.filter(status => scopedRentTargetIds.has(status.leaseId)),
    rentUnitTargets: data.rentUnitTargets?.filter(target => inScope(target.propertyId, target.unitId)),
    accountActivityIsRecent: data.accountActivityIsRecent,
    tenantInvoicePage: data.tenantInvoicePage,
    selectedTenantInvoice: data.selectedTenantInvoice && inScope(data.selectedTenantInvoice.propertyId, data.selectedTenantInvoice.unitId) ? data.selectedTenantInvoice : undefined,
    rentBusinessDate: data.rentBusinessDate,
    accountSourcesComplete: data.accountSourcesComplete,
    historicalLeases: data.historicalLeases?.filter(lease => lease.propertyId === scope.propertyId && (!scope.unitId || lease.unitId === scope.unitId)),
    expenseEntryOptions: data.expenseEntryOptions ?? {
      propertyOptions: data.propertyOptions,
      unitOptions: data.unitOptions,
      positions: data.positions,
      payFromAccounts: data.payFromAccounts,
    },
    accountEntries: data.accountEntries.filter(
      (entry) => entry.propertyId === scope.propertyId,
    ),
    expenseAccounts: data.expenseAccounts,
    expenseSubmissions: data.expenseSubmissions.flatMap((submission) => {
      if (!submission.transactionId || !submission.lines) {
        return inScope(submission.propertyId, submission.unitId) ? [submission] : [];
      }
      const scopedLines = submission.lines.filter((line) => inScope(line.propertyId, line.unitId));
      if (scopedLines.length === 0) return [];
      const subtotal = Math.round(scopedLines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0)) / 100;
      return [{
        ...submission,
        lines: scopedLines,
        scopedSubtotal: subtotal,
        fullTransactionTotal: submission.transactionReviewBlocked ? undefined : submission.fullTransactionTotal ?? submission.internalCost,
        transactionReviewBlocked: submission.transactionReviewBlocked || scopedLines.length !== submission.lines.length,
        internalCost: subtotal,
        customerTotal: scopedLines.reduce((sum, line) => sum + Math.round(line.customerTotal * 100), 0) / 100,
        internalMarkup: scopedLines.reduce((sum, line) => sum + Math.round(line.internalMarkup * 100), 0) / 100,
        propertyId: scope.propertyId,
        propertyLabel: scopedLines[0].propertyLabel,
        unitId: scope.unitId ?? submission.unitId,
        unitLabel: scope.unitId ? scopedLines[0].unitLabel : submission.unitLabel,
      }];
    }),
    financeCategories: data.financeCategories,
    leaseChargeAccounts: data.leaseChargeAccounts,
    leaseDepositAccounts: data.leaseDepositAccounts,
    leases: data.leases.filter((lease) =>
      inScope(lease.propertyId, lease.unitId),
    ),
    ownerInvoices: data.ownerInvoices.filter(
      (invoice) => invoice.propertyId === scope.propertyId,
    ),
    payFromAccounts: data.payFromAccounts.filter(
      (account) => !account.propertyId || account.propertyId === scope.propertyId,
    ),
    operationalTimezone: data.operationalTimezone,
    peopleOptions: data.peopleOptions,
    positions: data.positions.filter(
      (position) => position.propertyId === scope.propertyId,
    ),
    propertyOptions: data.propertyOptions.filter(
      (property) => property.id === scope.propertyId,
    ),
    reconciliationSources: data.reconciliationSources.filter(
      (source) => !source.propertyId || source.propertyId === scope.propertyId,
    ),
    rentGenerationExceptions: data.rentGenerationExceptions.filter(
      (exception) => exception.propertyId === scope.propertyId &&
        (!scope.unitId || data.leases.some(
          (lease) => lease.id === exception.leaseId && lease.unitId === scope.unitId,
        )),
    ),
    tenantInvoices: data.tenantInvoices.filter((invoice) =>
      inScope(invoice.propertyId, invoice.unitId),
    ),
    unitOptions: data.unitOptions.filter(
      (unit) =>
        unit.propertyId === scope.propertyId &&
        (!scope.unitId || unit.id === scope.unitId),
    ),
  };
}

async function loadCurrentRentStatuses(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  leaseIds: string[],
): Promise<CurrentLeaseRentStatus[]> {
  const statuses: CurrentLeaseRentStatus[] = [];
  for (let index = 0; index < leaseIds.length; index += 100) {
    const batch = leaseIds.slice(index, index + 100);
    const unknown = () => batch.map(leaseId => ({
      leaseId, billingPeriodStart: null, status: "unknown" as const,
    }));
    let result: { data: unknown; error: unknown };
    try {
      result = await supabase.rpc("get_scoped_current_rent_statuses", {
        p_organization_id: organizationId,
        p_lease_ids: batch,
      });
    } catch {
      statuses.push(...unknown());
      continue;
    }
    if (result.error || !Array.isArray(result.data)) {
      statuses.push(...unknown());
      continue;
    }
    const byId = new Map<string, CurrentLeaseRentStatus>();
    let malformed = false;
    for (const raw of result.data as unknown[]) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) { malformed = true; break; }
      const row = raw as Record<string, unknown>;
      if (typeof row.lease_id !== "string" || !batch.includes(row.lease_id) ||
        byId.has(row.lease_id) ||
        typeof row.status !== "string" || !["posted", "voided", "missing", "setup_needed", "unknown"].includes(row.status) ||
        (row.billing_period_start !== null && (typeof row.billing_period_start !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.billing_period_start))) ||
        (row.invoice_id !== null && typeof row.invoice_id !== "string")) {
        malformed = true;
        break;
      }
      byId.set(row.lease_id, {
        leaseId: row.lease_id,
        billingPeriodStart: row.billing_period_start as string | null,
        status: row.status as CurrentLeaseRentStatus["status"],
        invoiceId: row.invoice_id as string | null,
      });
    }
    statuses.push(...(malformed ? unknown() : batch.map(leaseId => byId.get(leaseId) ?? {
      leaseId, billingPeriodStart: null, status: "unknown" as const,
    })));
  }
  return statuses;
}

async function getTenantInvoiceSettlementRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  invoiceIds: string[],
): Promise<DataPageResult<InvoiceSettlementRow>> {
  const rows: InvoiceSettlementRow[] = [];

  for (let index = 0; index < invoiceIds.length; index += 100) {
    const invoiceIdBatch = invoiceIds.slice(index, index + 100);
    const [paymentsResult, confirmationsResult] = await Promise.all([
      fetchAllActionableRows(async (from, to) => supabase
        .from("tenant_invoice_payments")
        .select(
          "id, invoice_id, received_date, amount, reference, reversal_of_id, reversal_reason",
        )
        .eq("organization_id", organizationId)
        .in("invoice_id", invoiceIdBatch).order("id").range(from, to)),
      fetchAllActionableRows(async (from, to) => supabase
        .from("owner_collection_confirmations")
        .select(
          "id, invoice_id, confirmed_date, amount, reference, reversal_of_id, reversal_reason",
        )
        .eq("organization_id", organizationId)
        .in("invoice_id", invoiceIdBatch).order("id").range(from, to)),
    ]);

    if (paymentsResult.error) {
      return { data: null, error: paymentsResult.error };
    }
    if (confirmationsResult.error) {
      return { data: null, error: confirmationsResult.error };
    }

    rows.push(
      ...(paymentsResult.data ?? []).map((payment) => ({
        amount: Number(payment.amount),
        date: payment.received_date,
        id: payment.id,
        invoiceId: payment.invoice_id,
        reference: payment.reference,
        reversalOfId: payment.reversal_of_id,
        reversalReason: payment.reversal_reason,
        route: "through_ips" as const,
      })),
      ...(confirmationsResult.data ?? []).map((confirmation) => ({
        amount: Number(confirmation.amount),
        date: confirmation.confirmed_date,
        id: confirmation.id,
        invoiceId: confirmation.invoice_id,
        reference: confirmation.reference,
        reversalOfId: confirmation.reversal_of_id,
        reversalReason: confirmation.reversal_reason,
        route: "direct_to_owner" as const,
      })),
    );
  }

  return { data: rows, error: null };
}

export async function loadCommercialDocumentLinks(
  supabase: Pick<
    Awaited<ReturnType<typeof createSupabaseServerClient>>,
    "from"
  >,
  organizationId: string,
  invoiceIds: readonly string[],
  ipsPaymentIds: readonly string[],
): Promise<CommercialDocumentLinks> {
  const sourceIds = [...new Set([...invoiceIds, ...ipsPaymentIds])];
  if (sourceIds.length === 0) {
    return {
      invoices: new Map(),
      invoicePublicationSnapshots: new Map(),
      receiptNumbers: new Map(),
      receipts: new Map(),
    };
  }

  const result = await fetchRowsByIdBatches<CommercialDocumentArtifactRow>(
    sourceIds,
    async (batchIds, from, to) => {
      const { data, error } = await supabase
        .from("tenant_commercial_document_artifacts")
        .select(
          "id, organization_id, source_kind, source_id, document_number, publication_status, published_at, presentation_snapshot",
        )
        .eq("organization_id", organizationId)
        .in("source_id", [...batchIds])
        .order("source_id")
        .order("source_kind")
        .range(from, to);
      return { data, error };
    },
  );
  if (result.error) {
    throw new Error("Could not load commercial document status.");
  }
  return mapCommercialDocumentLinks(
    organizationId,
    result.data ?? [],
    invoiceIds,
    ipsPaymentIds,
  );
}

export function mapCommercialDocumentLinks(
  organizationId: string,
  rows: readonly CommercialDocumentArtifactRow[],
  invoiceIds: readonly string[],
  ipsPaymentIds: readonly string[],
): CommercialDocumentLinks {
  const invoiceIdSet = new Set(invoiceIds);
  const ipsPaymentIdSet = new Set(ipsPaymentIds);
  const invoices = new Map<string, CommercialDocumentLink>();
  const invoicePublicationSnapshots = new Map<
    string,
    TenantInvoicePublicationSnapshot | null
  >();
  const receiptNumbers = new Map<string, string>();
  const receipts = new Map<string, CommercialDocumentLink>();

  for (const invoiceId of invoiceIdSet) {
    invoices.set(invoiceId, notPublishedCommercialDocument());
    invoicePublicationSnapshots.set(invoiceId, null);
  }
  for (const paymentId of ipsPaymentIdSet) {
    receipts.set(paymentId, notPublishedCommercialDocument());
  }

  for (const row of rows) {
    if (row.organization_id !== organizationId) continue;
    const isInvoice = row.source_kind === "invoice" && invoiceIdSet.has(row.source_id);
    const isReceipt = row.source_kind === "receipt" && ipsPaymentIdSet.has(row.source_id);
    if (!isInvoice && !isReceipt) continue;

    const link = toCommercialDocumentLink(row);
    if (isInvoice) {
      invoices.set(row.source_id, link);
      invoicePublicationSnapshots.set(
        row.source_id,
        toTenantInvoicePublicationSnapshot(row),
      );
    } else {
      receipts.set(row.source_id, link);
      if (link.publicationStatus === "published") {
        receiptNumbers.set(row.source_id, row.document_number);
      }
    }
  }

  return { invoices, invoicePublicationSnapshots, receiptNumbers, receipts };
}

function notPublishedCommercialDocument(): CommercialDocumentLink {
  return {
    artifactId: null,
    href: null,
    publicationStatus: "not_published",
    publishedAt: null,
  };
}

function toCommercialDocumentLink(
  row: CommercialDocumentArtifactRow,
): CommercialDocumentLink {
  const published = row.publication_status === "published";
  return {
    artifactId: row.id,
    href: published ? `/api/finance/documents/${row.id}` : null,
    publicationStatus: published ? "published" : "failed",
    publishedAt: published ? row.published_at : null,
  };
}

function toTenantInvoicePublicationSnapshot(
  row: CommercialDocumentArtifactRow,
): TenantInvoicePublicationSnapshot | null {
  if (row.publication_status !== "published") return null;
  const snapshot = row.presentation_snapshot;
  if (!isRecord(snapshot)) return null;
  const paymentInstructions = snapshot.paymentInstructions;
  const issuer = snapshot.issuer;
  if (typeof paymentInstructions !== "string" || !isRecord(issuer)) return null;

  const contactEmail = nullableString(issuer.contactEmail);
  const contactPhone = nullableString(issuer.contactPhone);
  const note = nullableString(snapshot.note);
  if (contactEmail === undefined || contactPhone === undefined || note === undefined) {
    return null;
  }

  return { contactEmail, contactPhone, note, paymentInstructions };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function buildSettlementsByInvoiceId(
  rows: InvoiceSettlementRow[],
  commercialDocuments: CommercialDocumentLinks,
): Map<string, TenantInvoiceSettlement[]> {
  const reversalByOriginalId = new Map(
    rows.flatMap((row) =>
      row.reversalOfId ? ([[row.reversalOfId, row]] as const) : [],
    ),
  );
  const settlementsByInvoiceId = new Map<string, TenantInvoiceSettlement[]>();

  for (const row of rows) {
    if (row.reversalOfId) continue;
    const reversal = reversalByOriginalId.get(row.id);
    const settlements = settlementsByInvoiceId.get(row.invoiceId) ?? [];
    settlements.push({
      amount: row.amount,
      date: row.date,
      id: row.id,
      isReversed: Boolean(reversal),
      reference: row.reference,
      reversalReason: reversal?.reversalReason ?? null,
      receipt:
        row.route === "through_ips"
          ? (commercialDocuments.receipts.get(row.id) ??
            notPublishedCommercialDocument())
          : null,
      receiptNumber:
        row.route === "through_ips"
          ? (commercialDocuments.receiptNumbers.get(row.id) ?? null)
          : null,
      route: row.route,
    });
    settlementsByInvoiceId.set(row.invoiceId, settlements);
  }

  for (const settlements of settlementsByInvoiceId.values()) {
    settlements.sort((left, right) => right.date.localeCompare(left.date));
  }

  return settlementsByInvoiceId;
}

async function getUnresolvedRentGenerationExceptions(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  propertyId?: string | null,
): Promise<DataPageResult<RentGenerationExceptionRow>> {
  return fetchAllActionableRows(async (from, to) => {
    let query = supabase
      .from("rent_generation_exceptions")
      .select("*")
      .eq("organization_id", organizationId)
      .is("resolved_at", null);
    if (propertyId) query = query.eq("property_id", propertyId);
    const { data, error } = await query
      .order("last_attempt_at", { ascending: false })
      .order("id")
      .range(from, to);
    return { data, error };
  });
}

async function getTenantInvoiceLineRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  invoiceIds: readonly string[],
): Promise<DataPageResult<TenantInvoiceLineBalanceRow>> {
  return fetchRowsByIdBatches(invoiceIds, async (batchIds, from, to) => {
    const { data, error } = await supabase
      .from("tenant_invoice_line_balances")
      .select(
        "id, invoice_id, income_item_id, line_type, customer_label, amount, balance_due, sort_order",
      )
      .eq("organization_id", organizationId)
      .in("invoice_id", [...batchIds])
      .order("invoice_id")
      .order("sort_order")
      .order("id")
      .range(from, to);

    return { data, error };
  });
}

async function getTenantInvoiceBalanceRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  propertyId: string | null | undefined,
  history: "open" | "recent" | "complete",
): Promise<DataPageResult<TenantInvoiceBalanceRow>> {
  if (history === "complete") return fetchAllActionableRows(async (from, to) => {
    let query = supabase.from("tenant_invoice_balances").select("*", { count: "exact" }).eq("organization_id", organizationId).order("due_date", {ascending:false}).order("id").range(from,to);
    if (propertyId) query = query.eq("property_id", propertyId);
    return query;
  });
  const actionableResult =
    await fetchAllActionableRows<TenantInvoiceBalanceRow>(async (from, to) => {
      let query = supabase
        .from("tenant_invoice_balances")
        .select("*", { count: "exact" })
        .eq("organization_id", organizationId)
        .gt("balance_due", 0)
        .order("due_date", { ascending: false })
        .order("id")
        .range(from, to);

      if (propertyId) query = query.eq("property_id", propertyId);
      return query;
    });

  if (actionableResult.error || history === "open") return actionableResult;

  let historyQuery = supabase
    .from("tenant_invoice_balances")
    .select("*")
    .eq("organization_id", organizationId)
    .order("due_date", { ascending: false })
    .order("id")
    .limit(250);

  if (propertyId) historyQuery = historyQuery.eq("property_id", propertyId);
  const historyResult = await historyQuery;
  if (historyResult.error) {
    return { data: null, error: historyResult.error };
  }

  return {
    data: mergeRowsById(
      actionableResult.data ?? [],
      historyResult.data ?? [],
    ).sort((left, right) =>
      (right.due_date ?? "").localeCompare(left.due_date ?? "") || (left.id ?? "").localeCompare(right.id ?? ""),
    ),
    error: null,
  };
}

async function getTenantInvoiceGenerationRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  invoiceIds: string[],
): Promise<DataPageResult<TenantInvoiceGenerationRow>> {
  const rows: TenantInvoiceGenerationRow[] = [];

  for (let from = 0; from < invoiceIds.length; from += 100) {
    const result = await supabase
      .from("tenant_invoices")
      .select("id, billing_period_start, generation_source, is_prorated")
      .eq("organization_id", organizationId)
      .in("id", invoiceIds.slice(from, from + 100));

    if (result.error) return { data: null, error: result.error };
    rows.push(...(result.data ?? []));
  }

  return { data: rows, error: null };
}

async function getOwnerInvoiceBalanceRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  propertyId?: string | null,
): Promise<DataPageResult<OwnerInvoiceBalanceRow>> {
  const actionableResult =
    await fetchAllActionableRows<OwnerInvoiceBalanceRow>(async (from, to) => {
      let query = supabase
        .from("owner_invoice_balances")
        .select("*", { count: "exact" })
        .eq("organization_id", organizationId)
        .gt("balance_due", 0)
        .order("due_date", { ascending: false })
        .order("id")
        .range(from, to);

      if (propertyId) query = query.eq("property_id", propertyId);
      return query;
    });

  if (actionableResult.error) return actionableResult;

  let historyQuery = supabase
    .from("owner_invoice_balances")
    .select("*")
    .eq("organization_id", organizationId)
    .order("due_date", { ascending: false })
    .order("id")
    .limit(250);

  if (propertyId) historyQuery = historyQuery.eq("property_id", propertyId);
  const historyResult = await historyQuery;
  if (historyResult.error) {
    return { data: null, error: historyResult.error };
  }

  return {
    data: mergeRowsById(
      actionableResult.data ?? [],
      historyResult.data ?? [],
    ).sort((left, right) =>
      (right.due_date ?? "").localeCompare(left.due_date ?? "") || (left.id ?? "").localeCompare(right.id ?? ""),
    ),
    error: null,
  };
}

async function getExpenseSubmissionRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  completePropertyId?: string | null,
  month?: string,
): Promise<DataPageResult<ExpenseSubmissionRow>> {
  if (completePropertyId || month) return fetchAllActionableRows(async (from, to) => {
    let query = supabase.from("expense_submissions").select("*").eq("organization_id", organizationId);
    if (completePropertyId) query = query.eq("property_id", completePropertyId);
    if (month) {
      const [year, monthNumber] = month.split("-").map(Number);
      const nextMonth = monthNumber === 12 ? `${String(year + 1).padStart(4, "0")}-01` : `${String(year).padStart(4, "0")}-${String(monthNumber + 1).padStart(2, "0")}`;
      query = query.gte("expense_date", `${month}-01`).lt("expense_date", `${nextMonth}-01`);
    }
    return query.order("submitted_at", { ascending: false }).order("id").range(from, to);
  });
  const pending = await fetchAllActionableRows(async (from, to) => {
    const { data, error } = await supabase
      .from("expense_submissions")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("status", "submitted")
      .order("submitted_at", { ascending: false })
      .order("id")
      .range(from, to);
    return { data, error };
  });
  if (pending.error) return pending;

  const history = await supabase
    .from("expense_submissions")
    .select("*")
    .eq("organization_id", organizationId)
    .neq("status", "submitted")
    .order("submitted_at", { ascending: false })
    .order("id")
    .limit(250);

  return {
    data: [...(pending.data ?? []), ...(history.data ?? [])],
    error: history.error,
  };
}

export async function loadExpenseTransactions(
  supabase: FinanceServerClient,
  organizationId: string,
  initialSubmissions: ExpenseSubmissionRow[],
  scopedHistory = false,
) {
  const scopedParentIds: string[] = [];
  if (scopedHistory) for (let offset=0; offset<initialSubmissions.length; offset+=500) {
    const links = await supabase.rpc("get_expense_transaction_child_links", {p_organization_id:organizationId,p_submission_ids:initialSubmissions.slice(offset,offset+500).map(item=>item.id)});
    if (links.error) throw new Error("Could not load complete expense transaction membership.");
    scopedParentIds.push(...(links.data ?? []).map(link=>link.transaction_id));
  }
  const scopedParents = scopedHistory ? await fetchRowsByIdBatches([...new Set(scopedParentIds)],async(ids,from,to)=>supabase.from("expense_transactions").select("*").eq("organization_id",organizationId).in("id",[...ids]).order("id").range(from,to)) : null;
  const pending = scopedParents ?? await fetchAllActionableRows(async (from, to) => {
    return await supabase.from("expense_transactions").select("*")
      .eq("organization_id", organizationId).eq("status", "submitted")
      .order("submitted_at", { ascending: false }).order("id").range(from, to);
  });
  const history = scopedHistory ? {data: [],error:null} : await supabase.from("expense_transactions").select("*")
    .eq("organization_id", organizationId).neq("status", "submitted")
    .order("submitted_at", { ascending: false }).order("id").limit(250);
  if (pending.error || history.error) throw new Error("Could not load expense transactions.");
  const parents = mergeRowsById(pending.data ?? [], history.data ?? []);
  const lines = await fetchRowsByIdBatches(parents.map((parent) => parent.id), async (ids, from, to) => {
    return await supabase.from("expense_transaction_lines")
      .select("transaction_id, submission_id, sort_order, description, owner_cash_amount, category_account_id")
      .eq("organization_id", organizationId).in("transaction_id", [...ids])
      .order("transaction_id").order("sort_order").range(from, to);
  });
  if (lines.error) throw new Error("Could not load complete expense transaction lines.");
  const children = await fetchRowsByIdBatches((lines.data ?? []).map((line) => line.submission_id), async (ids, from, to) => {
    return await supabase.from("expense_submissions").select("*")
      .eq("organization_id", organizationId).in("id", [...ids]).order("id").range(from, to);
  });
  if (children.error) throw new Error("Could not load complete expense transaction children.");
  const submissions = mergeRowsById(initialSubmissions, children.data ?? []);
  const childLinks: { submission_id: string; transaction_id: string }[] = [];
  for (let offset = 0; offset < submissions.length; offset += 500) {
    const links = await supabase.rpc("get_expense_transaction_child_links", {
      p_organization_id: organizationId,
      p_submission_ids: submissions.slice(offset, offset + 500).map((submission) => submission.id),
    });
    if (links.error) throw new Error("Could not verify expense transaction membership.");
    childLinks.push(...(links.data ?? []));
  }
  return {
    submissions,
    childLinks,
    transactions: parents.map((parent) => ({
      cancelledAt: parent.cancelled_at,
      replacesTransactionId: parent.replaces_transaction_id,
      replacementTransactionId: parent.replacement_transaction_id,
      payeePersonId: parent.payee_person_id,
      expenseDate: parent.expense_date,
      externalPayeeLabel: parent.external_payee_label,
      id: parent.id,
      payeeLabel: parent.payee_label,
      payFromAccountId: parent.pay_from_account_id,
      reference: parent.reference,
      status: parent.status as ExpenseSubmissionSummary["status"],
    })),
    lines: (lines.data ?? []).map((line) => ({
      categoryAccountId: line.category_account_id,
      description: line.description,
      ownerCashAmount: line.owner_cash_amount === null ? null : Number(line.owner_cash_amount),
      sortOrder: line.sort_order,
      submissionId: line.submission_id,
      transactionId: line.transaction_id,
    })),
  };
}

async function getExpenseEvidenceRows(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  submissionIds: string[],
): Promise<DataPageResult<ExpenseEvidenceRow>> {
  const rows: ExpenseEvidenceRow[] = [];

  for (let index = 0; index < submissionIds.length; index += 500) {
    const { data, error } = await supabase.rpc(
      "get_paid_cost_submission_evidence",
      {
        p_organization_id: organizationId,
        p_submission_ids: submissionIds.slice(index, index + 500),
      },
    );
    if (error) return { data: null, error };
    rows.push(...((data ?? []) as ExpenseEvidenceRow[]));
  }

  return { data: rows, error: null };
}

function buildAccountEntryQuery(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  organizationId: string,
  propertyId?: string | null,
  range?: {from:number;to:number},
) {
  let query = supabase
    .from("property_account_entries")
    .select("*", range ? { count: "exact" } : undefined)
    .eq("organization_id", organizationId);
  if (propertyId) query = query.eq("property_id", propertyId);
  const ordered = query
    .order("event_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("source_type", { ascending: false })
    .order("source_id", { ascending: false });
  return range ? ordered.range(range.from,range.to) : ordered.limit(300);
}

function toBilling(
  row: ScopedBillingTerm,
): LeaseBillingSummary {
  return {
    billingRecipientKind: row.billing_recipient_kind as
      | "company"
      | "individual"
      | null,
    billingRecipientPersonId: row.billing_recipient_person_id,
    chargeManagementFeeWhenActive: row.charge_management_fee_when_active,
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
    fullManagementFeeDuringProration: row.full_management_fee_during_proration,
    id: row.id,
    leaseEndProrationRule: row.lease_end_proration_rule as "actual_days" | null,
    leaseStartProrationRule: row.lease_start_proration_rule as
      | "actual_days"
      | null,
    managementFeeMode: row.management_fee_mode as
      | "flat"
      | "percentage"
      | null,
    managementFeeValue:
      row.management_fee_value === null
        ? null
        : Number(row.management_fee_value),
    midPeriodRentChangeRule: row.mid_period_rent_change_rule as
      | "next_full_month"
      | null,
    rentCalculationTimezone: row.rent_calculation_timezone,
    shortMonthDueDayRule: row.short_month_due_day_rule as
      | "last_calendar_day"
      | null,
  };
}

export function toTenantInvoice(
  row: TenantInvoiceBalanceRow,
  properties: Map<string, { code: string; id: string; name: string }>,
  units: Map<string, { id: string; property_id: string; unit_number: string }>,
  linesByInvoiceId: Map<string, TenantInvoiceLine[]>,
  generationByInvoiceId: Map<
    string,
    {
      billing_period_start: string;
      generation_source: string | null;
      id: string;
      is_prorated: boolean | null;
    }
  >,
  settlementsByInvoiceId: Map<string, TenantInvoiceSettlement[]>,
  commercialDocumentsByInvoiceId: Map<string, CommercialDocumentLink>,
  publicationSnapshotsByInvoiceId: Map<
    string,
    TenantInvoicePublicationSnapshot | null
  >,
): TenantInvoiceSummary[] {
  if (
    !row.id ||
    !row.property_id ||
    !row.lease_id ||
    !row.invoice_number ||
    !row.issue_date ||
    !row.due_date
  )
    return [];
  const property = properties.get(row.property_id);
  if (!property) return [];
  const unit = row.unit_id ? units.get(row.unit_id) : null;
  const generation = generationByInvoiceId.get(row.id);
  return [
    {
      balanceDue: Number(row.balance_due ?? 0),
      billingPeriodEnd: row.billing_period_end ?? undefined,
      billingPeriodStart:
        generation?.billing_period_start ??
        row.billing_period_start ??
        row.issue_date,
      collectedByOwner: Number(row.collected_by_owner ?? 0),
      collectionRoute: row.collection_route as
        "direct_to_owner" | "through_ips",
      dueDate: row.due_date,
      generationSource: isRentGenerationSource(
        generation?.generation_source,
      )
        ? generation.generation_source
        : null,
      id: row.id,
      invoiceNumber: row.invoice_number,
      isProrated: generation?.is_prorated ?? null,
      issueDate: row.issue_date,
      leaseId: row.lease_id,
      lines: linesByInvoiceId.get(row.id) ?? [],
      occupantLabels: row.occupant_labels ?? [],
      paidThroughIps: Number(row.paid_through_ips ?? 0),
      paymentStatus: (row.payment_status ??
        "unpaid") as TenantInvoiceSummary["paymentStatus"],
      pdf:
        commercialDocumentsByInvoiceId.get(row.id) ??
        notPublishedCommercialDocument(),
      publicationSnapshot: publicationSnapshotsByInvoiceId.get(row.id) ?? null,
      propertyId: row.property_id,
      propertyLabel: propertyLabel(property),
      recipientLabel: row.recipient_label ?? "Unknown",
      settlements: settlementsByInvoiceId.get(row.id) ?? [],
      totalAmount: Number(row.total_amount ?? 0),
      unitId: row.unit_id,
      unitLabel: unit ? unitLabel(unit, property) : "No unit",
    },
  ];
}

export function isRentGenerationSource(
  value: string | null | undefined,
): value is NonNullable<TenantInvoiceSummary["generationSource"]> {
  return (
    value === "activation_catch_up" ||
    value === "lease_rules_v1" ||
    value === "manual_recovery" ||
    value === "scheduled"
  );
}

function toOwnerInvoice(
  row: OwnerInvoiceBalanceRow,
  properties: Map<string, { code: string; id: string; name: string }>,
  people: Map<string, string>,
): OwnerInvoiceSummary[] {
  if (
    !row.id ||
    !row.property_id ||
    !row.owner_person_id ||
    !row.invoice_number ||
    !row.due_date
  )
    return [];
  const property = properties.get(row.property_id);
  if (!property) return [];
  return [
    {
      balanceDue: Number(row.balance_due ?? 0),
      dueDate: row.due_date,
      id: row.id,
      invoiceNumber: row.invoice_number,
      ownerLabel: people.get(row.owner_person_id) ?? "Unknown owner",
      ownerPersonId: row.owner_person_id,
      paidByOwner: Number(row.paid_by_owner ?? 0),
      paidFromHeldCash: Number(row.paid_from_held_cash ?? 0),
      paymentStatus: (row.payment_status ??
        "unpaid") as OwnerInvoiceSummary["paymentStatus"],
      propertyId: row.property_id,
      propertyLabel: propertyLabel(property),
      totalAmount: Number(row.total_amount ?? 0),
    },
  ];
}

function toPosition(
  row: PositionRow,
  people: Map<string, string>,
): PropertyFinancePosition[] {
  if (!row.property_id || !row.property_code || !row.property_name) return [];
  return [
    {
      availableWithdrawal: Number(row.available_withdrawal ?? 0),
      cashHeldByIps: Number(row.cash_held_by_ips ?? 0),
      ownerLabel: row.owner_person_id
        ? (people.get(row.owner_person_id) ?? "Unknown owner")
        : "Owner needed",
      ownerOwesIps: Number(row.owner_owes_ips ?? 0),
      ownerPersonId: row.owner_person_id,
      propertyId: row.property_id,
      propertyLabel: propertyLabel({
        code: row.property_code,
        name: row.property_name,
      }),
      runningBalance: Number(row.running_balance ?? 0),
    },
  ];
}

function toAccountEntry(row: AccountEntryRow): PropertyAccountEntry[] {
  if (
    !row.source_id ||
    !row.property_id ||
    !row.event_date ||
    !row.created_at ||
    !row.category ||
    !row.label ||
    !row.source_type
  )
    return [];
  return [
    {
      amount: Number(row.amount ?? 0),
      category: row.category,
      createdAt: row.created_at,
      date: row.event_date,
      id: row.source_id,
      label: row.label,
      balanceEffect: Number(row.balance_effect ?? 0),
      sourceWithdrawalId: row.source_type === "property_withdrawal" && row.category === "withdrawal" && Number(row.amount) > 0 ? row.source_id : null,
      note: row.note,
      propertyId: row.property_id,
      ...(row.source_type === "deposit_rent_application" ? { unitId: row.unit_id } : {}),
      runningBalance: Number(row.running_balance ?? 0),
      sourceType: row.source_type,
    },
  ];
}

function propertyLabel(property: { code: string; name: string }) {
  return formatPropertyOptionLabel({
    code: property.code,
    name: property.name,
  });
}

function unitLabel(unit: { unit_number: string }, property: { code: string }) {
  return formatUnitOptionLabel({
    propertyCode: property.code,
    unitNumber: unit.unit_number,
  });
}
