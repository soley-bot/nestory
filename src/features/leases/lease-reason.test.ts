import { describe, expect, it } from "vitest";
import { optionalReasonSchema } from "./lease-reason";

describe("optionalReasonSchema", () => {
  it.each([
    ["", "No reason given"],
    ["   ", "No reason given"],
    ["Left", "Left (staff note)"],
    ["Tenant moved out early", "Tenant moved out early"],
  ])("stores %j as %j", (typed, stored) => {
    expect(optionalReasonSchema.parse(typed)).toBe(stored);
  });

  it("refuses a reason that is too long", () => {
    expect(optionalReasonSchema.safeParse("a".repeat(501)).success).toBe(false);
  });
});
