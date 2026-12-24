import { OWNER_BALANCE_COMPONENTS, type OwnerOpeningAuthorityGroup } from "@/features/owner-balances/owner-balance.types";
import type { OwnerCloseBlocker, OwnerCloseData } from "./owner-close.types";

export type StatementStep =
  | { kind: "prepare" | "calculateApprovedBalances" | "close" | "changedClosed" | "closed" }
  | { kind: "publish"; revisionId: string }
  | { kind: "resume"; publicationId: string }
  | { kind: "check"; blocker: OwnerCloseBlocker };

export function ownerStatementStep(
  data: OwnerCloseData,
  periodIsStale: boolean,
  pilotDraft: boolean,
  startingBalancesApproved?: boolean,
): StatementStep {
  const readiness = data.readiness!;
  const publication = data.publicationReadiness;
  const series = data.series;
  const closed = [series?.state, readiness.seriesState].some(state => state === "closed" || state === "stale");
  const changed = periodIsStale || series?.state === "stale" || readiness.seriesState === "stale" ||
    readiness.blockers.some(item => item.code === "owner_balance_period_stale") ||
    publication?.blockers.some(item => ["owner_close_series_stale", "owner_close_input_changed"].includes(item.code));

  if (closed) {
    if (publication?.existingPublicationId && publication.blockers.some(item => item.code === "owner_statement_artifacts_incomplete")) {
      return { kind: "resume", publicationId: publication.existingPublicationId };
    }
    if (changed) return { kind: "changedClosed" };
    const publicationBlocker = publication?.blockers.find(item =>
      !["owner_statement_already_published", "owner_statement_artifacts_incomplete"].includes(item.code));
    if (publicationBlocker) return { kind: "check", blocker: publicationBlocker };
    if (series?.state === "closed" && publication?.isReady && !publication.blockers.length &&
        publication.revisionId === series.currentClosedRevisionId) {
      return { kind: "publish", revisionId: publication.revisionId };
    }
    return { kind: "closed" };
  }

  const checks = [...readiness.blockers];
  if (changed && !checks.some(item => item.code === "owner_balance_period_stale")) {
    checks.unshift({ code: "owner_balance_period_stale" });
  }
  const blocker = checks.sort((a, b) => preparationPriority(a.code) - preparationPriority(b.code))[0];
  if (pilotDraft && canPrepareDraft(checks)) return { kind: "prepare" };
  if (blocker?.code === "opening_component_unknown" && startingBalancesApproved === true &&
      !checks.some(check => check.code === "pending_owner_opening_or_correction")) {
    return { kind: "calculateApprovedBalances" };
  }
  if (blocker) return { kind: "check", blocker };
  return readiness.isReady ? { kind: "close" } : { kind: "check", blocker: { code: "owner_close_readiness_unavailable" } };
}

// "Prepare draft" assigns every pending transaction and calculates the month in
// one database command. It is the right step whenever the month only needs that
// work, including months that were calculated before and have since changed.
// The same command first updates earlier open months that changed. A draft shows
// the money recorded so far, so a missing rent bill or an earlier month that is
// not closed does not stop it. Both still stop the month from being closed.
// Anything else (starting balances, a missing earlier month) stays a check.
const DRAFT_CAN_WAIT = ["financial_month_not_locked", "prior_period_not_closed", "prior_period_not_ready", "earlier_dependent_period_stale"];

function canPrepareDraft(checks: OwnerCloseBlocker[]): boolean {
  const draftWork = (code: string) => isCalculationCheck(code) || code === "source_allocation_incomplete";
  return checks.some(item => draftWork(item.code) || item.code === "earlier_dependent_period_stale") &&
    checks.every(item => draftWork(item.code) || isRentCheck(item.code) ||
      DRAFT_CAN_WAIT.includes(item.code)) &&
    checks.every(item => item.code !== "source_allocation_incomplete" || hasOnlyPendingSources(item));
}

// The draft command assigns every source still waiting to be assigned, in order,
// and rereads the list after each one. A source that only waits for an earlier
// source (a fee payment before its fee is assigned) is assigned in the same
// command, so it does not need a person. Any other state does.
const WAITS_FOR_EARLIER_SOURCE = [
  "legacy_owner_cash_settlement_source_unallocated",
  "legacy_owner_cash_reversal_source_unallocated",
];

function hasOnlyPendingSources(blocker: OwnerCloseBlocker): boolean {
  const detail = blocker.detail;
  const sources = Array.isArray(blocker.sources) ? blocker.sources
    : detail && typeof detail === "object" && Array.isArray((detail as { sources?: unknown }).sources)
      ? (detail as { sources: unknown[] }).sources : null;
  if (!sources) return true;
  const state = (source: unknown) => !!source && typeof source === "object" ? (source as { state?: unknown }).state : null;
  const waits = (source: unknown) => state(source) === "blocked" &&
    WAITS_FOR_EARLIER_SOURCE.includes(String((source as { remediation_code?: unknown }).remediation_code));
  // A waiting source needs a pending one in the same month to wait for.
  return sources.every(source => state(source) === "pending" || waits(source)) &&
    (sources.some(source => state(source) === "pending") || !sources.some(waits));
}

export function isEarlierMonthCheck(code: string): boolean {
  return ["prior_period_not_closed", "prior_period_not_ready", "prior_period_missing",
    "prior_period_continuity_broken", "earlier_dependent_period_stale"].includes(code);
}

