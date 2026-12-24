import type { FinanceErrorRule } from "@/lib/finance/finance-error-message";

/**
 * Known errors raised by the finance database commands, with the plain message
 * staff see. Rules are checked in order, so put specific rules before broad ones.
 *
 * Writing rules: two short sentences at most. Say what is wrong, then one next
 * step. Use the words on the screen (the field label, the button name). No codes,
 * no snake_case, no words like "allocation", "authoritative", "idempotency",
 * "reconcile", "ledger", "settlement". Ask for help with "Ask a finance admin".
 *
 * Errors that only mean "the database is broken" (definition drift, contract
 * changed, invariants) are left out on purpose. They fall back to the safe
 * fallback message and are logged as unmapped.
 */

export const FINANCE_MONTH_CLOSED_MESSAGE =
  "This month is closed. Choose a date in an open month, or ask a finance admin to reopen it.";
const MONTH_CLOSED_FOR_OWNER =
  "This month is closed for this owner. Choose a date in an open month, or ask a finance admin to reopen it.";
const CHANGED_SINCE_OPENED =
  "Something changed after you opened this page. Refresh the page and try again.";
const ALREADY_REVERSED =
  "This was already reversed. Refresh the page to see the latest entries.";
const MONEY_ALREADY_ON_BILL =
  "Money is already recorded on this rent bill. Reverse the payment first, then try again.";
const MONEY_USED_LATER =
  "This money was already used by a later expense or payment to owner. Reverse that later entry first, then try again.";
/** An edit would leave a sent payment to owner without money behind it. Forms list this rule first. */
export const OWNER_ALREADY_PAID_RULE: FinanceErrorRule = {
  codes: ["owner_money_already_paid_out"],
  message: "This money was already paid to the owner. Remove that payment to owner first, make this change, then enter the payment to owner again.",
};
const DATE_IN_FUTURE = "The date cannot be in the future. Choose today or an earlier date.";
const DATE_MISSING = "A date is missing. Choose a date, then try again.";
const AMOUNT_NOT_VALID = "The amount is not valid. Enter an amount above zero with no more than 2 decimals.";
const REASON_NOT_VALID = "The Reason is empty or too long. Enter a short reason, then try again.";
const MORE_THAN_OWED = "The amount is more than what is still owed on this bill. Check the amount.";
const NO_ACTIVE_OWNER =
  "This property has no active owner on this date. Check the owner on the property, or choose another date.";
const BILLING_RULES_NOT_READY =
  "The billing rules for this lease are not finished. Open the lease and save its billing rules first.";
const SENT_WITH_OTHER_DETAILS =
  "This form was already sent with different details. Refresh the page and enter it again.";
const NOT_FOUND = "This record was not found. It may have been removed, so refresh the page.";

