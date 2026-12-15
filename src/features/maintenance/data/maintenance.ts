import { needsBoundedSearch, readBoundedSearch } from "@/lib/search/bounded-register";
import { loadPortfolioSearch } from "@/lib/search/portfolio.server";
import type { PortfolioSearch } from "@/lib/search/portfolio";
import { toRecentChange } from "@/features/activity/recent-changes";
import {
  resolveRecentChangeTargets,
  type ActivityTargetQueryClient,
} from "@/features/activity/recent-change-targets";
import type { RecentChange } from "@/features/activity/activity.types";
import {
  OPERATIONAL_OPEN_MAINTENANCE_STATUSES,
  REMINDER_ACTIONABLE_MAINTENANCE_STATUSES,
  HIGH_COST_AMOUNT,
  MAINTENANCE_UPCOMING_WINDOW_DAYS,
} from "@/features/maintenance/maintenance.constants";
import {
  formatMaintenanceChecklistText,
  parseMaintenanceChecklistValue,
} from "@/features/maintenance/maintenance.checklist";
import {
  buildMaintenancePagination,
  parseMaintenanceSearchParams,
} from "@/features/maintenance/maintenance.filters";
import {
  getExecutableMaintenanceAssigneeOptions,
  getMaintenanceExecutionMode,
  type MaintenanceMemberIdentity,
} from "@/features/maintenance/maintenance.execution";
import { buildMaintenanceHrefs } from "@/features/maintenance/maintenance.hrefs";
import type { MaintenanceCapabilities } from "@/features/maintenance/maintenance.capabilities";
import { getMaintenanceTaskFacts } from "@/features/maintenance/maintenance.facts";
import { getLatestMaintenanceReviewInstruction } from "@/features/maintenance/maintenance.workflow";
import type {
  MaintenanceBadgeTone,
  MaintenanceBranchOption,
  MaintenanceCase,
  MaintenanceCategoryStat,
  MaintenanceCostSubmission,
  MaintenanceLinkedDocument,
  MaintenanceActor,
  MaintenancePriority,
  MaintenanceQueueCounts,
  MaintenanceProgressState,
  MaintenancePropertyOption,
  MaintenancePropertyStat,
  MaintenanceRecurrenceFrequency,
  MaintenanceRepeatedIssue,
  MaintenanceReminderNotification,
  MaintenanceReviewFilter,
  MaintenanceScreenData,
  MaintenanceStatus,
  MaintenanceSummary,
  MaintenanceUnitStat,
  MaintenanceUnitOption,
  MaintenanceVendorOption,
  MaintenanceViewQuery,
} from "@/features/maintenance/maintenance.types";
import type { Json } from "@/types/database";
import { createSupabaseServerClient } from "@/lib/db/server";
import { withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { documentDownloadUrl } from "@/lib/uploads/document-download";
import {
  formatPropertyOptionLabel,
  formatUnitOptionLabel,
} from "@/lib/entity-option-labels";
import { formatDate } from "@/lib/dates/format";
import { buildHref } from "@/lib/url/href";
import {
  formatMoney,
  formatMoneyDisplay,
  type CurrencyCode,
} from "@/lib/money/format";

const taskSelect =
  "id, tenant_request_id, property_id, unit_id, branch_id, assignee_person_id, title, description, category, priority, status, blocked_reason, due_date, due_time, reminder_date, reminder_time, vendor_person_id, cost_estimate_amount, cost_estimate_currency, actual_cost_amount, actual_cost_currency, actual_cost_date, actual_cost_document_id, actual_cost_reference, checklist, recurrence_frequency, timeline_event_id, completed_at, created_at, archived_at";
const queueTaskSelect = "id, status, due_date, title, description, category, priority, property_id, unit_id";
type MaintenanceTaskProjection = typeof taskSelect | typeof queueTaskSelect;
const propertySelect = "id, code, name";
const unitSelect = "id, property_id, unit_number";
const personSelect = "id, organization_id, display_name, archived_at";
const branchSelect = "id, name, code";
const staffRoleSelect = "person_id";
const MAINTENANCE_QUERY_BATCH_SIZE = 1_000;
const MAINTENANCE_REFERENCE_ID_BATCH_SIZE = 100;

type MaintenanceTaskLabels = {
  task_id: string;
  property_label: string;
  assignee_label: string | null;
};

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type MaintenanceTaskQuery = ReturnType<typeof createBaseTaskQuery>;

type MaintenanceTaskRow = {
  actual_cost_amount: number | null;
  actual_cost_currency: CurrencyCode | null;
  actual_cost_date: string | null;
  actual_cost_document_id: string | null;
  actual_cost_reference: string | null;
  assignee_person_id: string | null;
  archived_at: string | null;
  branch_id: string | null;
  blocked_reason: string | null;
  category: string;
  checklist: Json;
  completed_at: string | null;
  cost_estimate_amount: number | null;
  cost_estimate_currency: CurrencyCode | null;
  created_at: string;
  description: string | null;
  due_date: string | null;
  due_time: string | null;
  id: string;
  priority: string;
  property_id: string;
  recurrence_frequency: string;
  reminder_date: string | null;
  reminder_time: string | null;
  status: string;
  tenant_request_id: string;
  timeline_event_id: string | null;
  title: string;
  unit_id: string | null;
  vendor_person_id: string | null;
};

type MaintenanceQueueTaskRow = Pick<MaintenanceTaskRow,
  "id" | "status" | "due_date" | "title" | "description" | "category" | "priority" | "property_id" | "unit_id"
>;

type PropertyRow = {
  code: string;
  id: string;
  name: string;
};

type UnitRow = {
  id: string;
  property_id: string;
  unit_number: string;
};

type PersonRow = {
  archived_at: string | null;
  display_name: string;
  id: string;
  organization_id: string;
};

type BranchRow = {
  code: string;
  id: string;
  name: string;
};

type StaffRoleRow = {
  person_id: string;
};

type MaintenanceMemberIdentityRow = {
  branch_id: string | null;
  person_id: string;
};

type MaintenanceVendorOptionRow = {
  id: string;
  label: string;
};

type DocumentRow = {
  category: string;
  file_name: string;
  id: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  task_id: string | null;
  uploaded_at: string;
  url?: string;
};

type ActivityRow = Parameters<typeof toRecentChange>[0];

type MaintenanceCostSubmissionRow = {
  review_reason: string | null;
  submission_id: string;
  status: string;
  submitted_at: string;
  task_id: string;
};

export async function getMaintenanceScreenData(
  organizationId: string,
  viewQuery: MaintenanceViewQuery = parseMaintenanceSearchParams({}),
  actor?: MaintenanceActor,
  capabilities: Pick<MaintenanceCapabilities, "canAssignCase"> = { canAssignCase: false },
  {
    includeQueueCounts = false,
    operationalTimezone = "Asia/Phnom_Penh",
  }: { includeQueueCounts?: boolean; operationalTimezone?: string } = {},
): Promise<MaintenanceScreenData> {
  return withFinancialReadContext(organizationId, async (context) => ({
    ...await loadMaintenanceScreenData(organizationId, viewQuery, actor, capabilities, { includeQueueCounts, operationalTimezone }),
    financialGeneration: context.generation,
  }));
}

async function loadMaintenanceScreenData(
  organizationId: string,
  viewQuery: MaintenanceViewQuery,
  actor: MaintenanceActor | undefined,
  capabilities: Pick<MaintenanceCapabilities, "canAssignCase">,
  { includeQueueCounts, operationalTimezone }: { includeQueueCounts: boolean; operationalTimezone: string },
): Promise<MaintenanceScreenData> {
  const supabase = await createSupabaseServerClient();
  const portfolio = viewQuery.query.trim() ? await loadPortfolioSearch(supabase, organizationId) : undefined;
  const now = new Date();
  const { today, currentTime } = getOperationalClock(now, operationalTimezone);
  const queueViewQuery: MaintenanceViewQuery = {
    ...viewQuery, page: 1, review: "all", status: "all", taskId: "all",
  };
  const needsQueueRows = includeQueueCounts && (
    viewQuery.review !== "all" || viewQuery.status !== "all" || viewQuery.taskId !== "all"
  );
  const [pagedTasks, summaryTaskRows, queueTaskRows] = await Promise.all([
    getPagedTaskRows(supabase, organizationId, viewQuery, today, currentTime, actor, portfolio),
    getSummaryTaskRows(
      supabase,
      organizationId,
      viewQuery,
      today,
      currentTime,
      actor,
      portfolio,
    ),
    needsQueueRows
      ? getSummaryTaskRows<MaintenanceQueueTaskRow>(supabase, organizationId, queueViewQuery, today, currentTime, actor, portfolio, queueTaskSelect)
      : Promise.resolve(undefined),
  ]);
  const referenceTaskRows = uniqueTaskRows([
    ...pagedTasks.rows,
    ...summaryTaskRows,
  ]);
  const isMember = actor?.workflowMode === "assigned";
  // A coordinator read surface does not grant assignment-directory authority.
  const loadAssignmentOptions = !isMember && capabilities.canAssignCase;
  const memberIdentities = !loadAssignmentOptions
    ? actor?.personId
      ? [{ branchId: actor.branchId, personId: actor.personId }]
      : []
    : await getMaintenanceMemberIdentities(supabase, organizationId);
  const [references, vendorOptions, taskLabels] = await Promise.all([
    getMaintenanceReferenceRows({
      additionalPersonIds: memberIdentities.map((identity) => identity.personId),
      organizationId,
      referencedOnly: Boolean(isMember),
      referenceTasks: referenceTaskRows,
      supabase,
      visiblePersonTasks: pagedTasks.rows,
    }),
    !loadAssignmentOptions
      ? Promise.resolve([] as MaintenanceVendorOption[])
      : getMaintenanceVendorOptions(supabase, organizationId),
    getMaintenanceTaskLabels(supabase, organizationId, referenceTaskRows.map((task) => task.id)),
  ]);
  const labelsByTaskId = new Map(taskLabels.map((labels) => [labels.task_id, labels]));
  const branchesById = indexById(references.branches);
  const propertiesById = indexById(references.properties);
  const unitsById = indexById(references.units);
  const peopleById = indexById(references.people);
  const resolvedActor = actor ?? {
    dataScope: "organization" as const,
    workflowMode: "coordinator" as const,
  };
  const eligibleVendorPersonIds = !loadAssignmentOptions
    ? undefined
    : new Set(vendorOptions.map((vendor) => vendor.id));
  const pageCases = pagedTasks.rows.map((task) =>
    toMaintenanceCase({
      actor: resolvedActor,
      activity: [],
      branchesById,
      documents: [],
      eligibleVendorPersonIds,
      memberIdentities,
      peopleById,
      propertiesById,
      labels: labelsByTaskId.get(task.id),
      currentTime,
      task,
      today,
      unitsById,
    }),
  );
  const summaryCases = summaryTaskRows.map((task) =>
    toMaintenanceCase({
      actor: resolvedActor,
      activity: [],
      branchesById,
      documents: [],
      eligibleVendorPersonIds,
      memberIdentities,
      peopleById,
      propertiesById,
      labels: labelsByTaskId.get(task.id),
      currentTime,
      task,
      today,
      unitsById,
    }),
  );
  const pageTaskIds = pageCases.map((maintenanceCase) => maintenanceCase.id);
  const [documentRows, activityRows, reopenRows, costSubmissionRows] =
    await Promise.all([
      getTaskDocuments(supabase, organizationId, pageTaskIds),
      getTaskActivity(supabase, organizationId, pageTaskIds),
      getTaskReopenActivity(supabase, organizationId, pageTaskIds),
      getTaskCostSubmissions(supabase, organizationId, pageTaskIds),
    ]);
  const documentsByTaskId = groupDocumentsByTaskId(documentRows);
  const resolvedActivity = await resolveRecentChangeTargets({
    logs: activityRows,
    organizationId,
    supabase: supabase as unknown as ActivityTargetQueryClient,
  });
  const resolvedActivityById = new Map(
    resolvedActivity.map((change) => [change.id, change]),
  );
  const activityByTaskId = groupActivityByTaskId(
    activityRows,
    resolvedActivityById,
  );
  const reopenInstructionByTaskId = getLatestReviewInstructionByTaskId(reopenRows);
  const costSubmissionByTaskId = getLatestCostSubmissionByTaskId(
    costSubmissionRows,
  );
  const costSubmissionHistoryByTaskId = groupCostSubmissionsByTaskId(
    costSubmissionRows,
  );
  const personOptions = references.people.map((person) => ({
    id: person.id,
    label: person.display_name,
  }));
  const activePersonIds = new Set(
    references.people
      .filter((person) => person.archived_at === null)
      .map((person) => person.id),
  );
  const staffPersonIds = new Set(
    references.staffRoles.map((role) => role.person_id),
  );
  const staffOptions = !loadAssignmentOptions
    ? []
    : memberIdentities.flatMap((identity) =>
        getExecutableMaintenanceAssigneeOptions({
          activePersonIds,
          branchId: identity.branchId,
          memberIdentities,
          people: personOptions,
          staffPersonIds,
        }).filter((option) => option.id === identity.personId),
      );
  const mutableOptions = scopeMaintenanceMutableOptions(resolvedActor, {
    branchOptions: toBranchOptions(references.branches),
    propertyOptions: toPropertyOptions(references.properties),
    staffOptions,
    unitOptions: toUnitOptions(references.units, propertiesById),
    vendorOptions,
  });

  return {
    cases: pageCases.map((maintenanceCase) => ({
      ...maintenanceCase,
      activity: activityByTaskId.get(maintenanceCase.id) ?? [],
      costSubmission: costSubmissionByTaskId.get(maintenanceCase.id),
      costSubmissionHistory:
        costSubmissionHistoryByTaskId.get(maintenanceCase.id) ?? [],
      documents: (documentsByTaskId.get(maintenanceCase.id) ?? []).map(
        toLinkedDocument,
      ),
      latestReviewInstruction: reopenInstructionByTaskId.get(maintenanceCase.id),
    })),
    pagination: pagedTasks.pagination,
    queueCounts: includeQueueCounts ? buildMaintenanceQueueCounts(queueTaskRows ?? summaryTaskRows, today) : undefined,
    ...mutableOptions,
    summary: buildMaintenanceSummary(summaryCases, viewQuery.month),
  };
}

export async function getMaintenanceCreateFormOptions(
  organizationId: string,
  actor: MaintenanceActor,
  capabilities: Pick<MaintenanceCapabilities, "canAssignCase">,
): Promise<Pick<
  MaintenanceScreenData,
  "branchOptions" | "propertyOptions" | "staffOptions" | "unitOptions" | "vendorOptions"
>> {
  if (actor.workflowMode === "assigned" || !capabilities.canAssignCase) {
    throw new Error("Maintenance creation options are unavailable.");
  }
  const supabase = await createSupabaseServerClient();
  const memberIdentities = await getMaintenanceMemberIdentities(supabase, organizationId);
  const [references, vendorOptions] = await Promise.all([
    getMaintenanceReferenceRows({
      additionalPersonIds: memberIdentities.map((identity) => identity.personId),
      organizationId,
      referencedOnly: false,
      referenceTasks: [],
      supabase,
      visiblePersonTasks: [],
    }),
    getMaintenanceVendorOptions(supabase, organizationId),
  ]);
  const activePersonIds = new Set(
    references.people
      .filter((person) => person.archived_at === null)
      .map((person) => person.id),
  );
  const staffPersonIds = new Set(references.staffRoles.map((role) => role.person_id));
  const people = references.people.map((person) => ({
    id: person.id, label: person.display_name,
  }));
  return {
    branchOptions: toBranchOptions(references.branches),
    propertyOptions: toPropertyOptions(references.properties),
    staffOptions: memberIdentities.flatMap((identity) =>
      getExecutableMaintenanceAssigneeOptions({
        activePersonIds,
        branchId: identity.branchId,
        memberIdentities,
        people,
        staffPersonIds,
      }).filter((option) => option.id === identity.personId),
    ),
    unitOptions: toUnitOptions(references.units, indexById(references.properties)),
    vendorOptions,
  };
}

export function scopeMaintenanceMutableOptions(
  actor: MaintenanceActor,
  options: Pick<
    MaintenanceScreenData,
    "branchOptions" | "propertyOptions" | "staffOptions" | "unitOptions" | "vendorOptions"
  >,
) {
  if (actor.workflowMode !== "assigned") {
    return options;
  }

  return {
    branchOptions: [],
    propertyOptions: [],
    staffOptions: [],
    unitOptions: [],
    vendorOptions: [],
  };
}

export async function getMaintenanceReminderNotifications(
  organizationId: string,
  actor?: MaintenanceActor,
): Promise<MaintenanceReminderNotification[]> {
  if (actor?.workflowMode === "assigned" && !actor.personId) {
    return [];
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_maintenance_notification_feed", {
    p_limit: 20,
    p_organization_id: organizationId,
  });

  if (error) {
    throw new Error(`Could not load maintenance notifications: ${error.message}`);
  }

  return ((data ?? []) as Array<{
    event_type: string;
    href: string;
    id: string;
    scheduled_for: string;
    title: string;
  }>).map((item) => ({
    deliveredAt: item.scheduled_for,
    eventType: item.event_type,
    href: item.href,
    id: item.id,
    title: item.title,
  }));
}

