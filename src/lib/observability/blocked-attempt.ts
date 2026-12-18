// Only fixed categories may cross the wire. No form data, URLs, free text or record IDs.
const operations = [
  "form", "finance", "balances", "leases", "properties", "units", "people", "ledger", "reports",
  "payment_fix", "payment_remove", "payment_record", "payment_route", "transaction_remove",
  "management_fee", "fee_date", "rent_correction", "rent_generation", "expense", "expense_review", "document", "invoice",
  "deposit", "deposit_credit", "clear_flag", "owner_deduction", "owner_correction",
  "owner_statement", "owner_timing", "owner_cash", "lease_billing", "lease_lifecycle",
] as const;
const reasons = [
  "required_field", "invalid_field", "invalid_date", "future_date", "no_change", "session_changed",
  "unavailable", "blocked", "save_unconfirmed", "document_failed", "permission", "period_locked",
  "duplicate_risk", "insufficient_funds", "dependent_entry", "stale_record", "busy", "invalid_amount", "owner_mismatch",
] as const;
const stages = ["open", "validation", "preview", "save", "follow_up"] as const;

export type BlockedAttempt = {
  operation: typeof operations[number];
  reason: typeof reasons[number];
  stage: typeof stages[number];
};

function allowed<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function parseBlockedAttempt(value: unknown): BlockedAttempt | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) return null;
  const { operation, reason, stage } = value as Partial<BlockedAttempt>;
  if (!allowed(operations, operation) || !allowed(reasons, reason) || !allowed(stages, stage)) return null;
  return { operation, reason, stage };
}
