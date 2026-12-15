import { describe, expect, it } from "vitest";
import {
  buildMaintenanceSummary,
  filterMaintenanceCases,
  groupActivityByTaskId,
  getLatestReviewInstructionByTaskId,
  maintenanceMatchesReview,
  scopeMaintenanceMutableOptions,
} from "@/features/maintenance/data/maintenance";
import type { RecentChange } from "@/features/activity/activity.types";
import {
  getMaintenanceProgressState,
  getMaintenanceTaskFacts,
} from "@/features/maintenance/maintenance.facts";
import { buildMaintenanceHrefs } from "@/features/maintenance/maintenance.hrefs";
import type {
  MaintenanceCase,
  MaintenanceViewQuery,
} from "@/features/maintenance/maintenance.types";

function makeCase(
  overrides: Partial<MaintenanceCase> = {},
): MaintenanceCase {
  return {
    activity: [],
    actualCostAmount: 0,
    actualCostLabel: "No actual cost",
    archivedAt: undefined,
    assigneeLabel: "Unassigned",
    branchLabel: "No branch",
    category: "General",
    checklist: [],
    checklistDoneCount: 0,
    checklistTotalCount: 0,
    costEstimateAmount: 0,
    costEstimateLabel: "No estimate",
    createdAt: "2026-06-01T00:00:00.000Z",
    description: "",
    documents: [],
    dueDate: undefined,
    dueLabel: "No due date",
    dueTime: undefined,
    formValues: {
      category: "General",
      checklistText: "",
      priority: "normal",
      propertyId: "property-1",
      recurrenceFrequency: "none",
      status: "pending",
      title: "General task",
    },
    hrefs: {
      documents: "/documents",
      documentUpload: "/documents?action=create",
      property: "/properties/property-1",
      task: "/maintenance?taskId=task-1",
    },
    executionMode: "manager_coordinated",
    id: "task-1",
    isArchived: false,
    isBlocked: false,
    isHighCost: false,
    isHighPriority: false,
    isOpen: true,
    isOverdue: false,
    isReminderDue: false,
    isUpcoming: false,
    priority: "normal",
    priorityLabel: "Normal",
    priorityTone: "accent",
    progressLabel: "Open",
    progressState: "open",
    progressTone: "accent",
    propertyId: "property-1",
    propertyLabel: "P1 - Property One",
    recurrenceFrequency: "none",
    recurrenceLabel: "One-time",
    reminderLabel: "No reminder",
    requestId: "request-1",
    status: "pending",
    statusLabel: "Pending",
    statusTone: "neutral",
    title: "General task",
    unitLabel: "No specific unit",
    vendorLabel: "No vendor",
    ...overrides,
  };
}

function makeViewQuery(
  overrides: Partial<MaintenanceViewQuery> = {},
): MaintenanceViewQuery {
  return {
    archiveState: "all",
    month: "2026-06",
    page: 1,
    pageSize: 25,
    priority: "all",
    propertyId: "all",
    query: "",
    review: "open",
    scope: "focused",
    sort: "due_asc",
    status: "all",
    taskId: "all",
    unitId: "all",
    view: "inbox",
    ...overrides,
  };
}

describe("maintenance progress helpers", () => {
  it("classifies completed, overdue, due-today, and upcoming states", () => {
    expect(getMaintenanceProgressState({ dueDate: "2026-06-20", status: "completed" }, "2026-06-28")).toBe("completed");
    expect(getMaintenanceProgressState({ dueDate: "2026-06-20", status: "pending" }, "2026-06-28")).toBe("overdue");
    expect(getMaintenanceProgressState({ dueDate: "2026-06-28", status: "scheduled" }, "2026-06-28")).toBe("due_today");
    expect(getMaintenanceProgressState({ dueDate: "2026-07-03", status: "scheduled" }, "2026-06-28")).toBe("upcoming");
  });

  it("matches open, overdue, inspection, high-cost, high-priority, recurring, and reminder reviews", () => {
    const maintenanceCase = makeCase({
      costEstimateAmount: 1_200,
      dueDate: "2026-06-30",
      isHighCost: true,
      isHighPriority: true,
      isOverdue: true,
      isReminderDue: true,
      priority: "urgent",
      recurrenceFrequency: "monthly",
      status: "in_progress",
      title: "Monthly inspection follow-up",
    });

    expect(maintenanceMatchesReview(maintenanceCase, "open")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "overdue")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "high_cost")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "high_priority")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "recurring")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "reminders")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "scheduled")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "work_orders")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "inspections")).toBe(true);
    expect(maintenanceMatchesReview(maintenanceCase, "completed")).toBe(false);
  });

  it("keeps an exact task selection even outside the current review queue", () => {
    const completedCase = makeCase({
      id: "task-completed",
      isOpen: false,
      status: "completed",
    });

    expect(
      filterMaintenanceCases(
        [makeCase({ id: "task-open" }), completedCase],
        makeViewQuery({ taskId: "task-completed" }),
      ),
    ).toEqual([completedCase]);
  });

  it("keeps submitted work open and exposes it only in the completion review queue", () => {
    const submitted = makeCase({
      isOpen: true,
      isReminderDue: false,
      status: "ready_for_review",
      statusLabel: "Waiting for manager check",
    });

    expect(maintenanceMatchesReview(submitted, "open")).toBe(true);
    expect(maintenanceMatchesReview(submitted, "review_completion")).toBe(true);
    expect(maintenanceMatchesReview(submitted, "reminders")).toBe(false);
    expect(maintenanceMatchesReview(submitted, "completed")).toBe(false);
  });
});

