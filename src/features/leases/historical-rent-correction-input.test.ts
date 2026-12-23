import { describe, expect, it } from "vitest";
import {
  parseHistoricalRentCorrectionInput,
  historicalRentCorrectionErrorMessage,
} from "@/features/leases/historical-rent-correction-input";

const validInput = {
  correctedDueDay: "10",
  correctedRentAmount: "850.25",
  idempotencyKey: "historical-rent:12345678",
  invoiceId: "11111111-1111-4111-8111-111111111111",
  previewHash: "a".repeat(64),
  reason: "Signed lease addendum confirms the issued rent was wrong.",
};

describe("historical rent correction input", () => {
  it("accepts exact two-decimal money and a confirmed preview", () => {
    expect(parseHistoricalRentCorrectionInput(validInput)).toEqual({
      data: {
        correctedDueDay: 10,
        correctedRentAmount: 850.25,
        idempotencyKey: "historical-rent:12345678",
        invoiceId: "11111111-1111-4111-8111-111111111111",
        previewHash: "a".repeat(64),
        reason: "Signed lease addendum confirms the issued rent was wrong.",
      },
      success: true,
    });
  });

  it.each([
    ["correctedRentAmount", "0", "Enter a rent amount greater than zero."],
    ["correctedRentAmount", "1.001", "Use no more than two decimal places."],
    ["correctedDueDay", "32", "Enter a due day from 1 to 31."],
    ["reason", "short", "Explain the correction in at least 8 characters."],
    ["previewHash", "", "Preview this correction again before applying it."],
  ] as const)("rejects invalid %s", (field, value, message) => {
    const result = parseHistoricalRentCorrectionInput({
      ...validInput,
      [field]: value,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors[field]).toContain(message);
    }
  });

  it.each([
    ["historical_rent_preview_stale", "changed after the preview"],
    ["historical_rent_dependent_owner_cash", "already used for an owner charge"],
    ["historical_rent_tenant_credit_unsupported", "lower than the money already received"],
    ["historical_rent_payment_account_unavailable", "account that received this payment"],
    ["historical_rent_owner_roster_changed", "owner of this property changed"],
    ["privileged_email_step_up_required", "Check your email"],
    ["financial_month_locked", "This month is closed"],
    ["historical_rent_owner_close_reopen_required", "owner statement for this month is closed"],
    ["historical_rent_settlement_owner_effect_missing", "not shared to the owner yet"],
    ["historical_rent_lineage_unsupported", "cannot be corrected again here"],
    ["insufficient_authoritative_held_cash", "would make the owner's money for this month go below zero"],
    ["management_fee_held_insufficient_cash", "not enough owner money left"],
  ] as const)("maps %s to operator copy", (databaseMessage, expected) => {
    expect(
      historicalRentCorrectionErrorMessage({ message: databaseMessage }),
    ).toContain(expected);
  });
});

describe("historical rent errors staff see", () => {
  it("never shows raw database text and falls back to a plain message", () => {
    const message = historicalRentCorrectionErrorMessage({ code: "P0001", message: "some_new_guard_failed: internal detail" });
    expect(message).toBe("The rent was not changed. Preview again and check the list of problems.");
    expect(message).not.toMatch(/[a-z]+_[a-z_]+/);
  });
  it("uses the SQLSTATE code for a busy database", () => {
    expect(historicalRentCorrectionErrorMessage({ code: "57014", message: "canceling statement due to statement timeout" })).toMatch(/busy/i);
  });
  it("maps the Pilot held money error to a plain message", () => {
    const message = historicalRentCorrectionErrorMessage({ code: "23514", message: "insufficient_authoritative_held_cash" });
    expect(message).toBe("This change would make the owner's money for this month go below zero. Check Pay owner and expenses for this month, then preview again.");
  });
});
