// @vitest-environment jsdom
import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { failureReason, PilotAttemptMonitor, reportActionFailure, reportBlockedAttempt, useBlockedAction } from "./blocked-attempt-client";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reports only a newly rejected submit, without sending its data or duplicating renders", () => {
  const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  const old = { status: "error", message: "stale" };
  render(<PilotAttemptMonitor />);
  const { rerender } = renderHook((state) => useBlockedAction("payment_record", state), { initialProps: old });
  expect(send).not.toHaveBeenCalled();
  const failed = { status: "error", message: "Not enough owner cash. Private reference 123.", fieldErrors: { rent: ["secret"] } };
  rerender(failed);
  rerender(failed);
  rerender({ status: "success", message: "Saved" });
  expect(send).toHaveBeenCalledExactlyOnceWith("/api/workspace/blocked-attempt", {
    method: "POST", headers: { "Content-Type": "application/json" },
    referrerPolicy: "origin", redirect: "error", keepalive: true, credentials: "same-origin",
    body: JSON.stringify({ operation: "payment_record", reason: "insufficient_funds", stage: "save" }),
  });
});

it("keeps a failed PDF separate from a failed payment and an uncertain save", () => {
  const send = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  render(<PilotAttemptMonitor />);
  const { rerender } = renderHook((state: unknown) => useBlockedAction("payment_fix", state));
  rerender({ status: "success", publicationStatus: "failed", paymentId: "private", message: "receipt unavailable" });
  rerender({ status: "error", message: "We couldn’t confirm the change. Check payment history before trying again." });
  expect(send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { operation: "payment_fix", reason: "document_failed", stage: "follow_up" },
    { operation: "payment_fix", reason: "save_unconfirmed", stage: "save" },
  ]);
});

it("only runs when mounted, coalesces bursts, then allows another attempt even after a transport failure", () => {
  vi.useFakeTimers();
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("unavailable"); });
  const attempt = () => reportActionFailure("owner_deduction", "The month is locked.");
  attempt();
  expect(send).not.toHaveBeenCalled();
  const { unmount } = render(<PilotAttemptMonitor />);
  attempt();
  attempt();
  expect(send).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2500);
  attempt();
  unmount();
  attempt();
  expect(send).toHaveBeenCalledTimes(2);
});

it("ignores malformed additions and strips the path, query and fragment from native validation events", () => {
  const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  window.history.replaceState(null, "", "/rent-income/private?unit=secret#owner");
  render(<PilotAttemptMonitor />);
  const attempt = { operation: "form", stage: "validation", reason: "required_field" } as const;
  const extra = { ...attempt, amount: 123 };
  reportBlockedAttempt(extra);
  expect(send).not.toHaveBeenCalled();
  reportBlockedAttempt(attempt);
  expect(send.mock.calls[0][1]?.body).toEqual(JSON.stringify({ operation: "finance", reason: "required_field", stage: "validation" }));
});

it.each([
  ["The owner could not be matched on both dates. Check the owner record before trying again.", "owner_mismatch"],
  ["An owner statement is closed.", "period_locked"],
  ["This receipt already funds another payment.", "dependent_entry"],
  ["The amount is higher than the unpaid balance.", "invalid_amount"],
  ["This was already posted.", "duplicate_risk"],
  ["Update blocked.", "blocked"],
  ["The change could not be confirmed.", "save_unconfirmed"],
  ["The system was busy, so this was not saved. Try again in a minute.", "busy"],
])("groups %s without passing along free text", (message, category) => {
  expect(failureReason(message)).toBe(category);
});
