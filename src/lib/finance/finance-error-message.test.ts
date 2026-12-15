import { describe, expect, it } from "vitest";
import { FINANCE_ERROR_CATALOG } from "@/lib/finance/finance-error-catalog";
import {
  FINANCE_ERROR_FALLBACK,
  financeErrorMessage,
  resolveFinanceError,
} from "@/lib/finance/finance-error-message";

const BANNED_WORDS = [
  "allocation", "authoritative", "idempotency", "reconcile", "ledger", "settlement", "rpc",
  "transaction", "invariant", "remediation", "roster", "lifecycle",
];

describe("financeErrorMessage", () => {
  it.each([
    ["Reversal date cannot be before the original payment date", undefined],
    ["insufficient_authoritative_held_cash", "P0001"],
    ["owner_allocation_queue_forbidden", "42501"],
    ["financial_date_before_start", "P0001"],
    ["owner_distribution_date_in_future", "22023"],
    ["dependent_owner_cash:{\"x\":1}", "23514"],
    ["Tenant invoice payment is already reversed", "P0001"],
    ["Expense line 2 contains an invalid value", "P0001"],
  ])("maps the real error %s to a plain message", (message, code) => {
    const result = resolveFinanceError({ code, message, details: null, hint: null });
    expect(result.matched).toBe(true);
    expect(result.message).not.toBe(FINANCE_ERROR_FALLBACK);
    expect(result.message).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  });

  it("maps a raw PostgREST error object", () => {
    const message = financeErrorMessage({ code: "P0001", message: "financial_month_locked", details: null, hint: null });
    expect(message).toMatch(/month is closed/i);
  });

  it("reads tokens from details when the message is broad", () => {
    const message = financeErrorMessage({
      code: "55000",
      message: "historical_rent_correction_blocked",
      details: "[{\"code\":\"historical_rent_dependent_owner_cash\"}]",
      hint: null,
    });
    expect(message).toMatch(/already used/i);
  });

  it("treats a statement timeout as retryable", () => {
    const result = resolveFinanceError({ code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null });
    expect(result.retryable).toBe(true);
    expect(result.message).toContain("Try again");
  });

  it("gives the safe fallback for an unknown error", () => {
    expect(financeErrorMessage({ code: "XX000", message: "something nobody has seen" })).toBe(FINANCE_ERROR_FALLBACK);
    expect(financeErrorMessage(null)).toBe(FINANCE_ERROR_FALLBACK);
  });

  it("lets caller rules win over the catalog", () => {
    const message = financeErrorMessage("insufficient_authoritative_held_cash", {
      rules: [{ codes: ["insufficient_authoritative_held_cash"], message: "Form message." }],
    });
    expect(message).toBe("Form message.");
  });
});

describe("FINANCE_ERROR_CATALOG messages", () => {
  it.each(FINANCE_ERROR_CATALOG.map((rule) => [rule.message]))("is plain staff language: %s", (message) => {
    expect(message).not.toMatch(/\b[a-z0-9]+_[a-z0-9_]+\b/i);
    expect(message).not.toMatch(/^[A-Za-z_]+:/);
    expect(message).not.toContain(":");
    expect(message.length).toBeLessThanOrEqual(220);
    expect(message.split(/(?<=\.)\s+/).filter(Boolean).length).toBeLessThanOrEqual(2);
    for (const word of BANNED_WORDS) expect(message.toLowerCase()).not.toContain(word);
  });

  it("every rule can match something", () => {
    for (const rule of FINANCE_ERROR_CATALOG) {
      expect(Boolean(rule.codes?.length || rule.pattern || rule.sqlStates?.length)).toBe(true);
    }
  });
});
