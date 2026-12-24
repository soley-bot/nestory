import { describe, expect, it } from "vitest";
import { getStartBlockedReason } from "@/features/leases/components/lease-form";

const lease = {
  canStart: true,
  leaseEndDate: "2027-07-15",
  leaseStartDate: "2026-08-16",
  moveInDate: "2026-08-20",
  today: "2026-12-23",
};

describe("starting a new lease", () => {
  it("allows a move-in date in the past or today", () => {
    expect(getStartBlockedReason(lease)).toBeUndefined();
    expect(getStartBlockedReason({ ...lease, moveInDate: "2026-12-23" })).toBeUndefined();
  });

  it.each([
    ["the login cannot start leases", { canStart: false }, /login cannot start/],
    ["the lease starts later", { leaseStartDate: "2027-01-01" }, /starts on a later date/],
    ["the tenant moves in later", { moveInDate: "2027-01-01" }, /starts on a later date/],
    ["the lease is already over", { leaseEndDate: "2026-12-01" }, /already ended/],
  ])("keeps it as a draft when %s", (_label, change, reason) => {
    expect(getStartBlockedReason({ ...lease, ...change })).toMatch(reason);
  });
});
