import { describe, expect, it } from "vitest";
import { preparationTask } from "./owner-close-preparation";

describe("owner month and publication checks", () => {
  it.each([
    ["financial_month_not_locked", "Lock the company month"],
    ["owner_balance_period_missing", "Calculate month"],
    ["owner_balance_period_not_ready", "Calculate month"],
    ["owner_balance_component_count_invalid", "Calculate month"],
    ["owner_balance_period_stale", "Calculate month again"],
    ["owner_balance_period_blocked", "Review this owner's balances"],
    ["owner_balance_period_already_closed", "Review the closed month"],
    ["owner_balance_component_reconciliation_failed", "Review the balance difference"],
    ["owner_balance_component_negative", "Review the negative balance"],
    ["owner_close_reopen_required", "Prepare a corrected statement"],
    ["prior_period_not_closed", "Finish the earlier owner month"],
    ["prior_period_not_ready", "Finish the earlier owner month"],
    ["prior_period_missing", "Finish the earlier owner month"],
    ["prior_period_continuity_broken", "Finish the earlier owner month"],
    ["earlier_dependent_period_stale", "Finish the earlier owner month"],
    ["pending_owner_opening_or_correction", "Review starting balances"],
    ["opening_component_unknown", "Review starting balances"],
    ["pending_financial_idempotency", "Wait for the financial update"],
    ["source_allocation_incomplete", "Review unassigned transactions"],
    ["unresolved_owner_transfer", "Resolve the owner transfer"],
    ["unresolved_transfer", "Resolve the owner transfer"],
    ["source_fingerprint_changed", "Review changed or missing records"],
    ["source_evidence_unreadable", "Review changed or missing records"],
    ["opening_evidence_integrity_changed", "Review changed or missing records"],
    ["monthly_rent_invoice_missing", "Review missing rent"],
    ["monthly_rent_invoice_ambiguous", "Review rent bills"],
    ["owner_statement_revision_not_closed", "Close month"],
    ["owner_statement_revision_not_current", "Review the latest statement"],
    ["owner_statement_already_published", "Owner month closed"],
    ["owner_statement_artifacts_incomplete", "Finish saving statement files"],
  ])("%s shows %s", (code, title) => {
    const task = preparationTask(code, "2026-10-01");
    expect(task.title).toBe(title);
    expect(task.title + " " + task.description).not.toMatch(/\b(period|allocation|stale)\b/i);
  });
});
