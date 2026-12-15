import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixLeaseDepositEventAction, removeLeaseDepositEventAction } from "./deposit-correction-actions";
import { depositCorrectionErrorMessage } from "./deposit-correction-messages";
import { requirePermission } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: vi.fn() }));
const rpc = vi.fn();

const eventId = "00000000-0000-4000-8000-000000000003";
const accountId = "00000000-0000-4000-8000-000000000002";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("deposit fix and remove actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requirePermission).mockResolvedValue({ organizationId: "org-a" } as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue({ rpc } as never);
    rpc.mockResolvedValue({ data: {}, error: null });
  });

  it("removes an entry with only its id, a reason and a retry key", async () => {
    const result = await removeLeaseDepositEventAction({}, form({ eventId, idempotencyKey: "deposit-remove:1", reason: "Entered twice" }));
    expect(result).toEqual({ status: "success", message: "Deposit entry removed. The history keeps a record of it." });
    expect(requirePermission).toHaveBeenCalledExactlyOnceWith("leases.change_terms");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("correct_lease_deposit_event", {
      p_organization_id: "org-a", p_event_id: eventId, p_reason: "Entered twice",
      p_new_event_type: null, p_new_event_date: null, p_new_amount: null,
      p_new_reference: null, p_liability_account_id: null, p_idempotency_key: "deposit-remove:1",
    });
  });

  it("asks for a reason before calling the database", async () => {
    const result = await removeLeaseDepositEventAction({}, form({ eventId, idempotencyKey: "deposit-remove:1", reason: "" }));
    expect(result).toEqual({ status: "error", message: "Choose a reason first." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("fixes an entry with the corrected details in one database call", async () => {
    const result = await fixLeaseDepositEventAction({}, form({
      amount: "450.50", eventDate: "2026-10-01", eventId, eventType: "received",
      idempotencyKey: "deposit-fix:1", liabilityAccountId: accountId, reason: "Wrong date, Wrong amount", reference: " RCPT-1 ",
    }));
    expect(result).toEqual({ status: "success", message: "Deposit entry fixed." });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("correct_lease_deposit_event", {
      p_organization_id: "org-a", p_event_id: eventId, p_reason: "Wrong date, Wrong amount",
      p_new_event_type: "received", p_new_event_date: "2026-10-01", p_new_amount: 450.5,
      p_new_reference: "RCPT-1", p_liability_account_id: accountId, p_idempotency_key: "deposit-fix:1",
    });
  });

  it("rejects a zero or badly written amount in plain words", async () => {
    for (const amount of ["0", "12.345", "abc"]) {
      const result = await fixLeaseDepositEventAction({}, form({
        amount, eventDate: "2026-10-01", eventId, eventType: "received",
        idempotencyKey: "deposit-fix:1", liabilityAccountId: accountId, reason: "Wrong amount", reference: "",
      }));
      expect(result.status).toBe("error");
      expect(result.message).toMatch(/amount/);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("turns a closed month into a plain message that says nothing changed", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Financial month is locked", code: "55000" } });
    const result = await removeLeaseDepositEventAction({}, form({ eventId, idempotencyKey: "deposit-remove:1", reason: "Entered twice" }));
    expect(result).toEqual({
      status: "error",
      message: "That month is closed, so this entry cannot change. Ask a finance admin to reopen the month. Nothing was changed.",
    });
  });
});

describe("deposit correction messages", () => {
  it.each([
    ["Deposit event is already reversed", /already fixed or removed/],
    ["Reversal would create a negative held deposit balance", /already refunded or kept/],
    ["Deposit event would make historical held balance negative", /already refunded or kept/],
    ["Refunded exceeds held deposit balance", /more than the deposit money held/],
    ["Deposit receipts exceed the currently unheld obligation", /more than the deposit amount/],
    ["deposit_correction_blocked_by_later_entry", /Remove that later entry first/],
    ["deposit_correction_no_change", /Change the date, amount, type, note or account first/],
    ["Not authorized", /Only a super admin/],
    ["something unexpected", /Nothing was changed/],
  ])("explains %s", (message, expected) => {
    expect(depositCorrectionErrorMessage({ message })).toMatch(expected);
  });

  it("never shows database words to staff", () => {
    for (const message of ["deposit_correction_invalid", "Deposit event not found", "random failure"]) {
      expect(depositCorrectionErrorMessage({ message })).not.toMatch(/_|deposit event|reversal/i);
    }
  });
});