export function maintenanceMatchesReview(
  maintenanceCase: MaintenanceCase,
  review: MaintenanceReviewFilter,
) {
  if (review === "open") {
    return maintenanceCase.isOpen;
  }

  if (review === "overdue") {
    return maintenanceCase.isOverdue;
  }

  if (review === "scheduled") {
    return (
      maintenanceCase.isOpen &&
      (Boolean(maintenanceCase.dueDate) || Boolean(maintenanceCase.reminderDate))
    );
  }

  if (review === "upcoming") {
    return maintenanceCase.isUpcoming;
  }

  if (review === "reminders") {
    return maintenanceCase.isReminderDue;
  }

  if (review === "work_orders") {
    return true;
  }

  if (review === "inspections") {
    const inspectionText = [
      maintenanceCase.category,
      maintenanceCase.title,
      maintenanceCase.description,
    ]
      .join(" ")
      .toLowerCase();

    return inspectionText.includes("inspection") || inspectionText.includes("inspect");
  }

  if (review === "high_priority") {
    return maintenanceCase.isHighPriority;
  }

  if (review === "high_cost") {
    return maintenanceCase.isHighCost;
  }

  if (review === "recurring") {
    return maintenanceCase.recurrenceFrequency !== "none";
  }

  if (review === "review_completion") {
    return maintenanceCase.status === "ready_for_review";
  }

  if (review === "completed") {
    return maintenanceCase.status === "completed";
  }

  return true;
}