export const FINANCE_ERROR_CATALOG: readonly FinanceErrorRule[] = [
  // ---------------------------------------------------------------- Dates on reversals
  // Pilot, 15 Dec 2026: 15 failed saves when staff set "Change date" earlier than the old expense date.
  { pattern: /Reversal date cannot be before the original payment date/i,
    message: 'To fix the date, change only the expense Date. Keep "Cancel old version on" as the old date.' },
  { pattern: /Reversal date cannot be before the (?:payment|confirmation) date/i,
    message: "The Reversal date cannot be before the payment date. Choose the payment date or a later day." },
  { pattern: /\b[a-z_]+_reversal_date_precedes_original\b/,
    message: "The Reversal date cannot be before the date of the first entry. Choose that date or a later day." },
  { pattern: /Renew evidence using the original custody identities and a non-earlier date/i,
    message: "The date cannot be before the last deposit check. Choose that date or a later day." },

  // ---------------------------------------------------------------- Owner money (held cash)
  // Checked against details too, so put these before the broad "correction blocked" rules.
  OWNER_ALREADY_PAID_RULE,
  { codes: ["dependent_owner_cash", "historical_rent_dependent_owner_cash"],
    pattern: /\b(?:historical_rent_)?dependent_owner_cash\b|Linked owner cash has active downstream consumers/i,
    message: MONEY_USED_LATER },
  { pattern: /\bhistorical_rent_tenant_credit_unsupported\b/,
    message: "The new rent is less than the money already paid. Fix the extra payment first, then change the rent." },
  { codes: ["backdated_owner_cash_consumer"],
    message: "Owner money was already used after this date. Use a later date for the payment to owner." },
  // Pilot, 14–15 Dec 2026: owner cash checks on statements, rent corrections and owner payments.
  { codes: ["insufficient_authoritative_held_cash"],
    message: "The owner does not have enough money held on this date for this. Check the amount and the date, or record the money received first." },
  { codes: ["insufficient_authoritative_component_balance"],
    message: "The owner balance is too small for this amount on this date. Check the amount and the date." },
  { pattern: /\b[a-z_]+_would_underfund_owner_cash\b/,
    message: "With this date, the owner would not have enough money held. Choose a later date." },
  { pattern: /Owner cash amount exceeds [\w-]+ cash available at approval/i,
    message: "The owner does not have enough money held to pay this expense. Lower the owner amount, or record the money from owner first." },
  { pattern: /Owner cash cannot exceed the expense line amount/i,
    message: "The owner money amount cannot be more than the expense amount. Lower the owner amount." },
  { pattern: /Withdrawal exceeds available property cash/i,
    message: "The amount is more than the money held for this property. Check the amount." },
  { codes: ["future_cash_source_requires_review"],
    message: "A rent payment for this property has a date in the future. Fix that payment date first." },
  { codes: ["owner_transfer_no_remaining_balance"],
    message: "There is no balance left to move for this owner. Refresh the page to see the current balance." },
  { codes: ["owner_transfer_amount_exceeds_predecessor_remaining"],
    message: "The amount is more than the balance left to move. Check the amount." },
  { codes: ["owner_transfer_amount_below_predecessor_remaining"],
    message: "You must move the full balance that is left. Check the amount." },

  // ---------------------------------------------------------------- Closed months
  { pattern: /\bhistorical_rent_owner_close_reopen_required\b|\bhistorical_rent_correction_blocked\b[\s\S]*\bowner_close/,
    message: MONTH_CLOSED_FOR_OWNER },
  { codes: ["owner_close_period_closed", "owner_balance_period_closed", "paid_rent_closed", "rent_bill_route_month_closed"],
    pattern: /\b[a-z_]+_owner_period_closed\b/,
    message: MONTH_CLOSED_FOR_OWNER },
  { pattern: /Financial month is already locked/i,
    message: "This month is already closed. Refresh the page to see it." },
  { pattern: /Finance Manager can lock only the current operational month|Choose the current operational month/i,
    message: "You can only close the current month. Ask a finance admin to close an earlier month." },
  { pattern: /Enter a reason to lock this month/i,
    message: "Enter a Reason, then lock the month again." },
  { codes: ["owner_close_reopen_required", "preparing_owner_revision_already_frozen"],
    message: "This month is already closed. Ask a finance admin to reopen it if it needs changes." },
  { codes: ["owner_close_series_not_closed"],
    message: "This month is not closed, so it cannot be reopened. Refresh the page to see its status." },
  { codes: ["owner_close_correction_month_not_locked", "owner_close_correction_requires_preparing_revision"],
    message: "This month is not closed yet. Close the month first, then add the correction." },
  { codes: ["owner_close_blocked"],
    message: "This month cannot be closed yet. Fix the open items shown for this month first." },
  { codes: ["owner_month_rent_incomplete"],
    message: "Some rent bills for this month are missing. Create the rent bills first, then close the month." },
  { codes: ["owner_statement_draft_earlier_month_unresolved"],
    message: "An earlier month is not finished. Prepare and close the earlier month first." },
  { codes: ["owner_statement_draft_source_unresolved"],
    message: "Some money in this month is not linked to an owner yet. Ask a finance admin to check it." },
  { codes: ["owner_statement_draft_month_invalid"],
    message: "This month is in the future or before your Starting balance month. Choose another month." },
  { codes: ["owner_statement_revision_already_published"],
    message: "This statement is already published. Refresh the page to see it." },
  { codes: ["owner_statement_revision_not_closed", "owner_statement_revision_not_current", "owner_statement_resume_not_current"],
    message: "This is not the latest closed statement. Refresh the page and try again." },
  { codes: ["owner_close_correction_date_outside_period"],
    message: "The date must be inside the month you are correcting. Choose a date in that month." },
  { codes: ["owner_close_correction_negative_component", "owner_close_correction_downstream_negative"],
    message: "This correction would make the owner balance less than zero. Check the amount." },
  { pattern: /Petty cash period is already closed/i,
    message: "This petty cash month is closed. Choose a date in the open month." },
  { pattern: /Post or void petty cash expenses before opening the next month/i,
    message: "Some petty cash expenses are not finished. Post or void them, then open the next month." },

  // ---------------------------------------------------------------- Already done
  { codes: ["owner_distribution_already_reversed", "owner_contribution_already_reversed", "owner_payment_already_reversed",
    "owner_payment_reversal_target_invalid", "owner_distribution_reversal_target_invalid"],
    pattern: /\balready reversed\b|reversal cannot be reversed/i,
    message: ALREADY_REVERSED },
  { codes: ["historical_rent_already_corrected"],
    message: "This rent bill was already corrected. Refresh the page to see the change." },
  { codes: ["rent_obligation_already_generated"],
    pattern: /Base rent already exists for this Lease month|Existing rent activity conflicts with this lease month/i,
    message: "The rent bill for this month already exists. Refresh the page to see it." },
  { codes: ["tenant_invoice_settlement_active", "owner_invoice_settlement_active", "rent_bill_route_already_collected"],
    pattern: /(?:Tenant|Owner) payment already settled this charge|Reverse linked deposit settlement before changing settled rent/i,
    message: MONEY_ALREADY_ON_BILL },
  { codes: ["tenant_invoice_not_issued", "rent_bill_route_not_correctable"],
    pattern: /Tenant invoice was not found or is void|Tenant invoice is no longer available for this expense/i,
    message: "This rent bill is void or not issued, so it cannot be changed. Refresh the page to see its status." },
  { pattern: /Use owner collection confirmation for this invoice/i,
    message: "The owner collects the rent for this bill. Record it as rent collected by the owner, not with Receive payment." },
  { pattern: /Record an [\w-]+ payment for this invoice/i,
    message: "This rent is paid to the company, not to the owner. Use Receive payment for this bill." },
  { codes: ["owner_distribution_unchanged", "owner_contribution_unchanged", "owner_distribution_date_unchanged", "fee_payment_date_unchanged"],
    message: "Nothing was changed. Change the amount or the date, then save." },

  // ---------------------------------------------------------------- Amounts
  { pattern: /Payment exceeds the invoice balance|Payment allocation exceeds the invoice line balance|Income settlement exceeds the invoice line balance|Receipt allocation exceeds open balance|Owner payment exceeds (?:adjusted )?invoice(?: line)? balance|Owner collection (?:allocation )?exceeds the invoice(?: line)? balance|Combined rent settlements exceed outstanding|Application exceeds (?:invoice|rent) outstanding/i,
    message: MORE_THAN_OWED },
  { pattern: /exceeds held deposit balance|Insufficient held deposit|negative held deposit balance|would make historical held balance negative/i,
    message: "The amount is more than the deposit held on this date. Check the amount and the date." },
  { pattern: /Deposit receipts exceed the (?:currently unheld )?(?:deposit )?obligation|Deposit received amount must be positive and cannot exceed the obligation|Full reversal exceeds obligation/i,
    message: "The amount is more than the deposit the tenant still has to pay. Check the amount." },
  { pattern: /A positive deposit obligation is required before recording receipt/i,
    message: "This lease has no Security deposit amount. Set the Security deposit on the lease first." },
  { codes: ["deposit_requirement_below_held"],
    message: "The required deposit cannot be less than the deposit already held. Enter a higher amount." },
  { pattern: /The Lease rent amount must be greater than zero|^Rent amount must be greater than zero/i,
    message: "Rent must be more than zero. Check the Monthly rent on the lease." },
  { pattern: /\b[a-z_]+_amount_invalid\b|Amount must be greater than zero|Payment date and positive exact amount are required|Withdrawal date and positive exact amount are required|Deposit event date and positive amount are required|Positive bounded amount required|Amount must be exact cents text|Receipt amount must use currency precision|Opening amount must be nonnegative/i,
    message: AMOUNT_NOT_VALID },

  // ---------------------------------------------------------------- Dates
  { pattern: /\b[a-z_]+_date_in_future\b|Custody verification date cannot be in the future/i,
    message: DATE_IN_FUTURE },
  { codes: ["bulk_rent_choose_past_month"],
    message: "Choose a month that has already ended." },
  { pattern: /The charge due date cannot fall before its billing month/i,
    message: "The Due date cannot be before the month of the charge. Choose a later Due date." },
  { pattern: /New billing rules must start inside the current billing period|Billing effective date must fall within (?:a Lease term|the lease)|Initial billing rules must begin with the lease/i,
    message: "The billing rule start date is outside the lease dates. Choose a date inside the lease." },
  { pattern: /Opening effective date must be the first day of a month/i,
    message: "The Starting balance date must be the first day of a month. Choose the 1st of the month." },
  { pattern: /\b[a-z_]+_date_required\b|Reversal date is required|Deposit (?:received|reversal|event) date is required|Invoice date is required|Owner roster date required/i,
    message: DATE_MISSING },

  // ---------------------------------------------------------------- Owners on the property
  { codes: ["owner_roster_missing", "explicit_owner_not_in_effective_roster", "owner_person_inactive",
    "transfer_to_owner_not_effective", "owner_close_correction_owner_not_effective"],
    pattern: /Property must have (?:one|exactly one) active (?:primary )?owner|Property owner is not active on the confirmation date|Owner is not in the effective property roster/i,
    message: NO_ACTIVE_OWNER },
  { codes: ["owner_share_total_not_100"],
    message: "Owner shares must add up to 100%. Check the Ownership share (%) of each owner." },
  { codes: ["owner_allocation_queue_forbidden", "owner_event_allocation_forbidden", "owner_balance_generation_forbidden",
    "owner_distribution_forbidden", "owner_cash_event_forbidden", "owner_contribution_forbidden"],
    message: "You do not have access to owner money for this property. Ask a finance admin." },

  // ---------------------------------------------------------------- Rent and lease billing
  { pattern: /Complete (?:the )?Lease billing setup before generating rent|Resolve the Lease billing rules before (?:adding a charge|generating rent)|Approve a complete monthly rent policy before generating rent|Complete the (?:mid-period rent-change policy|rent due-day configuration) before generating rent|\blease_activation_billing_rules_required\b/i,
    message: BILLING_RULES_NOT_READY },
  { codes: ["historical_rent_invoice_not_eligible", "paid_rent_not_eligible"],
    pattern: /The Lease is not eligible for this rent month|Choose a completed historical rent month/i,
    message: "This rent bill cannot be changed here. Choose a rent bill from a month that has ended." },
  { pattern: /A future billing rule is already scheduled/i,
    message: "A future billing change is already saved for this lease. Change that one instead." },
  { pattern: /There is no unbilled future month in this Lease/i,
    message: "Every month of this lease already has a rent bill. Correct the rent bill instead." },
  { pattern: /Billing rules cannot change for this Lease status/i,
    message: "Billing rules cannot be changed for a lease in this status. Refresh the lease to check its status." },
  { codes: ["historical_rent_correction_blocked", "rent_change_requires_linked_review"],
    message: "This rent bill cannot be corrected yet. Check the problems shown in the preview first." },
  { codes: ["management_fee_correction_inputs_invalid"],
    message: "Check the management fee. Use no more than 2 decimals and keep the rent and due day the same." },

  // ---------------------------------------------------------------- Expenses
  { pattern: /The submitter cannot review the same expense|Owner opening submitter cannot review the same request/i,
    message: "You added this, so you cannot approve it. Ask your manager to review it." },
  { pattern: /Only the submitter or (?:Super Admin|an authorized Finance Manager) can (?:edit|cancel)/i,
    message: "Only the person who added this expense or a manager can change it. Ask your manager." },
  { pattern: /Only an approved (?:legacy )?expense(?: transaction)? can be (?:reversed|corrected)/i,
    message: "Only an approved expense can be reversed or corrected. Refresh the page to see its status." },
  { pattern: /Only a submitted expense(?: transaction)? can be (?:reviewed|approved)|Only a pending expense(?: transaction)? can be cancelled|Expense status changed; refresh|Expense submission changed during (?:review|reversal)/i,
    message: "This expense was changed after you opened it. Refresh the page to see its current status." },
  { pattern: /Upload a new receipt for the replacement/i,
    message: "A new receipt file is needed for this change. Upload the receipt again." },
  { pattern: /Choose an active Finance category for this cost|Choose an active tenant-billing category|Choose a compatible active (?:account|category account|deposit liability account|expense account|lease-charge account)/i,
    message: "The selected category or account is no longer active. Choose another one." },
  { pattern: /Choose one vendor or one-time external payee|Choose one existing person or one-time external payee|Selected payee is unavailable/i,
    message: "Check the Paid to field. Choose one person, or enter one External payee name." },
  { pattern: /^Choose Owner or Tenant\b/i,
    message: "Choose if the owner or the tenant pays for this expense." },
  { pattern: /Expense line \d+ (?:contains an invalid value|is incomplete or invalid)/i,
    message: "One expense line is missing details or has a wrong value. Check each line, then save again." },
  { pattern: /Expense rows need a property before posting|Petty cash expense needs a property before posting/i,
    message: "This expense has no Property. Choose a Property, then save again." },
  { pattern: /Keep the original expense property, unit, currency and customer attribution|A replacement must keep the original expense responsibility|A tenant correction must keep its original invoice, property, and unit/i,
    message: "You cannot change the property, unit or who pays when you edit this. Reverse it and add a new expense instead." },
  { pattern: /Explicit owner cash requires an owner expense line/i,
    message: "Owner money held can only pay owner expenses. Turn off Use owner funds held by management for this line." },

  // ---------------------------------------------------------------- Reasons
  { pattern: /\b[a-z_]+_reason_invalid\b|Review reason must contain between|Opening reason must contain between|^Reason is too long/i,
    message: REASON_NOT_VALID },

  // ---------------------------------------------------------------- Page is out of date
  { codes: ["historical_rent_preview_stale", "fee_payment_date_preview_stale", "bulk_rent_quote_changed", "paid_rent_changed",
    "rent_posting_setting_stale", "deposit_requirement_changed", "owner_close_input_changed_concurrently",
    "ownership_roster_changed", "renewal_term_changed", "continuation_term_changed", "lease_activation_stale_status",
    "owner_carryover_source_changed"],
    pattern: /\b[a-z_]+_sources_changed\b|\b[a-z_]+_correction_cash_changed\b|The billing rule changed after the page loaded|Unused preview expired or changed|Candidate snapshot changed|Deposit snapshot changed|Deposit scope changed|Deposit activity changed|Security deposit default changed|Lease lifecycle changed after this form was opened|Occupancy evidence changed after this (?:repair )?form was opened|Property changed since this editor was opened|Rent policy version changed during approval/i,
    message: CHANGED_SINCE_OPENED },
  { codes: ["rent_posting_setting_busy", "deposit_requirement_busy"],
    message: "Someone else is saving this right now. Try again in a minute.", retryable: true },
  { codes: ["idempotency_key_reused", "fee_payment_date_idempotency_conflict"],
    pattern: /^Conflicting (?:Chart account|Finance category|paid expense|direct expense posting|expense replacement|legacy expense correction) (?:idempotency )?request|^Conflicting tenant expense submission intent/i,
    message: SENT_WITH_OTHER_DETAILS },

  // ---------------------------------------------------------------- Sign-in
  { codes: ["privileged_email_step_up_required"],
    message: "Verify your email first. Then try again." },
  { pattern: /^Not authenticated\b/i,
    message: "You were signed out. Sign in again, then try again." },

  // ---------------------------------------------------------------- Missing records (broad, keep last)
  { codes: ["owner_distribution_not_found", "owner_payment_not_found", "tenant_payment_not_found", "owner_close_revision_not_found",
    "owner_close_series_not_found", "owner_statement_revision_not_found"],
    pattern: /^(?:Expense transaction|Expense submission|Tenant invoice payment|Owner invoice|Owner collection confirmation|Deposit event|Deposit reversal|Lease deposit|Petty cash account|Open petty cash period|Petty cash period) not found\b/i,
    message: NOT_FOUND },

  // ---------------------------------------------------------------- Closed financial month (broad, keep last)
  { codes: ["financial_month_locked"], pattern: /\b(?:financial\s+)?(?:month|period)\s+is\s+(?:locked|closed)\b|month_locked|month_closed/i,
    message: FINANCE_MONTH_CLOSED_MESSAGE },
];
