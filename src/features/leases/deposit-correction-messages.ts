type DatabaseError = { message: string; details?: string | null; code?: string | null };

/**
 * Plain words for the database reasons a deposit fix or remove can be refused.
 * The screen prevents most of these before saving; this is the safety net.
 * Each message says that nothing changed and what to do next.
 */
export function depositCorrectionErrorMessage(error: DatabaseError): string {
  const text = `${error.message} ${error.details ?? ""}`;
  if (/Financial month is locked|financial_month_locked/i.test(text)) {
    return "That month is closed, so this entry cannot change. Ask a finance admin to reopen the month. Nothing was changed.";
  }
  if (/already reversed/i.test(text)) {
    return "This entry was already fixed or removed. Close this box to see the latest history. Nothing else was changed.";
  }
  if (/Reversal would create a negative held deposit balance|historical held balance negative/i.test(text)) {
    return "Some of this deposit money was already refunded or kept. Fix or remove that later entry first. Nothing was changed.";
  }
  if (/exceeds held deposit balance/i.test(text)) {
    return "This is more than the deposit money held on that date. Check the amount and the date. Nothing was changed.";
  }
  if (/Deposit receipts exceed/i.test(text)) {
    return "The deposit received would be more than the deposit amount on the lease. Check the amount. Nothing was changed.";
  }
  if (/deposit_correction_blocked_by_later_entry/.test(text)) {
    return "Part of this deposit was already refunded or kept. Remove that later entry first, fix this one, then add the later entry again. Nothing was changed.";
  }
  if (/deposit_correction_no_change/.test(text)) {
    return "Nothing is different from the old entry. Change the date, amount, type, note or account first.";
  }
  if (/deposit_correction_unsupported_type/.test(text)) {
    return "Deposit used for rent is undone from the rent bill, not here. Nothing was changed.";
  }
  if (/financial_date_before_start|before.*financial start/i.test(text)) {
    return "This date is before the books in the app start. Choose a later date. Nothing was changed.";
  }
  if (/Conflicting financial idempotency request/i.test(text)) {
    return "This form was already saved with different details. Close this box and open the entry again. Nothing was changed.";
  }
  if (/Not authorized|row-level security|42501/.test(text) || error.code === "42501") {
    return "Only a super admin can fix or remove deposit entries. Ask your manager. Nothing was changed.";
  }
  if (/Deposit event not found|Lease deposit not found/i.test(text)) {
    return "This entry is no longer there. Close this box to see the latest history. Nothing was changed.";
  }
  return "The deposit entry could not be saved. Nothing was changed. Close this box, open the entry again and try once more. If it happens again, ask your manager.";
}