describe("maintenance route contracts", () => {
  it("opens document upload as maintenance evidence", () => {
    const task = {
      id: "task-1",
      property_id: "property-1",
      timeline_event_id: null,
      unit_id: "unit-1",
      vendor_person_id: null,
    } as Parameters<typeof buildMaintenanceHrefs>[0];

    expect(buildMaintenanceHrefs(task, { dataScope: "organization" }).documentUpload).toBe(
      "/documents?action=create&category=Maintenance&propertyId=property-1&taskId=task-1&unitId=unit-1",
    );
    expect(buildMaintenanceHrefs(task, { dataScope: "organization" }).task).toBe(
      "/maintenance?archiveState=all&taskId=task-1",
    );
    expect(buildMaintenanceHrefs(task, { dataScope: "organization" }).unit).toBe(
      "/units/unit-1?section=maintenance&sourceTaskId=task-1",
    );
  });

  it.each(["branch", "assigned"] as const)("omits no-access record hrefs for %s scope", (dataScope) => {
    const task = {
      assignee_person_id: "assignee-1",
      id: "task-1",
      property_id: "property-1",
      timeline_event_id: "timeline-1",
      unit_id: "unit-1",
      vendor_person_id: "vendor-1",
    };

    expect(buildMaintenanceHrefs(task, { dataScope })).toEqual({
      task: "/maintenance?archiveState=all&taskId=task-1",
    });
  });
});

describe("maintenance role-safe loading", () => {
  it("uses resolved activity targets instead of exposing source UUIDs", () => {
    const sourceId = "12121212-1212-4121-8121-121212121212";
    const row = {
      action: "updated",
      created_at: "2026-07-13T02:00:00Z",
      entity_id: sourceId,
      entity_type: "task",
      id: "activity-1",
      new_values: { title: sourceId },
      previous_values: null,
    };
    const resolved: RecentChange = {
      action: "updated",
      actionLabel: "Updated",
      createdAt: row.created_at,
      details: [],
      entityLabel: "Maintenance task",
      id: row.id,
      recordLabel: "Source missing. Check the history.",
      target: {
        actionLabel: "Source missing. Check the history.",
        entityLabel: "Maintenance task",
        focusMode: "unavailable",
        recordLabel: "Source missing. Check the history.",
      },
      tone: "neutral",
    };

    const grouped = groupActivityByTaskId(
      [row],
      new Map([[row.id, resolved]]),
    );

    expect(grouped.get(sourceId)?.[0]).toBe(resolved);
    expect(grouped.get(sourceId)?.[0]?.recordLabel).not.toContain(sourceId);
    expect(grouped.get(sourceId)?.[0]?.href).toBeUndefined();
  });

  it("returns no mutable option collections for members", () => {
    const options = {
      branchOptions: [{ id: "branch-1", label: "Branch" }],
      propertyOptions: [{ id: "property-1", label: "Property" }],
      staffOptions: [{ branchId: "branch-1", id: "person-1", label: "Person" }],
      unitOptions: [{ id: "unit-1", label: "Unit", propertyId: "property-1" }],
      vendorOptions: [{ id: "vendor-1", label: "Vendor" }],
    };

    expect(scopeMaintenanceMutableOptions({ dataScope: "assigned", workflowMode: "assigned" }, options)).toEqual({
      branchOptions: [],
      propertyOptions: [],
      staffOptions: [],
      unitOptions: [],
      vendorOptions: [],
    });
    expect(scopeMaintenanceMutableOptions({ dataScope: "branch", workflowMode: "coordinator" }, options)).toBe(options);
  });

  it("maps the newest dedicated reopen instruction independently of general activity", () => {
    const rows = [
      {
        action: "maintenance_task_completion_reopened",
        created_at: "2026-07-13T02:00:00Z",
        entity_id: "task-1",
        entity_type: "task",
        id: "new",
        new_values: { review_note: "Use the new valve" },
        previous_values: null,
      },
      {
        action: "maintenance_task_completion_reopened",
        created_at: "2026-07-13T01:00:00Z",
        entity_id: "task-1",
        entity_type: "task",
        id: "old",
        new_values: { review_note: "Old instruction" },
        previous_values: null,
      },
    ] as Parameters<typeof getLatestReviewInstructionByTaskId>[0];

    expect(getLatestReviewInstructionByTaskId(rows).get("task-1")).toBe("Use the new valve");
  });
});