export function buildMaintenanceSummary(
  cases: MaintenanceCase[],
  month: string,
): MaintenanceSummary {
  const monthCases = cases.filter((maintenanceCase) =>
    getMaintenanceMonthDate(maintenanceCase).startsWith(month),
  );
  const openCases = cases.filter((maintenanceCase) => maintenanceCase.isOpen);
  const categoryStats = buildCategoryStats(monthCases);

  return {
    actualCostDisplay: formatMoneyDisplay(
      cases.reduce((total, maintenanceCase) => total + getActualCostAmount(maintenanceCase), 0),
      "USD",
    ),
    blocked: cases.filter((maintenanceCase) => maintenanceCase.isBlocked).length,
    categoryStats,
    completed: cases.filter((maintenanceCase) => maintenanceCase.status === "completed").length,
    estimateCostDisplay: formatMoneyDisplay(
      cases.reduce((total, maintenanceCase) => total + getEstimateCostAmount(maintenanceCase), 0),
      "USD",
    ),
    highCost: cases.filter((maintenanceCase) => maintenanceCase.isHighCost).length,
    highPriority: cases.filter((maintenanceCase) => maintenanceCase.isHighPriority).length,
    inProgress: cases.filter((maintenanceCase) => maintenanceCase.status === "in_progress").length,
    open: openCases.length,
    overdue: cases.filter((maintenanceCase) => maintenanceCase.isOverdue).length,
    pending: cases.filter((maintenanceCase) => maintenanceCase.status === "pending").length,
    propertyStats: buildPropertyStats(cases),
    recurring: cases.filter((maintenanceCase) => maintenanceCase.recurrenceFrequency !== "none").length,
    readyForReview: cases.filter(
      (maintenanceCase) => maintenanceCase.status === "ready_for_review",
    ).length,
    reminderDue: cases.filter((maintenanceCase) => maintenanceCase.isReminderDue).length,
    repeatedIssues: buildRepeatedIssues(cases),
    scheduled: cases.filter((maintenanceCase) => maintenanceCase.status === "scheduled").length,
    total: cases.length,
    upcoming: cases.filter((maintenanceCase) => isUpcomingCase(maintenanceCase)).length,
    unitStats: buildUnitStats(cases),
  };
}

function buildMaintenanceQueueCounts(
  tasks: Array<Pick<MaintenanceTaskRow, "due_date" | "status">>,
  today: string,
): MaintenanceQueueCounts {
  const facts = tasks.map(task => getMaintenanceTaskFacts({
    dueDate: task.due_date, priority: "normal", status: task.status,
  }, today));
  return {
    completed: facts.filter(task => task.status === "completed").length,
    open: facts.filter(task => task.isOpen).length,
    overdue: facts.filter(task => task.isOverdue).length,
    readyForReview: facts.filter(task => task.status === "ready_for_review").length,
    total: facts.length,
    upcoming: facts.filter(task => task.progressState === "upcoming" || task.progressState === "due_today").length,
  };
}

async function getPagedTaskRows(
  supabase: SupabaseServerClient,
  organizationId: string,
  viewQuery: MaintenanceViewQuery,
  today: string,
  currentTime: string,
  actor?: MaintenanceActor,
  portfolio?: PortfolioSearch,
) {
  let result = await buildTasksQuery(
    supabase,
    organizationId,
    viewQuery,
    today,
    currentTime,
    actor,
    portfolio,
  ).range(getPageStart(viewQuery.page, viewQuery.pageSize), getPageEnd(viewQuery.page, viewQuery.pageSize));

  if (result.error) {
    throw new Error(`Could not load maintenance cases: ${result.error.message}`);
  }

  let pagination = buildMaintenancePagination({
    page: viewQuery.page,
    pageSize: viewQuery.pageSize,
    totalCount: result.count ?? 0,
  });

  if (pagination.page !== viewQuery.page) {
    result = await buildTasksQuery(
      supabase,
      organizationId,
      { ...viewQuery, page: pagination.page },
      today,
      currentTime,
      actor,
      portfolio,
    ).range(
      getPageStart(pagination.page, pagination.pageSize),
      getPageEnd(pagination.page, pagination.pageSize),
    );

    if (result.error) {
      throw new Error(`Could not load maintenance cases: ${result.error.message}`);
    }

    pagination = {
      ...pagination,
      totalCount: result.count ?? pagination.totalCount,
    };
  }

  return {
    pagination,
    rows: (result.data ?? []) as MaintenanceTaskRow[],
  };
}