// The opening balance can still change only while the earlier month needs work,
// not while it is calculated and waiting to be closed.
export function isEarlierMonthUnsettled(code: string): boolean {
  return isEarlierMonthCheck(code) && code !== "prior_period_not_closed";
}

export function isCalculationCheck(code: string): boolean {
  return [
    "owner_balance_period_missing",
    "owner_balance_period_stale",
    "owner_balance_period_not_ready",
    "owner_balance_component_count_invalid",
  ].includes(code);
}

export function preparationPriority(code: string): number {
  if (code === "financial_month_not_locked") return 2;
  if (isCalculationCheck(code)) return 1;
  return 0;
}

export function preparationTask(code: string, monthStart?: string): { title: string; description: string; reviewRecords?: boolean } {
  if (isRentCheck(code)) {
    const month = monthStart ? new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(monthStart)) : "Monthly";
    return code === "monthly_rent_invoice_missing"
      ? { title: "Review missing rent", description: `${month} rent for this unit is missing.` }
      : { title: "Review rent bills", description: `This unit has more than one rent bill for ${month}.` };
  }
  if (code === "owner_balance_period_blocked") return {
    title: "Review this owner's balances", reviewRecords: true, description: "Check the starting balance and transactions for this month.",
  };
  if (code === "owner_balance_period_already_closed") return {
    title: "Review the closed month", description: "Open the saved statement for this month.",
  };
  if (code === "owner_statement_revision_not_closed") return {
    title: "Close month", description: "Review the balances before closing this month.",
  };
  if (code === "owner_statement_revision_not_current") return {
    title: "Review the latest statement", description: "Open the latest statement for this owner and month.",
  };
  if (code === "owner_statement_already_published") return {
    title: "Owner month closed", description: "The statement for this month has been published.",
  };
  if (code === "owner_statement_artifacts_incomplete") return {
    title: "Finish saving statement files", description: "Save the remaining statement files.",
  };
  if (code === "owner_close_readiness_unavailable") return {
    title: "Recheck this owner month",
    description: "This month is not ready to close. Recheck to load the next required action.",
  };
  if (code === "owner_balance_period_stale") return {
    title: "Calculate month again",
    description: "Update the balances to include this month’s changes.",
  };
  if (isCalculationCheck(code)) return {
    title: "Calculate month",
    description: "Update the balances for this month.",
  };
  if (code === "financial_month_not_locked") return {
    title: "Lock the company month",
    description: "Review all properties before locking this month for the whole company.",
  };
  if (code === "source_allocation_incomplete") return {
    title: "Review unassigned transactions",
    description: "Review the unassigned transactions and confirm which owner balance they belong to.",
  };
  if (["pending_owner_opening_or_correction", "opening_component_unknown"].includes(code)) return {
    title: "Review starting balances",
    description: "Complete the starting balances and any pending approvals for this owner.",
  };
  if (isEarlierMonthCheck(code)) return {
    title: "Finish the earlier owner month",
    description: "Review the earlier month, then return here to continue this statement.",
  };
  if (code === "pending_financial_idempotency") return {
    title: "Wait for the financial update",
    description: "A financial update is still running. Recheck when it finishes.",
  };
  if (code === "owner_close_reopen_required") return {
    title: "Prepare a corrected statement",
    description: "Reopen this month before preparing a corrected statement.",
  };
  if (code === "owner_balance_component_reconciliation_failed") return {
    title: "Review the balance difference", reviewRecords: true,
    description: "Compare the starting balance and transactions with the closing balance.",
  };
  if (code === "owner_balance_component_negative") return {
    title: "Review the negative balance", reviewRecords: true,
    description: "Check the transactions that brought the balance below zero.",
  };
  if (["unresolved_transfer", "unresolved_owner_transfer"].includes(code)) return {
    title: "Resolve the owner transfer", reviewRecords: true,
    description: "Complete the pending owner transfer, then recheck this month.",
  };
  if (["source_fingerprint_changed", "source_evidence_unreadable", "opening_evidence_integrity_changed"].includes(code)) return {
    title: "Review changed or missing records", reviewRecords: true,
    description: "Check the transactions and starting balance, then recheck this month.",
  };
  return {
    title: "Review owner transactions", reviewRecords: true,
    description: "Open the records for this month, then recheck.",
  };
}

export function isRentCheck(code: string) {
  return code === "monthly_rent_invoice_missing" || code === "monthly_rent_invoice_ambiguous";
}

export function statementStepTitle(step: StatementStep, monthStart: string) {
  if (step.kind === "check") return preparationTask(step.blocker.code, monthStart).title;
  const titles = {
    calculateApprovedBalances: "Calculate month again", prepare: "Prepare draft", close: "Close month",
    publish: "Publish statement", resume: "Finish saving statement files", closed: "Owner month closed",
    changedClosed: "Calculate month again",
  };
  return titles[step.kind];
}

export function startingBalancesApproved(groups: OwnerOpeningAuthorityGroup[], monthStart: string, propertyId?: string, ownerPersonId?: string) {
  const group = groups.find(item => item.propertyId === propertyId && item.ownerPersonId === ownerPersonId && item.effectiveDate === monthStart);
  return !!group && OWNER_BALANCE_COMPONENTS.every(component => {
    const balance = group.components.find(record => record.component === component);
    return balance?.authority.state === "known" && Boolean(balance.currentAuthorityEntryId) &&
      !balance.requests.some(request => request.status === "submitted");
  });
}