describe("buildMaintenanceSummary", () => {
  it("counts blocked, high-priority, open, and overdue work from Maintenance facts", () => {
    const rawTasks = [
      { dueDate: "2026-06-20", priority: "urgent", status: "blocked" },
      { dueDate: "2026-06-20", priority: "high", status: "completed" },
      { dueDate: null, priority: "unsupported", status: "unsupported" },
    ];
    const cases = rawTasks.map((task, index) => {
      const facts = getMaintenanceTaskFacts(task, "2026-06-28");
      return makeCase({
        dueDate: task.dueDate ?? undefined,
        id: `task-${index + 1}`,
        isBlocked: facts.isBlocked,
        isHighPriority: facts.isHighPriority,
        isOpen: facts.isOpen,
        isOverdue: facts.isOverdue,
        priority: facts.priority,
        progressState: facts.progressState,
        status: facts.status,
      });
    });

    expect(buildMaintenanceSummary(cases, "2026-06")).toMatchObject({
      blocked: 1,
      highPriority: 2,
      open: 2,
      overdue: 1,
    });
  });

  it("builds report inputs for category mix, repeated issues, costs, and progress", () => {
    const cases = [
      makeCase({
        actualCostAmount: 250,
        category: "Leaking",
        dueDate: "2026-06-10",
        id: "task-1",
        isOverdue: true,
        propertyId: "property-1",
        recurrenceFrequency: "none",
        unitId: "unit-1",
        unitLabel: "Unit A1",
      }),
      makeCase({
        category: "Leaking",
        costEstimateAmount: 1_200,
        id: "task-2",
        isHighCost: true,
        propertyId: "property-1",
        unitId: "unit-1",
        unitLabel: "Unit A1",
      }),
      makeCase({
        category: "Pest control",
        id: "task-3",
        isOpen: false,
        propertyId: "property-2",
        propertyLabel: "P2 - Property Two",
        status: "completed",
      }),
      makeCase({
        category: "Leaking",
        id: "task-4",
        propertyId: "property-1",
        unitId: "unit-2",
        unitLabel: "Unit A2",
      }),
      makeCase({
        category: "Electrical",
        createdAt: "2026-07-01T00:00:00.000Z",
        id: "task-5",
        status: "ready_for_review",
      }),
    ];
    const summary = buildMaintenanceSummary(cases, "2026-06");

    expect(summary).toMatchObject({
      actualCostDisplay: { primary: "USD 250.00" },
      highCost: 1,
      open: 4,
      overdue: 1,
      pending: 3,
      readyForReview: 1,
      total: 5,
    });
    expect(summary.categoryStats[0]).toMatchObject({
      caseCount: 3,
      category: "Leaking",
      percentLabel: "75%",
    });
    expect(summary.repeatedIssues[0]).toMatchObject({
      caseCount: 3,
      category: "Leaking",
      propertyLabel: "P1 - Property One",
      scopeLabel: "Property-wide",
      unitLabel: "Across units",
    });
    expect(summary.repeatedIssues[1]).toMatchObject({
      caseCount: 2,
      category: "Leaking",
      scopeLabel: "Unit repeat",
      unitLabel: "Unit A1",
    });
    expect(summary.unitStats[0]).toMatchObject({
      open: 2,
      pending: 2,
      unitLabel: "Unit A1",
    });
  });
});
