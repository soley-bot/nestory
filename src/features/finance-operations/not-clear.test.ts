import { describe, expect, it } from "vitest";

import { readNotClearRequest, withNotClearMessage } from "./not-clear";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("Not clear choices", () => {
  it("is clear when nothing is ticked", () => {
    expect(readNotClearRequest(form({}), "2026-10-15")).toBeNull();
  });
  it("needs the 1st when the day is not known", () => {
    expect(readNotClearRequest(form({ dayUnknown: "1" }), "2026-10-15")).toEqual({
      error: "Choose the month. The entry is saved on the 1st of that month.",
    });
    expect(readNotClearRequest(form({ dayUnknown: "1" }), "2026-10-01")).toEqual({ dayUnknown: true, note: null });
  });
  it("uses a default note when Not clear has no text", () => {
    expect(readNotClearRequest(form({ notClear: "1", notClearNote: " " }), "2026-10-15")).toEqual({
      dayUnknown: false, note: "Check this entry",
    });
    expect(readNotClearRequest(form({ notClear: "1", notClearNote: " Paid by owner? " }), "2026-10-15")).toEqual({
      dayUnknown: false, note: "Paid by owner?",
    });
  });
  it("adds a short line to the success message", () => {
    expect(withNotClearMessage("Payment recorded.", null, false)).toBe("Payment recorded.");
    expect(withNotClearMessage("Payment recorded.", { dayUnknown: true, note: null }, true)).toBe("Payment recorded. Added to Not clear.");
    expect(withNotClearMessage("Payment recorded.", { dayUnknown: true, note: null }, false)).toContain("Tell your manager");
  });
});
