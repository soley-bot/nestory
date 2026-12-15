import { describe, expect, it } from "vitest";
import {
  canTransitionMaintenanceStatus,
  getCompletionReviewWarnings,
  getCoordinatedMaintenanceActions,
  getLatestMaintenanceReviewInstruction,
  getMaintenanceWorkflowState,
} from "@/features/maintenance/maintenance.workflow";

describe("maintenance workflow", () => {
  it.each(["coordinator", "assigned"] as const)("keeps completed work awaiting Finance visible to %s", (workflowMode) => {
    const maintenanceCase = { assigneeLabel: "Pich", status: "completed" as const, costSubmission: { id: "submission-1", status: "submitted" as const, submittedAt: "2026-10-07T04:00:00Z", reviewReason: null } };
    const actor = { dataScope: "branch" as const, workflowMode };
    expect(getMaintenanceWorkflowState(maintenanceCase, actor)).toMatchObject({ stageLabel: "Completed", nextActionLabel: "Waiting for Finance review", isWaitingOnCurrentActor: false });
    expect(getMaintenanceWorkflowState({ ...maintenanceCase, costSubmission: { ...maintenanceCase.costSubmission, status: "approved" } }, actor).nextActionLabel).toBe("No action required");
  });

  it("describes coordinator follow-up and closing in plain language", () => {
    const actor = { dataScope: "branch" as const, workflowMode: "coordinator" as const };
    const maintenanceCase = { assigneeLabel: "Pich", status: "in_progress" as const, executionMode: "member_assigned" as const };
    expect(getMaintenanceWorkflowState(maintenanceCase, actor).nextActionLabel).toBe("Follow up on work");
    expect(getMaintenanceWorkflowState({ ...maintenanceCase, executionMode: "manager_coordinated" }, actor).nextActionLabel).toBe("Finish work or report a problem");
    expect(getMaintenanceWorkflowState({ ...maintenanceCase, status: "pending", executionMode: "manager_coordinated" }, actor).nextActionLabel).toBe("Start work");
  });

  it("makes submitted work a manager handoff and a member waiting state", () => {
    const maintenanceCase = {
      activity: [],
      assigneeLabel: "Pich",
      status: "ready_for_review" as const,
    };

    expect(getMaintenanceWorkflowState(maintenanceCase, { dataScope: "branch", workflowMode: "coordinator" })).toMatchObject({
      currentOwnerLabel: "Manager review",
      isWaitingOnCurrentActor: true,
      nextActionLabel: "Review completion",
    });
    expect(getMaintenanceWorkflowState(maintenanceCase, { dataScope: "assigned", workflowMode: "assigned" })).toMatchObject({
      isWaitingOnCurrentActor: false,
      nextActionLabel: "Waiting for manager check",
      stageLabel: "Waiting for manager check",
    });
  });

  it("keeps review and completion out of ordinary status changes", () => {
    const memberAssigned = { actorMode: "coordinator" as const, executionMode: "member_assigned" as const };
    const coordinated = { actorMode: "coordinator" as const, executionMode: "manager_coordinated" as const };

    expect(canTransitionMaintenanceStatus("pending", "scheduled", memberAssigned)).toBe(true);
    expect(canTransitionMaintenanceStatus("scheduled", "pending", memberAssigned)).toBe(true);
    expect(canTransitionMaintenanceStatus("in_progress", "blocked", memberAssigned)).toBe(false);
    expect(canTransitionMaintenanceStatus("in_progress", "ready_for_review", memberAssigned)).toBe(false);
    expect(canTransitionMaintenanceStatus("ready_for_review", "in_progress", memberAssigned)).toBe(false);
    expect(canTransitionMaintenanceStatus("ready_for_review", "completed", memberAssigned)).toBe(false);
    expect(canTransitionMaintenanceStatus("in_progress", "cancelled", memberAssigned)).toBe(true);

    expect(canTransitionMaintenanceStatus("pending", "scheduled", coordinated)).toBe(true);
    expect(canTransitionMaintenanceStatus("scheduled", "pending", coordinated)).toBe(true);
    expect(canTransitionMaintenanceStatus("pending", "in_progress", coordinated)).toBe(false);
    expect(canTransitionMaintenanceStatus("in_progress", "blocked", coordinated)).toBe(false);
    expect(canTransitionMaintenanceStatus("blocked", "in_progress", coordinated)).toBe(false);
    expect(canTransitionMaintenanceStatus("in_progress", "completed", coordinated)).toBe(false);
    expect(canTransitionMaintenanceStatus("blocked", "cancelled", coordinated)).toBe(true);
    expect(canTransitionMaintenanceStatus("pending", "scheduled", {
      actorMode: "assigned",
      executionMode: "member_assigned",
    })).toBe(false);
  });

  it("returns only current checklist, blocker, and estimated-cost warnings", () => {
    expect(getCompletionReviewWarnings({
      actualCostAmount: 0,
      blockedReason: "Waiting for a replacement part",
      checklistDoneCount: 1,
      checklistTotalCount: 2,
      costEstimateAmount: 200,
      status: "blocked",
    }).map((warning) => warning.code)).toEqual([
      "checklist_incomplete",
      "blocked",
      "actual_cost_missing",
    ]);

    expect(getCompletionReviewWarnings({
      actualCostAmount: 0,
      blockedReason: undefined,
      checklistDoneCount: 0,
      checklistTotalCount: 0,
      costEstimateAmount: 0,
      status: "in_progress",
    })).toEqual([]);
  });

  it("makes blocked member work a manager coordination handoff", () => {
    expect(getMaintenanceWorkflowState({
      activity: [],
      assigneeLabel: "Pich",
      blockedReason: "Waiting for access",
      executionMode: "member_assigned",
      latestReviewInstruction: undefined,
      status: "blocked",
    }, { dataScope: "assigned", workflowMode: "assigned" })).toMatchObject({
      currentOwnerLabel: "Manager coordination",
      isWaitingOnCurrentActor: false,
      nextActionLabel: "Waiting for manager",
      nextHandoffLabel: "Return the task to Pich after the blocker is resolved",
    });

    expect(getMaintenanceWorkflowState({
      activity: [],
      assigneeLabel: "Pich",
      blockedReason: "Waiting for access",
      executionMode: "member_assigned",
      latestReviewInstruction: undefined,
      status: "blocked",
    }, { dataScope: "branch", workflowMode: "coordinator" })).toMatchObject({
      currentOwnerLabel: "Manager coordination",
      isWaitingOnCurrentActor: true,
      nextActionLabel: "Resolve blocker",
      nextHandoffLabel: "Return the task to Pich after the blocker is resolved",
    });
  });

  it("keeps coordinated blocked work with the manager", () => {
    expect(getMaintenanceWorkflowState({
      activity: [],
      assigneeLabel: "Offline vendor",
      blockedReason: "Part unavailable",
      executionMode: "manager_coordinated",
      latestReviewInstruction: undefined,
      status: "blocked",
    }, { dataScope: "branch", workflowMode: "coordinator" })).toMatchObject({
      currentOwnerLabel: "Manager coordination",
      isWaitingOnCurrentActor: true,
      nextActionLabel: "Resolve blocker",
    });
  });

  it("exposes explicit coordinated controls only to managers and admins", () => {
    expect(getCoordinatedMaintenanceActions({
      executionMode: "manager_coordinated",
      status: "pending",
    }, { workflowMode: "coordinator" })).toEqual(["start"]);
    expect(getCoordinatedMaintenanceActions({
      executionMode: "manager_coordinated",
      status: "in_progress",
    }, { workflowMode: "coordinator" })).toEqual(["block", "complete"]);
    expect(getCoordinatedMaintenanceActions({
      executionMode: "manager_coordinated",
      status: "blocked",
    }, { workflowMode: "coordinator" })).toEqual(["resume"]);
    expect(getCoordinatedMaintenanceActions({
      executionMode: "member_assigned",
      status: "in_progress",
    }, { workflowMode: "coordinator" })).toEqual([]);
    expect(getCoordinatedMaintenanceActions({
      executionMode: "manager_coordinated",
      status: "in_progress",
    }, { workflowMode: "assigned" })).toEqual([]);
  });

  it("returns the latest reopen instruction from activity", () => {
    expect(getLatestMaintenanceReviewInstruction([{
      action: "maintenance_task_completion_reopened",
      actionLabel: "Completion returned",
      createdAt: "2026-07-13T00:00:00Z",
      details: [{ after: "Tighten the fitting", before: "-", field: "Review note" }],
      entityLabel: "Maintenance",
      href: "/maintenance",
      id: "log-1",
      recordLabel: "Repair sink",
      tone: "warning",
    }])).toBe("Tighten the fitting");
  });

  it("uses the separately loaded reopen instruction on the case", () => {
    expect(getMaintenanceWorkflowState({
      activity: [],
      assigneeLabel: "Pich",
      executionMode: "member_assigned",
      latestReviewInstruction: "Tighten the fitting",
      status: "in_progress",
    }, { dataScope: "assigned", workflowMode: "assigned" }).latestReviewInstruction).toBe("Tighten the fitting");
  });
});
