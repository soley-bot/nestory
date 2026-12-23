/* @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: vi.fn() }));

import { billsAfterLeaseEnd, leasesNeedingRenewal } from "@/features/leases/data/lease-endings";
import { LateBillNotice, LeaseEndingNotice } from "./lease-ending-reminder";

afterEach(cleanup);

const term = (end_date: string, status = "active") => ({ archived_at: null, end_date, status });
const lease = (id: string, unit: string, terms: ReturnType<typeof term>[]) => ({
  id,
  lease_terms: terms,
  units: { unit_number: unit },
});

describe("lease ending reminder", () => {
  it("lists leases that ended or end within 30 days, soonest first", () => {
    const rows = leasesNeedingRenewal([
      lease("later", "A1", [term("2027-01-22")]),
      lease("too-late", "A2", [term("2027-01-23")]),
      lease("past", "A3", [term("2026-12-01")]),
      lease("renewed", "A4", [term("2026-12-31"), term("2027-12-31", "upcoming")]),
      lease("open", "A5", [term("infinity")]),
      lease("replaced", "A6", [term("2026-12-31", "superseded"), term("2027-06-30")]),
    ], "2026-12-23");
    expect(rows.map((row) => row.leaseId)).toEqual(["past", "later"]);
  });

  it("names the unit, the day and what to do", () => {
    render(<LeaseEndingNotice leases={[
      { endDate: "2026-12-01", leaseId: "one", unitLabel: "A3" },
      { endDate: "2026-12-31", leaseId: "two", unitLabel: "A1" },
    ]} today="2026-12-23" />);
    expect(screen.getByText("2 leases need a decision")).toBeTruthy();
    expect(screen.getByRole("link", { name: "A1" }).getAttribute("href")).toBe("/leases/two");
    expect(screen.getByText(/ended 01 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/ends 31 Dec 2026/)).toBeTruthy();
  });

  it("finds only unpaid bills for months after the lease ended", () => {
    const bills = billsAfterLeaseEnd(
      [lease("ended", "J1", [term("2026-12-01", "superseded"), term("2026-11-30", "terminated")])],
      [
        { billing_period_start: "2026-11-01", id: "nov", lease_id: "ended" },
        { billing_period_start: "2026-12-01", id: "dec", lease_id: "ended" },
      ],
    );
    expect(bills.map((bill) => bill.invoiceId)).toEqual(["dec"]);
    render(<LateBillNotice bills={bills} />);
    expect(screen.getByRole("link", { name: "J1, Dec 2026" }).getAttribute("href")).toBe("/rent-income?invoiceId=dec");
  });

  it("stays hidden when nothing needs a decision", () => {
    const { container } = render(<LeaseEndingNotice leases={[]} today="2026-12-23" />);
    expect(container.innerHTML).toBe("");
  });
});
