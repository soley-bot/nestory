import { financialWriteError } from "@/lib/finance/financial-write-context";
import { FINANCE_ERROR_CATALOG } from "@/lib/finance/finance-error-catalog";

/**
 * One place that turns a database or server error from a finance command into a
 * short, plain-English message for staff. Staff never see codes, SQL text or
 * snake_case words. Each message says what is wrong and one next step.
 *
 * Order: the caller's own rules (for one form) → session rules → the shared
 * catalog of known database errors → generic database conditions (busy, changed
 * at the same time, no permission) → a safe fallback.
 */

export type DatabaseErrorLike =
  | { code?: string | null; details?: string | null; hint?: string | null; message?: string | null }
  | string
  | null
  | undefined;

export type NormalizedFinanceError = {
  code: string;
  /** message + details + hint in one string, for matching only. */
  text: string;
  /** The first token of the message, e.g. "financial_month_locked" from "financial_month_locked: …". */
  token: string;
};

export type FinanceErrorRule = {
  /** Exact token(s) the database raises, e.g. "financial_month_locked". */
  codes?: readonly string[];
  /** Pattern matched against message + details + hint. */
  pattern?: RegExp;
  /** SQLSTATE codes, e.g. "57014". */
  sqlStates?: readonly string[];
  message: string;
  /** Set when trying the same thing again a little later can work (busy database). */
  retryable?: boolean;
};

export type FinanceErrorResult = { message: string; retryable: boolean; matched: boolean };

export const FINANCE_ERROR_FALLBACK =
  "This was not saved. Refresh the page and check the details. If it still does not work, ask a finance admin.";

export const FINANCE_BUSY_MESSAGE =
  "The system was busy, so this was not saved. Try again in a minute.";

export function normalizeFinanceError(error: DatabaseErrorLike): NormalizedFinanceError {
  if (!error) return { code: "", text: "", token: "" };
  if (typeof error === "string") return { code: "", text: error, token: firstToken(error) };
  const message = error.message ?? "";
  const text = [message, error.details ?? "", error.hint ?? ""].filter(Boolean).join(" | ");
  return { code: error.code ?? "", text, token: firstToken(message) };
}

function firstToken(message: string) {
  return message.trim().split(/[:\s]/, 1)[0] ?? "";
}

export function matchFinanceErrorRule(rule: FinanceErrorRule, error: NormalizedFinanceError) {
  if (rule.codes?.includes(error.token)) return true;
  if (rule.sqlStates && error.code && rule.sqlStates.includes(error.code)) return true;
  return rule.pattern ? rule.pattern.test(error.text) : false;
}

/** Generic database conditions. Checked after the catalog so specific messages win. */
const GENERIC_RULES: readonly FinanceErrorRule[] = [
  { sqlStates: ["57014"], pattern: /statement timeout|canceling statement/i, message: FINANCE_BUSY_MESSAGE, retryable: true },
  { sqlStates: ["55P03"], pattern: /lock_not_available|could not obtain lock|lock timeout/i, message: FINANCE_BUSY_MESSAGE, retryable: true },
  { sqlStates: ["40001", "40P01"], pattern: /serialization|deadlock|could not serialize/i,
    message: "Someone changed this at the same time. Refresh the page and try again.", retryable: true },
  { sqlStates: ["23505"], pattern: /duplicate key|already exists/i,
    message: "This was already saved. Refresh the page to see it before you add it again." },
  { sqlStates: ["42501"], pattern: /permission denied|not authori[sz]ed|forbidden/i,
    message: "You do not have permission to do this. Ask a finance admin." },
  { sqlStates: ["PGRST301", "PGRST303"], pattern: /JWT expired|jwt expired/i,
    message: "You were signed out. Sign in again, then try again." },
  { pattern: /fetch failed|ECONNRESET|ETIMEDOUT|network/i,
    message: "The connection dropped, so this may not be saved. Refresh the page and check before you try again." },
];

export function resolveFinanceError(
  error: DatabaseErrorLike,
  options: { rules?: readonly FinanceErrorRule[]; fallback?: string } = {},
): FinanceErrorResult {
  const normalized = normalizeFinanceError(error);
  for (const rule of options.rules ?? []) {
    if (matchFinanceErrorRule(rule, normalized)) return { message: rule.message, retryable: Boolean(rule.retryable), matched: true };
  }
  const session = financialWriteError(normalized.text);
  if (session) return { message: session, retryable: false, matched: true };
  for (const rule of FINANCE_ERROR_CATALOG) {
    if (matchFinanceErrorRule(rule, normalized)) return { message: rule.message, retryable: Boolean(rule.retryable), matched: true };
  }
  for (const rule of GENERIC_RULES) {
    if (matchFinanceErrorRule(rule, normalized)) return { message: rule.message, retryable: Boolean(rule.retryable), matched: true };
  }
  return { message: options.fallback ?? FINANCE_ERROR_FALLBACK, retryable: false, matched: false };
}

/** Plain-English message for staff. Use this for every finance command error shown on screen. */
export function financeErrorMessage(
  error: DatabaseErrorLike,
  options: { rules?: readonly FinanceErrorRule[]; fallback?: string; where?: string } = {},
): string {
  const result = resolveFinanceError(error, options);
  if (!result.matched) logUnmappedFinanceError(options.where, error);
  return result.message;
}

/**
 * Keeps the raw error in server logs so we can add a plain message for it later.
 * Never shown to staff. Logs only the database code and text, no form values.
 */
export function logUnmappedFinanceError(where: string | undefined, error: DatabaseErrorLike) {
  if (typeof window !== "undefined" || process.env.NODE_ENV === "test") return;
  const normalized = normalizeFinanceError(error);
  console.warn("[finance-error] unmapped", JSON.stringify({ code: normalized.code, text: normalized.text.slice(0, 300), where: where ?? "" }));
}
