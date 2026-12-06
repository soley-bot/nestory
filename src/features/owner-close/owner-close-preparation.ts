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
  hasPendingStartingBalanceRequest?: boolean,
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
  if (pilotDraft && !changed && !readiness.periodId && !series &&
      checks.some(item => item.code === "owner_balance_period_missing") &&
      checks.every(item => isCalculationCheck(item.code) || ["financial_month_not_locked", "source_allocation_incomplete"].includes(item.code))) {
    return { kind: "prepare" };
  }
  if (blocker?.code === "opening_component_unknown" && hasPendingStartingBalanceRequest === false &&
      !checks.some(check => check.code === "pending_owner_opening_or_correction")) {
    return { kind: "calculateApprovedBalances" };
  }
  if (blocker) return { kind: "check", blocker };
  return readiness.isReady ? { kind: "close" } : { kind: "check", blocker: { code: "owner_close_readiness_unavailable" } };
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

export function preparationTask(code: string): { title: string; description: string } {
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
  if (["prior_period_not_closed", "prior_period_not_ready", "prior_period_missing", "prior_period_continuity_broken", "earlier_dependent_period_stale"].includes(code)) return {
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
    title: "Review the balance difference",
    description: "Ask Finance to compare the starting balance and transactions with the closing balance, then correct the difference.",
  };
  if (code === "owner_balance_component_negative") return {
    title: "Review the negative balance",
    description: "Ask Finance to review the affected balance and its transactions before continuing.",
  };
  if (code === "unresolved_owner_transfer") return {
    title: "Resolve the owner transfer",
    description: "Ask Finance to complete the pending owner transfer, then recheck this month.",
  };
  if (["source_fingerprint_changed", "source_evidence_unreadable", "opening_evidence_integrity_changed"].includes(code)) return {
    title: "Review changed or missing records",
    description: "Ask Finance to review the affected transaction or starting-balance records, then recheck.",
  };
  return {
    title: "Ask Finance to review this check",
    description: "Ask Finance or an Admin to review this owner's transactions and balances for the selected month, then recheck.",
  };
}
