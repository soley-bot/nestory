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
  if (isCalculationCheck(code)) return {
    title: "Calculate this owner's balances",
    description: "Update the opening balance, this month's transactions, and the closing balance before continuing.",
  };
  if (code === "financial_month_not_locked") return {
    title: "Lock the company month",
    description: "This locks financial changes for the whole company. Finish reviewing all properties for this month before continuing.",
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
    description: "Use the correction option below. A staff member with reopen permission must reopen this owner month first.",
  };
  if (code === "owner_balance_component_reconciliation_failed") return {
    title: "Review the balance difference",
    description: "Ask Finance to compare the opening balance and transactions with the closing balance, then correct the difference.",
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
