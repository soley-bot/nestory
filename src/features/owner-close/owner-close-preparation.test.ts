import { describe, expect, it } from "vitest";
import { ownerStatementStep, preparationTask } from "./owner-close-preparation";
import type { OwnerCloseBlocker, OwnerCloseData } from "./owner-close.types";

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

describe("Pilot draft preparation", () => {
  const month = (blockers: OwnerCloseBlocker[], periodId: string | null = "october-period") => ({
    readiness: { periodId, seriesState: null, isReady: blockers.length === 0, blockers, components: [], inputHash: null, inputWatermark: null },
    publicationReadiness: null, series: null, revisions: [], publications: [],
  }) as unknown as OwnerCloseData;
  const pending = { code: "source_allocation_incomplete", sources: [{ state: "pending" }] };

  it("prepares a month that was calculated before and has new transactions", () => {
    expect(ownerStatementStep(month([pending, { code: "financial_month_not_locked" }]), false, true).kind).toBe("prepare");
    expect(ownerStatementStep(month([{ code: "source_allocation_incomplete", detail: { sources: [{ state: "pending" }] } }]), false, true).kind).toBe("prepare");
  });

  it("prepares a changed month instead of calculating it without assigning", () => {
    expect(ownerStatementStep(month([{ code: "financial_month_not_locked" }]), true, true).kind).toBe("prepare");
    expect(ownerStatementStep(month([{ code: "owner_balance_period_missing" }], null), false, true).kind).toBe("prepare");
  });

  it("keeps other checks and the lock as their own steps", () => {
    expect(ownerStatementStep(month([{ code: "financial_month_not_locked" }]), false, true))
      .toEqual({ kind: "check", blocker: { code: "financial_month_not_locked" } });
    expect(ownerStatementStep(month([pending, { code: "pending_owner_opening_or_correction" }]), false, true).kind).toBe("check");
    expect(ownerStatementStep(month([pending, { code: "prior_period_missing" }]), false, true).kind).toBe("check");
    expect(ownerStatementStep(month([{ code: "source_allocation_incomplete", sources: [{ state: "needs_review" }] }]), false, true))
      .toMatchObject({ kind: "check", blocker: { code: "source_allocation_incomplete" } });
    expect(ownerStatementStep(month([]), false, true).kind).toBe("close");
  });

  it("prepares a later month after an old payout changed the months before it", () => {
    const november = [{ code: "owner_balance_period_stale" }, { code: "prior_period_not_closed" }, { code: "financial_month_not_locked" }];
    expect(ownerStatementStep(month(november), true, true).kind).toBe("prepare");
    expect(ownerStatementStep(month([...november, { code: "earlier_dependent_period_stale" }]), true, true).kind).toBe("prepare");
    expect(ownerStatementStep(month([{ code: "earlier_dependent_period_stale" }, { code: "prior_period_not_closed" }]), false, true).kind).toBe("prepare");
    // Nothing changed: the earlier month still has to be closed first.
    expect(ownerStatementStep(month([{ code: "prior_period_not_closed" }]), false, true))
      .toEqual({ kind: "check", blocker: { code: "prior_period_not_closed" } });
  });

  it("prepares a month with a missing rent bill, then asks for the bill before closing", () => {
    expect(ownerStatementStep(month([pending, { code: "monthly_rent_invoice_missing" }]), false, true).kind).toBe("prepare");
    expect(ownerStatementStep(month([{ code: "monthly_rent_invoice_missing" }]), false, true))
      .toEqual({ kind: "check", blocker: { code: "monthly_rent_invoice_missing" } });
  });

  it("prepares a month where a fee payment only waits for its fee to be assigned", () => {
    const waiting = { state: "blocked", remediation_code: "legacy_owner_cash_settlement_source_unallocated" };
    expect(ownerStatementStep(month([{ code: "source_allocation_incomplete", sources: [{ state: "pending" }, waiting] }]), true, true).kind).toBe("prepare");
    // Nothing in this month for it to wait for: a person must look.
    expect(ownerStatementStep(month([{ code: "source_allocation_incomplete", sources: [waiting] }]), false, true).kind).toBe("check");
    // Ownership problems still need a person.
    expect(ownerStatementStep(month([{ code: "source_allocation_incomplete", sources: [{ state: "pending" },
      { state: "blocked", remediation_code: "owner_roster_missing" }] }]), false, true).kind).toBe("check");
  });

  it("leaves other workspaces on the manual steps", () => {
    expect(ownerStatementStep(month([pending]), false, false).kind).toBe("check");
  });
});