async function getSummaryTaskRows<Row extends MaintenanceTaskRow | MaintenanceQueueTaskRow = MaintenanceTaskRow>(
  supabase: SupabaseServerClient,
  organizationId: string,
  viewQuery: MaintenanceViewQuery,
  today: string,
  currentTime: string,
  actor?: MaintenanceActor,
  portfolio?: PortfolioSearch,
  projection: MaintenanceTaskProjection = taskSelect,
) {
  if (needsBoundedSearch(taskSearchGroups(viewQuery, portfolio))) {
    const result = await buildTasksQuery(supabase, organizationId, viewQuery, today, currentTime, actor, portfolio, projection).range(0, Number.MAX_SAFE_INTEGER);
    if (result.error) throw new Error(`Could not load maintenance summary: ${result.error.message}`);
    return (result.data ?? []) as Row[];
  }
  const rows: Row[] = [];
  let from = 0;
  let totalCount: number | null = null;

  do {
    const result = await buildTasksQuery(
      supabase,
      organizationId,
      viewQuery,
      today,
      currentTime,
      actor,
      portfolio,
      projection,
    ).range(from, from + MAINTENANCE_QUERY_BATCH_SIZE - 1);

    if (result.error) {
      throw new Error(`Could not load maintenance summary: ${result.error.message}`);
    }

    totalCount = result.count ?? totalCount;
    const batch = (result.data ?? []) as Row[];
    rows.push(...batch);

    if (batch.length < MAINTENANCE_QUERY_BATCH_SIZE) {
      break;
    }

    from += MAINTENANCE_QUERY_BATCH_SIZE;
  } while (totalCount === null || rows.length < totalCount);

  return rows;
}

function buildTasksQuery(
  supabase: SupabaseServerClient,
  organizationId: string,
  viewQuery: MaintenanceViewQuery,
  today: string,
  currentTime: string,
  actor?: MaintenanceActor,
  portfolio?: PortfolioSearch,
  projection: MaintenanceTaskProjection = taskSelect,
) {
  const groups = taskSearchGroups(viewQuery, portfolio);
  return { range: (from: number, to: number) => readBoundedSearch<Awaited<MaintenanceTaskQuery>>(groups, (start, end, filters) =>
    buildFilteredTasksQuery(supabase, organizationId, viewQuery, today, currentTime, actor, filters, projection).order("id").range(start, end), from, to) };
}

function taskSearchGroups(viewQuery: MaintenanceViewQuery, portfolio?: PortfolioSearch) {
  return viewQuery.taskId === "all" ? portfolio?.groups(viewQuery.query, ["title", "description", "category", "status", "priority"]) ?? [] : [];
}

function buildFilteredTasksQuery(
  supabase: SupabaseServerClient,
  organizationId: string,
  viewQuery: MaintenanceViewQuery,
  today: string,
  currentTime: string,
  actor: MaintenanceActor | undefined,
  filters: string[],
  projection: MaintenanceTaskProjection,
) {
  let query = createBaseTaskQuery(supabase, organizationId, projection);

  query = applyActorTaskScope(query, actor);

  if (viewQuery.archiveState === "active") {
    query = query.is("archived_at", null);
  } else if (viewQuery.archiveState === "archived") {
    query = query.not("archived_at", "is", null);
  }

  if (viewQuery.taskId !== "all") {
    query = query.eq("id", viewQuery.taskId);
  } else if (viewQuery.propertyId !== "all") {
    query = query.eq("property_id", viewQuery.propertyId);
  }

  if (viewQuery.taskId === "all" && viewQuery.unitId !== "all") {
    query = query.eq("unit_id", viewQuery.unitId);
  }

  if (viewQuery.taskId !== "all") {
    return applyTaskSort(query, viewQuery.sort);
  }

  if (viewQuery.priority !== "all") {
    query = query.eq("priority", viewQuery.priority);
  }

  if (viewQuery.status !== "all") {
    query = query.eq("status", viewQuery.status);
  }

  query = applyReviewFilter(query, viewQuery, today, currentTime);
  for (const group of filters) query = query.or(group);

  return applyTaskSort(query, viewQuery.sort);
}

function createBaseTaskQuery(
  supabase: SupabaseServerClient,
  organizationId: string,
  projection: MaintenanceTaskProjection = taskSelect,
) {
  const table = supabase.from("tasks");
  return (projection === queueTaskSelect
    ? table.select(queueTaskSelect, { count: "exact" })
    : table.select(taskSelect, { count: "exact" }))
    .eq("organization_id", organizationId);
}

function applyReviewFilter(
  query: MaintenanceTaskQuery,
  viewQuery: MaintenanceViewQuery,
  today: string,
  currentTime: string,
) {
  if (viewQuery.review === "all" || viewQuery.review === "work_orders") {
    return query;
  }

  if (viewQuery.review === "open") {
    return query.in("status", [...OPERATIONAL_OPEN_MAINTENANCE_STATUSES]);
  }

  if (viewQuery.review === "overdue") {
    return query.in("status", [...OPERATIONAL_OPEN_MAINTENANCE_STATUSES]).lt("due_date", today);
  }

  if (viewQuery.review === "scheduled") {
    return query
      .in("status", [...OPERATIONAL_OPEN_MAINTENANCE_STATUSES])
      .or("due_date.not.is.null,reminder_date.not.is.null");
  }

  if (viewQuery.review === "upcoming") {
    return query
      .in("status", [...OPERATIONAL_OPEN_MAINTENANCE_STATUSES])
      .gte("due_date", today)
      .lte("due_date", addDaysIso(today, MAINTENANCE_UPCOMING_WINDOW_DAYS));
  }

  if (viewQuery.review === "reminders") {
    return query
      .in("status", [...REMINDER_ACTIONABLE_MAINTENANCE_STATUSES])
      .not("reminder_date", "is", null)
      .or(
        `reminder_date.lt.${today},and(reminder_date.eq.${today},or(reminder_time.is.null,reminder_time.lte.${currentTime}))`,
      );
  }

  if (viewQuery.review === "inspections") {
    return query.or(
      "category.ilike.%inspect%,title.ilike.%inspect%,description.ilike.%inspect%",
    );
  }

  if (viewQuery.review === "high_priority") {
    return query.in("priority", ["high", "urgent"]);
  }

  if (viewQuery.review === "high_cost") {
    return query.or(
      `actual_cost_amount.gte.${HIGH_COST_AMOUNT},cost_estimate_amount.gte.${HIGH_COST_AMOUNT}`,
    );
  }

  if (viewQuery.review === "recurring") {
    return query.neq("recurrence_frequency", "none");
  }

  if (viewQuery.review === "review_completion") {
    return query.eq("status", "ready_for_review");
  }

  if (viewQuery.review === "completed") {
    return query.eq("status", "completed");
  }

  return query;
}

function applyTaskSort(
  query: MaintenanceTaskQuery,
  sort: MaintenanceViewQuery["sort"],
) {
  if (sort === "created_desc") {
    return query.order("created_at", { ascending: false });
  }

  if (sort === "cost_desc") {
    return query
      .order("actual_cost_amount", { ascending: false, nullsFirst: false })
      .order("cost_estimate_amount", { ascending: false, nullsFirst: false })
      .order("due_date", { ascending: true, nullsFirst: false });
  }

  if (sort === "priority_desc") {
    return query
      .order("priority", { ascending: false })
      .order("due_date", { ascending: true, nullsFirst: false });
  }

  return query
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("due_time", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });
}

function getPageStart(page: number, pageSize: number) {
  return (Math.max(page, 1) - 1) * pageSize;
}

function getPageEnd(page: number, pageSize: number) {
  return getPageStart(page, pageSize) + pageSize - 1;
}

