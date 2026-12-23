import {
  isPrivilegedStepUpRequiredError,
  privilegedStepUpRequiredActionMessage,
} from "@/lib/auth/privileged-step-up-error";
import { financeErrorMessage, matchFinanceErrorRule, normalizeFinanceError, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

export function leaseActionErrorMessage(error: {
  code?: string;
  details?: string | null;
  hint?: string | null;
  message: string;
}, where = "leaseAction", rules: readonly FinanceErrorRule[] = []) {
  // Form-specific rules win over everything below.
  const normalized = normalizeFinanceError(error);
  const local = rules.find((rule) => matchFinanceErrorRule(rule, normalized));
  if (local) return local.message;
  if (isPrivilegedStepUpRequiredError(error)) {
    return privilegedStepUpRequiredActionMessage;
  }

  const { details, message } = error;
  const errorMessage = `${message} ${details ?? ""}`;
  if (errorMessage.includes("renewal_dates_must_follow_term")) return "Start the renewal on the previous end date or the following day, then choose a later end date.";
  if (errorMessage.includes("renewal_billing_has_issued_rent")) return "Review the issued rent before extending these billing rules.";
  if (errorMessage.includes("renewal_future_billing_exists")) return "A later billing rule already exists. Review it before carrying forward the earlier rule.";
  if (errorMessage.includes("renewal_billing_changed_or_incomplete")) return "The previous billing rule changed or is incomplete. Refresh the lease and review its billing setup.";
  if (errorMessage.includes("renewal_term_changed") || errorMessage.includes("renewal_active_lease_required")) return "The lease or renewal term changed. Refresh the lease before trying again.";
  if (errorMessage.includes("lease_renewal_dates_invalid")) {
    return "Choose the actual move-in date within the original term, a renewal end date on or after today, and a positive rent amount.";
  }
  if (errorMessage.includes("lease_history_dates_invalid") || errorMessage.includes("lease_history_dates_outside_term")) {
    return "Choose actual move-in and move-out dates within the recorded term. Move-out must be on or after move-in and cannot be in the future.";
  }
  if (errorMessage.includes("lease_activation_outside_term")) {
    return "Choose a date between the lease start and end dates. If the lease has already ended, renew it or record it as a past lease.";
  }
  if (errorMessage.includes("lease_activation_date_in_past")) {
    return "This date is too early. Choose a date between the lease start and end dates.";
  }
  if (errorMessage.includes("lease_activation_billing_rules_required")) {
    return "Set how rent is collected for that date first, then start the lease.";
  }
  if (errorMessage.includes("lease_activation_stale_status") || errorMessage.includes("lease_activation_stale_occupancy")) {
    return "This lease changed after the page loaded. Refresh it before trying again.";
  }
  if (isLeaseUnitTermConflict(message)) {
    return "This unit is already reserved for those dates.";
  }
  if (message.includes("Tenant not found")) {
    return "Choose an active tenant in this workspace.";
  }

  if (message.includes("Property not found")) {
    return "Choose a property in this workspace.";
  }

  if (message.includes("Unit not found under selected property")) {
    return "Choose a unit under the selected property.";
  }

  if (
    message.includes("Unit already has an open lease") ||
    message.includes("lease_occupancies_one_active_unit_idx")
  ) {
    return "This unit already has an open lease. End or cancel the existing lease before saving another open lease.";
  }

  if (message.includes("Lease not found")) {
    return "We could not find that lease.";
  }

  if (
    errorMessage.includes("Lease scope is not supported or no longer exists")
  ) {
    return "This lease is no longer linked to a supported property or unit. Refresh the lease before trying again.";
  }

  if (
    message.includes("lease_lifecycle_stale_status") ||
    message.includes("lease_lifecycle_stale_occupancy") ||
    message.includes("lease_lifecycle_scope_changed")
  ) {
    return "This lease changed after the page loaded. Refresh it before trying again.";
  }

  if (message.includes("lease_lifecycle_notice_move_out_required")) {
    return "Choose a planned move-out date on or after the notice date.";
  }

  if (message.includes("lease_lifecycle_reason_required")) {
    return "Add a reason or note with at least 8 characters.";
  }

  if (message.includes("lease_lifecycle_transition_invalid")) {
    return "This action is not available for the lease's current status.";
  }

  if (message.includes("overlaps existing key")) {
    return "These dates overlap another rent period. End the existing period before scheduling this one.";
  }

  if (
    message.includes("conflicting key value violates exclusion constraint") ||
    message.includes("lease_terms_authoritative_effective_range_excl")
  ) {
    return "These dates overlap another rent period. Choose dates that do not overlap.";
  }

  if (message.includes("rent_change_must_follow_term_start")) {
    return "Choose a month within the active term. Use Correct historical rent for an earlier term.";
  }
  if (errorMessage.includes("issued_rent_change_requires_month_start")) {
    return "Choose the first day of the month to update issued rent. Issued periods currently require monthly billing.";
  }
  if (errorMessage.includes("issued_rent_change_source_unsupported")) {
    return "This issued rent uses an older billing calculation. Review its exact charge before changing the schedule. Nothing was changed.";
  }
  if (errorMessage.includes("issued_rent_change_prorated")) {
    return "This month has an agreed prorated charge. Use Correct historical rent to enter the exact charge for that month, then change the ongoing rent from the next full month.";
  }
  if (errorMessage.includes("issued_rent_change_period_mismatch")) {
    return "The term end date must cover the complete issued rent period. For a one-off final-month amount, use Correct historical rent instead.";
  }
  if (errorMessage.includes("rent_change_requires_linked_review") || errorMessage.includes("historical_rent_correction_blocked")) {
    const detail = error.details ?? "";
    if (detail.includes("historical_rent_tenant_credit_unsupported")) return "The new rent is below the amount already collected. Resolve the excess payment before reducing this month's rent.";
    if (detail.includes("historical_rent_dependent_owner_cash")) return "This rent was already used for an expense or Pay owner. Check those entries before you change the rent.";
    if (detail.includes("owner_close") || detail.includes("financial_month_locked")) return "This month is closed, so the rent was not changed. Reopen the month first.";
    return "A linked payment needs review before this rent can change. Open the issued rent correction preview for details. Nothing was changed.";
  }

  if (message.includes("reporting period is locked")) {
    return "This month is closed, so these dates cannot be changed. Choose dates in an open month, or reopen this month first.";
  }

  if (message.includes("Authoritative lease term inputs")) {
    return "Complete the due day, frequency, dates, amount, and rent period details.";
  }

  if (message.includes("violates foreign key")) {
    return "Choose valid property and unit records before saving this lease.";
  }

  if (errorMessage.includes("lease_deposit_activity_recorded")) {
    return "This deposit already has recorded activity. Reverse the deposit events before changing the amount.";
  }

  if (message.includes("Not authorized") || message.includes("row-level security")) {
    return "You do not have access to save this lease.";
  }

  if (errorMessage.includes("Active term changed while scheduling its replacement")) {
    return "The rent schedule changed after this form opened. Refresh the Lease and review the current term before trying again.";
  }

  // Session, closed month, busy database and other finance errors: the central layer.
  return financeErrorMessage(error, { fallback: "We could not save the lease. Please check the fields and try again.", where });
}

export function isLeaseUnitTermConflict(message: string) {
  return (
    message.includes("Unit is already reserved for the selected Lease dates") ||
    message.includes("lease_unit_term_conflict")
  );
}