function addDaysIso(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function applyActorTaskScope<T extends { eq: (column: string, value: string) => T }>(
  query: T,
  actor?: MaintenanceActor,
) {
  if (actor?.dataScope === "assigned") {
    const assignedQuery = actor.personId
      ? query.eq("assignee_person_id", actor.personId)
      : query.eq("assignee_person_id", "00000000-0000-0000-0000-000000000000");
    return actor.branchId
      ? assignedQuery.eq("branch_id", actor.branchId)
      : assignedQuery.eq("branch_id", "00000000-0000-0000-0000-000000000000");
  }

  if (actor?.dataScope === "branch") {
    return actor.branchId
      ? query.eq("branch_id", actor.branchId)
      : query.eq("branch_id", "00000000-0000-0000-0000-000000000000");
  }

  return query;
}

async function getMaintenanceTaskLabels(
  supabase: SupabaseServerClient,
  organizationId: string,
  taskIds: string[],
) {
  const labels: MaintenanceTaskLabels[] = [];
  for (let start = 0; start < taskIds.length; start += MAINTENANCE_QUERY_BATCH_SIZE) {
    const result = await supabase.rpc("get_maintenance_task_labels", {
      p_organization_id: organizationId,
      p_task_ids: taskIds.slice(start, start + MAINTENANCE_QUERY_BATCH_SIZE),
    });
    if (result.error) {
      throw new Error(`Could not load maintenance task labels: ${result.error.message}`);
    }
    labels.push(...(result.data ?? []));
  }
  return labels;
}

async function getMaintenanceReferenceRows({
  additionalPersonIds = [],
  organizationId,
  referencedOnly,
  referenceTasks,
  supabase,
  visiblePersonTasks,
}: {
  additionalPersonIds?: string[];
  organizationId: string;
  referencedOnly: boolean;
  referenceTasks: MaintenanceTaskRow[];
  supabase: SupabaseServerClient;
  visiblePersonTasks: MaintenanceTaskRow[];
}) {
  const branchIds = uniqueDefined(referenceTasks.map((task) => task.branch_id));
  const propertyIds = uniqueDefined(referenceTasks.map((task) => task.property_id));
  const unitIds = uniqueDefined(referenceTasks.map((task) => task.unit_id));
  const personIds = uniqueDefined(
    [
      ...visiblePersonTasks.flatMap((task) => [
        task.assignee_person_id,
        task.vendor_person_id,
      ]),
      ...additionalPersonIds,
    ],
  );
  const staffPersonIds = uniqueDefined(additionalPersonIds);

  const branchesPromise = referencedOnly && branchIds.length === 0
    ? Promise.resolve({ data: [] as BranchRow[], error: null })
    : (() => {
        let query = supabase
          .from("organization_branches")
          .select(branchSelect)
          .eq("organization_id", organizationId)
          .is("archived_at", null)
          .eq("status", "active")
          .order("name", { ascending: true });
        if (referencedOnly) query = query.in("id", branchIds);
        return query;
      })();
  const propertiesPromise = referencedOnly && propertyIds.length === 0
    ? Promise.resolve({ data: [] as PropertyRow[], error: null })
    : (() => {
        let query = supabase
          .from("properties")
          .select(propertySelect)
          .eq("organization_id", organizationId)
          .is("archived_at", null)
          .order("code", { ascending: true });
        if (referencedOnly) query = query.in("id", propertyIds);
        return query;
      })();
  const unitsPromise = referencedOnly && unitIds.length === 0
    ? Promise.resolve({ data: [] as UnitRow[], error: null })
    : (() => {
        let query = supabase
          .from("units")
          .select(unitSelect)
          .eq("organization_id", organizationId)
          .is("archived_at", null)
          .order("unit_number", { ascending: true });
        if (referencedOnly) query = query.in("id", unitIds);
        return query;
      })();
  const peoplePromise = personIds.length === 0
    ? Promise.resolve({ data: [] as PersonRow[], error: null })
    : Promise.all(
        chunkReferenceIds(personIds).map((personIdBatch) =>
          supabase
            .from("people")
            .select(personSelect)
            .eq("organization_id", organizationId)
            .in("id", personIdBatch)
            .order("display_name", { ascending: true }),
        ),
      ).then((results) => ({
        data: results.flatMap((result) => (result.data ?? []) as PersonRow[]),
        error: results.find((result) => result.error)?.error ?? null,
      }));
  const staffRolesPromise = referencedOnly || staffPersonIds.length === 0
    ? Promise.resolve({ data: [] as StaffRoleRow[], error: null })
    : Promise.all(
        chunkReferenceIds(staffPersonIds).map((staffPersonIdBatch) =>
          supabase
            .from("person_roles")
            .select(staffRoleSelect)
            .eq("organization_id", organizationId)
            .eq("role", "staff")
            .eq("status", "active")
            .is("archived_at", null)
            .in("person_id", staffPersonIdBatch),
        ),
      ).then((results) => ({
        data: results.flatMap((result) => (result.data ?? []) as StaffRoleRow[]),
        error: results.find((result) => result.error)?.error ?? null,
      }));
  const [branchesResult, propertiesResult, unitsResult, peopleResult, staffRolesResult] =
    await Promise.all([
      branchesPromise,
      propertiesPromise,
      unitsPromise,
      peoplePromise,
      staffRolesPromise,
    ]);

  if (branchesResult.error) {
    throw new Error(`Could not load maintenance branches: ${branchesResult.error.message}`);
  }
  if (propertiesResult.error) {
    throw new Error(`Could not load maintenance properties: ${propertiesResult.error.message}`);
  }
  if (unitsResult.error) {
    throw new Error(`Could not load maintenance units: ${unitsResult.error.message}`);
  }
  if (peopleResult.error) {
    throw new Error(`Could not load maintenance people: ${peopleResult.error.message}`);
  }
  if (staffRolesResult.error) {
    throw new Error(`Could not load maintenance staff roles: ${staffRolesResult.error.message}`);
  }

  return {
    branches: (branchesResult.data ?? []) as BranchRow[],
    people: (peopleResult.data ?? []) as PersonRow[],
    properties: (propertiesResult.data ?? []) as PropertyRow[],
    staffRoles: (staffRolesResult.data ?? []) as StaffRoleRow[],
    units: (unitsResult.data ?? []) as UnitRow[],
  };
}

async function getMaintenanceMemberIdentities(
  supabase: SupabaseServerClient,
  organizationId: string,
): Promise<MaintenanceMemberIdentity[]> {
  const result = await supabase.rpc("get_maintenance_execution_members", {
    p_organization_id: organizationId,
  });

  if (result.error) {
    throw new Error(`Could not load executable maintenance members: ${result.error.message}`);
  }

  return ((result.data ?? []) as MaintenanceMemberIdentityRow[]).map((identity) => ({
    branchId: identity.branch_id ?? undefined,
    personId: identity.person_id,
  }));
}

async function getMaintenanceVendorOptions(
  supabase: SupabaseServerClient,
  organizationId: string,
): Promise<MaintenanceVendorOption[]> {
  const result = await supabase.rpc("get_maintenance_vendor_options", {
    p_organization_id: organizationId,
  });

  if (result.error) {
    throw new Error(`Could not load maintenance vendor options: ${result.error.message}`);
  }

  return ((result.data ?? []) as MaintenanceVendorOptionRow[]).map((vendor) => ({
    id: vendor.id,
    label: vendor.label,
  }));
}

async function getTaskDocuments(
  supabase: SupabaseServerClient,
  organizationId: string,
  taskIds: string[],
): Promise<DocumentRow[]> {
  if (taskIds.length === 0) {
    return [];
  }

  const result = await supabase.rpc("get_maintenance_task_documents", {
    p_organization_id: organizationId,
    p_task_ids: taskIds,
  });

  if (result.error) {
    throw new Error(`Could not load maintenance documents: ${result.error.message}`);
  }

  return addDocumentDownloadUrls(result.data ?? []);
}

async function getTaskCostSubmissions(
  supabase: SupabaseServerClient,
  organizationId: string,
  taskIds: string[],
): Promise<MaintenanceCostSubmissionRow[]> {
  if (taskIds.length === 0) {
    return [];
  }

  const result = await supabase
    .rpc("get_maintenance_cost_status_history", {
      p_organization_id: organizationId,
      p_task_ids: taskIds,
    });

  if (result.error) {
    throw new Error(
      `Could not load maintenance cost status: ${result.error.message}`,
    );
  }

  return result.data ?? [];
}

async function getTaskActivity(
  supabase: SupabaseServerClient,
  organizationId: string,
  taskIds: string[],
): Promise<ActivityRow[]> {
  if (taskIds.length === 0) {
    return [];
  }

  const result = await supabase
    .from("activity_logs")
    .select("id, entity_type, entity_id, action, previous_values, new_values, created_at")
    .eq("organization_id", organizationId)
    .eq("entity_type", "task")
    .in("entity_id", taskIds)
    .order("created_at", { ascending: false })
    .limit(180);

  if (result.error) {
    throw new Error(`Could not load maintenance activity: ${result.error.message}`);
  }

  return result.data ?? [];
}

async function getTaskReopenActivity(
  supabase: SupabaseServerClient,
  organizationId: string,
  taskIds: string[],
): Promise<ActivityRow[]> {
  if (taskIds.length === 0) {
    return [];
  }

  const result = await supabase
    .from("activity_logs")
    .select("id, entity_type, entity_id, action, previous_values, new_values, created_at")
    .eq("organization_id", organizationId)
    .eq("entity_type", "task")
    .eq("action", "maintenance_task_completion_reopened")
    .in("entity_id", taskIds)
    .order("created_at", { ascending: false });

  if (result.error) {
    throw new Error(`Could not load maintenance reopen instructions: ${result.error.message}`);
  }

  return result.data ?? [];
}

function addDocumentDownloadUrls(rows: DocumentRow[]) {
  if (rows.length === 0) {
    return [];
  }

  return rows.map((row) => ({
    ...row,
    url: documentDownloadUrl(row.id),
  }));
}

function toMaintenanceCase({
  actor,
  activity,
  branchesById,
  currentTime,
  documents,
  eligibleVendorPersonIds,
  memberIdentities,
  peopleById,
  propertiesById,
  labels,
  task,
  today,
  unitsById,
}: {
  actor: MaintenanceActor;
  activity: ReturnType<typeof toRecentChange>[];
  branchesById: Map<string, BranchRow>;
  currentTime: string;
  documents: DocumentRow[];
  eligibleVendorPersonIds?: Set<string>;
  memberIdentities: MaintenanceMemberIdentity[];
  peopleById: Map<string, PersonRow>;
  propertiesById: Map<string, PropertyRow>;
  labels?: MaintenanceTaskLabels;
  task: MaintenanceTaskRow;
  today: string;
  unitsById: Map<string, UnitRow>;
}): MaintenanceCase {
  const property = propertiesById.get(task.property_id);
  const unit = task.unit_id ? unitsById.get(task.unit_id) : undefined;
  const branch = task.branch_id ? branchesById.get(task.branch_id) : undefined;
  const assignee = task.assignee_person_id
    ? peopleById.get(task.assignee_person_id)
    : undefined;
  const vendor = task.vendor_person_id ? peopleById.get(task.vendor_person_id) : undefined;
  const vendorIsHistorical = Boolean(
    task.vendor_person_id &&
      eligibleVendorPersonIds &&
      !eligibleVendorPersonIds.has(task.vendor_person_id),
  );
  const vendorLabel = task.vendor_person_id
    ? vendor?.display_name ?? "Historical vendor"
    : "No vendor";
  const facts = getMaintenanceTaskFacts(
    {
      dueDate: task.due_date,
      priority: task.priority,
      status: task.status,
    },
    today,
  );
  const { priority, progressState, status } = facts;
  const recurrenceFrequency = normalizeRecurrence(task.recurrence_frequency);
  const checklist = parseMaintenanceChecklistValue(task.checklist);
  const actualCostDisplay =
    task.actual_cost_amount !== null && task.actual_cost_currency
      ? formatMoneyDisplay(task.actual_cost_amount, task.actual_cost_currency)
      : undefined;
  const costEstimateDisplay =
    task.cost_estimate_amount !== null && task.cost_estimate_currency
      ? formatMoneyDisplay(task.cost_estimate_amount, task.cost_estimate_currency)
      : undefined;
  const maintenanceCase = {
    activity,
    actualCostAmount: task.actual_cost_amount ?? 0,
    actualCostDate: task.actual_cost_date ?? undefined,
    actualCostDocumentId: task.actual_cost_document_id ?? undefined,
    actualCostDisplay,
    actualCostLabel:
      task.actual_cost_amount !== null && task.actual_cost_currency
        ? formatMoney(task.actual_cost_amount, task.actual_cost_currency)
        : "No actual cost",
    actualCostReference: task.actual_cost_reference ?? undefined,
    archivedAt: task.archived_at ?? undefined,
    assigneeLabel: labels?.assignee_label ?? assignee?.display_name ?? "Unassigned",
    assigneePersonId: task.assignee_person_id ?? undefined,
    branchId: task.branch_id ?? undefined,
    branchLabel: branch ? `${branch.code} - ${branch.name}` : "No branch",
    blockedReason: task.blocked_reason ?? undefined,
    category: task.category,
    checklist,
    checklistDoneCount: checklist.filter((item) => item.completed).length,
    checklistTotalCount: checklist.length,
    costEstimateAmount: task.cost_estimate_amount ?? 0,
    costEstimateDisplay,
    costEstimateLabel:
      task.cost_estimate_amount !== null && task.cost_estimate_currency
        ? formatMoney(task.cost_estimate_amount, task.cost_estimate_currency)
        : "No estimate",
    createdAt: task.created_at,
    description: task.description ?? "",
    documents: documents.map(toLinkedDocument),
    dueDate: task.due_date ?? undefined,
    dueLabel: formatDateTimeLabel(task.due_date, task.due_time, "No due date"),
    dueTime: normalizeTime(task.due_time),
    executionMode: getMaintenanceExecutionMode(
      {
        assigneePersonId: task.assignee_person_id ?? undefined,
        branchId: task.branch_id ?? undefined,
      },
      memberIdentities,
    ),
    formValues: {
      actualCostAmount: task.actual_cost_amount,
      assigneePersonId: task.assignee_person_id,
      branchId: task.branch_id,
      category: task.category,
      checklistText: formatMaintenanceChecklistText(checklist),
      costEstimateAmount: task.cost_estimate_amount,
      description: task.description,
      dueDate: task.due_date,
      dueTime: normalizeTime(task.due_time),
      priority,
      propertyId: task.property_id,
      recurrenceFrequency,
      reminderDate: task.reminder_date,
      reminderTime: normalizeTime(task.reminder_time),
      status,
      title: task.title,
      unitId: task.unit_id,
      vendorPersonId: task.vendor_person_id,
    },
    hrefs: buildMaintenanceHrefs(task, actor),
    id: task.id,
    isArchived: Boolean(task.archived_at),
    isBlocked: facts.isBlocked,
    isHighCost: getRawCaseCost(task) >= HIGH_COST_AMOUNT,
    isHighPriority: facts.isHighPriority,
    isOpen: facts.isOpen,
    isOverdue: facts.isOverdue,
    isReminderDue: isReminderDue(task, today, currentTime),
    isUpcoming:
      progressState === "upcoming" ||
      progressState === "due_today",
    priority,
    priorityLabel: formatStoredLabel(priority),
    priorityTone: getPriorityTone(priority),
    progressLabel: formatProgressState(progressState),
    progressState,
    progressTone: getProgressTone(progressState),
    propertyId: task.property_id,
    propertyLabel: labels?.property_label ?? (property ? `${property.code} - ${property.name}` : "Unknown property"),
    recurrenceFrequency,
    recurrenceLabel: formatRecurrence(recurrenceFrequency),
    reminderDate: task.reminder_date ?? undefined,
    reminderLabel: formatDateTimeLabel(
      task.reminder_date,
      task.reminder_time,
      "No reminder",
    ),
    reminderTime: normalizeTime(task.reminder_time),
    requestId: task.tenant_request_id,
    status,
    statusLabel: status === "ready_for_review" ? "Waiting for manager check" : status === "blocked" ? "On hold" : formatStoredLabel(status),
    statusTone: getStatusTone(status),
    timelineEventId: task.timeline_event_id ?? undefined,
    title: task.title,
    unitId: task.unit_id ?? undefined,
    unitLabel: unit ? `Unit ${unit.unit_number}` : "No specific unit",
    vendorLabel: vendorIsHistorical
      ? `${vendorLabel} (historical/inactive)`
      : vendorLabel,
    vendorPersonId: task.vendor_person_id ?? undefined,
  } satisfies MaintenanceCase;

  return maintenanceCase;
}

function toLinkedDocument(document: DocumentRow): MaintenanceLinkedDocument {
  return {
    category: document.category,
    fileName: document.file_name,
    href: `/documents?archiveState=all&documentId=${document.id}`,
    id: document.id,
    mimeType: document.mime_type,
    sizeBytes: document.size_bytes,
    uploadedAt: document.uploaded_at,
    url: document.url,
  };
}

export function filterMaintenanceCases(
  cases: MaintenanceCase[],
  viewQuery: MaintenanceViewQuery,
) {
  if (viewQuery.taskId !== "all") {
    return cases.filter((maintenanceCase) => maintenanceCase.id === viewQuery.taskId);
  }

  const tokens = viewQuery.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return cases.filter((maintenanceCase) => {
    const haystack = [
      maintenanceCase.title,
      maintenanceCase.description,
      maintenanceCase.category,
      maintenanceCase.propertyLabel,
      maintenanceCase.unitLabel,
      maintenanceCase.vendorLabel,
      maintenanceCase.statusLabel,
      maintenanceCase.priorityLabel,
    ]
      .join(" ")
      .toLowerCase();

    return (
      tokens.every((token) => haystack.includes(token)) &&
      maintenanceMatchesReview(maintenanceCase, viewQuery.review) &&
      (viewQuery.propertyId === "all" ||
        maintenanceCase.propertyId === viewQuery.propertyId) &&
      (viewQuery.unitId === "all" || maintenanceCase.unitId === viewQuery.unitId) &&
      (viewQuery.status === "all" || maintenanceCase.status === viewQuery.status) &&
      (viewQuery.priority === "all" ||
        maintenanceCase.priority === viewQuery.priority) &&
      (viewQuery.review !== "upcoming" || isUpcomingCase(maintenanceCase))
    );
  });
}

function buildCategoryStats(cases: MaintenanceCase[]): MaintenanceCategoryStat[] {
  const counts = new Map<string, number>();

  for (const maintenanceCase of cases) {
    counts.set(maintenanceCase.category, (counts.get(maintenanceCase.category) ?? 0) + 1);
  }

  const total = cases.length || 1;

  return Array.from(counts.entries())
    .map(([category, caseCount]) => ({
      caseCount,
      category,
      percentLabel: `${Math.round((caseCount / total) * 100)}%`,
    }))
    .toSorted(
      (first, second) =>
        second.caseCount - first.caseCount ||
        first.category.localeCompare(second.category),
    )
    .slice(0, 6);
}

function buildPropertyStats(cases: MaintenanceCase[]): MaintenancePropertyStat[] {
  const grouped = new Map<string, MaintenancePropertyStat>();

  for (const maintenanceCase of cases) {
    const stat =
      grouped.get(maintenanceCase.propertyId) ??
      {
        completed: 0,
        inProgress: 0,
        open: 0,
        overdue: 0,
        pending: 0,
        propertyId: maintenanceCase.propertyId,
        propertyLabel: maintenanceCase.propertyLabel,
      };

    if (maintenanceCase.isOpen) {
      stat.open += 1;
    }

    if (maintenanceCase.status === "completed") {
      stat.completed += 1;
    }

    if (maintenanceCase.status === "in_progress") {
      stat.inProgress += 1;
    }

    if (maintenanceCase.status === "pending") {
      stat.pending += 1;
    }

    if (maintenanceCase.isOverdue) {
      stat.overdue += 1;
    }

    grouped.set(maintenanceCase.propertyId, stat);
  }

  return Array.from(grouped.values())
    .toSorted(
      (first, second) =>
        second.open - first.open ||
        second.overdue - first.overdue ||
        first.propertyLabel.localeCompare(second.propertyLabel),
    )
    .slice(0, 8);
}

function buildUnitStats(cases: MaintenanceCase[]): MaintenanceUnitStat[] {
  const grouped = new Map<string, MaintenanceUnitStat>();

  for (const maintenanceCase of cases) {
    if (!maintenanceCase.unitId) {
      continue;
    }

    const stat =
      grouped.get(maintenanceCase.unitId) ??
      {
        completed: 0,
        inProgress: 0,
        open: 0,
        overdue: 0,
        pending: 0,
        propertyId: maintenanceCase.propertyId,
        unitId: maintenanceCase.unitId,
        unitLabel: maintenanceCase.unitLabel,
      };

    if (maintenanceCase.isOpen) {
      stat.open += 1;
    }

    if (maintenanceCase.status === "completed") {
      stat.completed += 1;
    }

    if (maintenanceCase.status === "in_progress") {
      stat.inProgress += 1;
    }

    if (maintenanceCase.status === "pending") {
      stat.pending += 1;
    }

    if (maintenanceCase.isOverdue) {
      stat.overdue += 1;
    }

    grouped.set(maintenanceCase.unitId, stat);
  }

  return Array.from(grouped.values())
    .toSorted(
      (first, second) =>
        second.open - first.open ||
        second.overdue - first.overdue ||
        first.unitLabel.localeCompare(second.unitLabel),
    )
    .slice(0, 8);
}

function buildRepeatedIssues(cases: MaintenanceCase[]): MaintenanceRepeatedIssue[] {
  const grouped = new Map<string, MaintenanceCase[]>();

  for (const maintenanceCase of cases) {
    const propertyKey = [
      "property",
      maintenanceCase.propertyId,
      maintenanceCase.category.toLowerCase(),
    ].join(":");
    const unitKey = [
      "unit",
      maintenanceCase.propertyId,
      maintenanceCase.unitId ?? "property",
      maintenanceCase.category.toLowerCase(),
    ].join(":");

    for (const key of [propertyKey, unitKey]) {
      const group = grouped.get(key) ?? [];
      group.push(maintenanceCase);
      grouped.set(key, group);
    }
  }

  return Array.from(grouped.values())
    .filter((group) => group.length >= 2)
    .map((group) => {
      const first = group[0];
      const unitIds = new Set(group.map((maintenanceCase) => maintenanceCase.unitId ?? "property"));
      const isPropertyWide = unitIds.size > 1;

      return {
        caseCount: group.length,
        category: first.category,
        href: buildHref("/maintenance", {
          propertyId: first.propertyId,
          query: first.category,
          unitId: isPropertyWide ? undefined : first.unitId,
        }),
        propertyLabel: first.propertyLabel,
        scopeLabel: isPropertyWide ? "Property-wide" : "Unit repeat",
        unitLabel: isPropertyWide ? "Across units" : first.unitLabel,
      };
    })
    .toSorted(
      (first, second) =>
        second.caseCount - first.caseCount ||
        first.scopeLabel.localeCompare(second.scopeLabel) ||
        first.propertyLabel.localeCompare(second.propertyLabel),
    )
    .slice(0, 6);
}

function isUpcomingCase(maintenanceCase: MaintenanceCase) {
  return maintenanceCase.isUpcoming;
}

function getMaintenanceMonthDate(maintenanceCase: MaintenanceCase) {
  return maintenanceCase.dueDate ?? maintenanceCase.createdAt.slice(0, 10);
}

function getEstimateCostAmount(maintenanceCase: MaintenanceCase) {
  return maintenanceCase.costEstimateAmount;
}

function getActualCostAmount(maintenanceCase: MaintenanceCase) {
  return maintenanceCase.actualCostAmount;
}

function getRawCaseCost(task: MaintenanceTaskRow) {
  return Math.max(
    Number(task.actual_cost_amount ?? 0),
    Number(task.cost_estimate_amount ?? 0),
  );
}

function isReminderDue(task: MaintenanceTaskRow, today: string, currentTime: string) {
  const status = getMaintenanceTaskFacts(
    { dueDate: task.due_date, priority: task.priority, status: task.status },
    today,
  ).status;

  if (
    !REMINDER_ACTIONABLE_MAINTENANCE_STATUSES.includes(
      status as (typeof REMINDER_ACTIONABLE_MAINTENANCE_STATUSES)[number],
    ) ||
    !task.reminder_date
  ) {
    return false;
  }

  if (task.reminder_date < today) {
    return true;
  }

  if (task.reminder_date > today) {
    return false;
  }

  return !task.reminder_time || normalizeTime(task.reminder_time)! <= currentTime;
}

function normalizeRecurrence(value: string): MaintenanceRecurrenceFrequency {
  const normalized = normalizeValue(value);

  if (
    normalized === "weekly" ||
    normalized === "monthly" ||
    normalized === "quarterly" ||
    normalized === "semi_annual" ||
    normalized === "annual"
  ) {
    return normalized;
  }

  return "none";
}

function getPriorityTone(priority: MaintenancePriority): MaintenanceBadgeTone {
  if (priority === "urgent") {
    return "danger";
  }

  if (priority === "high") {
    return "warning";
  }

  if (priority === "low") {
    return "neutral";
  }

  return "accent";
}

function getStatusTone(status: MaintenanceStatus): MaintenanceBadgeTone {
  if (status === "completed") {
    return "success";
  }

  if (status === "blocked" || status === "cancelled") {
    return "warning";
  }

  if (status === "ready_for_review") {
    return "warning";
  }

  if (status === "in_progress") {
    return "accent";
  }

  return "neutral";
}

function getProgressTone(state: MaintenanceProgressState): MaintenanceBadgeTone {
  if (state === "overdue") {
    return "danger";
  }

  if (state === "due_today" || state === "upcoming") {
    return "warning";
  }

  if (state === "completed") {
    return "success";
  }

  if (state === "cancelled") {
    return "neutral";
  }

  return "accent";
}

function formatProgressState(state: MaintenanceProgressState) {
  if (state === "due_today") {
    return "Due today";
  }

  return formatStoredLabel(state);
}

function formatRecurrence(value: MaintenanceRecurrenceFrequency) {
  if (value === "none") {
    return "One-time";
  }

  if (value === "semi_annual") {
    return "Semi-annual";
  }

  return formatStoredLabel(value);
}

function formatDateTimeLabel(date: string | null, time: string | null, fallback: string) {
  if (!date) {
    return fallback;
  }

  return `${formatDate(date)}${time ? ` at ${normalizeTime(time)}` : ""}`;
}

function normalizeTime(value: string | null) {
  return value ? value.slice(0, 5) : undefined;
}

function formatStoredLabel(value: string) {
  return normalizeValue(value)
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeValue(value: string) {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function getOperationalClock(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    today: `${values.year}-${values.month}-${values.day}`,
    currentTime: `${values.hour}:${values.minute}`,
  };
}

function toPropertyOptions(properties: PropertyRow[]): MaintenancePropertyOption[] {
  return properties.map((property) => ({
    id: property.id,
    label: formatPropertyOptionLabel(property),
  }));
}

function toBranchOptions(branches: BranchRow[]): MaintenanceBranchOption[] {
  return branches.map((branch) => ({
    id: branch.id,
    label: `${branch.code} - ${branch.name}`,
  }));
}

function toUnitOptions(
  units: UnitRow[],
  propertiesById: Map<string, PropertyRow>,
): MaintenanceUnitOption[] {
  return units.map((unit) => {
    const property = propertiesById.get(unit.property_id);

    return {
      id: unit.id,
      label: formatUnitOptionLabel({
        propertyCode: property?.code,
        unitNumber: unit.unit_number,
      }),
      propertyId: unit.property_id,
    };
  });
}

function groupDocumentsByTaskId(rows: DocumentRow[]) {
  const grouped = new Map<string, DocumentRow[]>();

  for (const row of rows) {
    if (!row.task_id) {
      continue;
    }

    const group = grouped.get(row.task_id) ?? [];
    group.push(row);
    grouped.set(row.task_id, group);
  }

  return grouped;
}

function getLatestCostSubmissionByTaskId(
  rows: MaintenanceCostSubmissionRow[],
) {
  const submissions = new Map<
    string,
    NonNullable<MaintenanceCase["costSubmission"]>
  >();

  for (const row of rows) {
    if (!row.task_id || submissions.has(row.task_id)) {
      continue;
    }

    if (
      row.status !== "approved" &&
      row.status !== "rejected" &&
      row.status !== "reversed" &&
      row.status !== "submitted"
    ) {
      continue;
    }

    submissions.set(row.task_id, {
      id: row.submission_id,
      reviewReason: row.review_reason,
      status: row.status,
      submittedAt: row.submitted_at,
    });
  }

  return submissions;
}

function groupCostSubmissionsByTaskId(
  rows: MaintenanceCostSubmissionRow[],
): Map<string, MaintenanceCostSubmission[]> {
  const grouped = new Map<string, MaintenanceCostSubmissionRow[]>();
  for (const row of rows) {
    const group = grouped.get(row.task_id) ?? [];
    group.push(row);
    grouped.set(row.task_id, group);
  }
  return new Map<string, MaintenanceCostSubmission[]>(
    [...grouped.entries()].map(([taskId, group]) => [
      taskId,
      group.flatMap((row) =>
        row.status === "approved" ||
        row.status === "rejected" ||
        row.status === "reversed" ||
        row.status === "submitted"
          ? [
              {
                id: row.submission_id,
                reviewReason: row.review_reason,
                status: row.status,
                submittedAt: row.submitted_at,
              },
            ]
          : [],
      ),
    ]),
  );
}

export function groupActivityByTaskId(
  rows: ActivityRow[],
  resolvedById: Map<string, RecentChange>,
) {
  const grouped = new Map<string, ReturnType<typeof toRecentChange>[]>();

  for (const row of rows) {
    const group = grouped.get(row.entity_id) ?? [];
    group.push(resolvedById.get(row.id) ?? toRecentChange(row));
    grouped.set(row.entity_id, group);
  }

  return grouped;
}

export function getLatestReviewInstructionByTaskId(rows: ActivityRow[]) {
  const instructions = new Map<string, string>();

  for (const row of rows) {
    if (instructions.has(row.entity_id)) {
      continue;
    }

    const instruction = getLatestMaintenanceReviewInstruction([toRecentChange(row)]);
    if (instruction) {
      instructions.set(row.entity_id, instruction);
    }
  }

  return instructions;
}

function uniqueTaskRows(rows: MaintenanceTaskRow[]) {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function uniqueDefined(values: Array<string | null | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function chunkReferenceIds(values: string[]) {
  return Array.from(
    { length: Math.ceil(values.length / MAINTENANCE_REFERENCE_ID_BATCH_SIZE) },
    (_, index) => values.slice(
      index * MAINTENANCE_REFERENCE_ID_BATCH_SIZE,
      (index + 1) * MAINTENANCE_REFERENCE_ID_BATCH_SIZE,
    ),
  );
}

function indexById<T extends { id: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

