import { expect, it } from "vitest";
import { getLeasePriceMonths, splitLeasePrice } from "./lease-price";

const term = (startDate: string, endDate: string, status: "active" | "expired" | "upcoming") => ({ endDate, startDate, status });

it("splits the total into rent and parking without rounding drift", () => {
  expect(splitLeasePrice(700, 25)).toEqual({ parking: 25, rent: 675 });
  expect(splitLeasePrice(700.1, 0.2)).toEqual({ parking: 0.2, rent: 699.9 });
  expect(splitLeasePrice(700, 0)).toEqual({ parking: 0, rent: 700 });
  expect(splitLeasePrice(25, 25)).toBeNull();
  expect(splitLeasePrice(Number.NaN, 0)).toBeNull();
});

it("offers next month back to the start of the lease, without closed months", () => {
  expect(getLeasePriceMonths([
    term("2026-09-15", "2026-11-30", "expired"),
    term("2026-12-01", "2027-01-31", "active"),
    term("2027-02-01", "2028-01-31", "upcoming"),
  ], "2026-12-26", ["2026-10"])).toEqual(["2027-01-01", "2026-12-01", "2026-11-01"]);
});

it("does not offer a month after the lease ends", () => {
  expect(getLeasePriceMonths([term("2026-11-01", "2026-12-31", "active")], "2026-12-26")).toEqual(["2026-12-01", "2026-11-01"]);
  expect(getLeasePriceMonths([term("2026-12-01", "infinity", "active")], "2026-12-26")).toEqual(["2027-01-01", "2026-12-01"]);
  expect(getLeasePriceMonths([], "2026-12-26")).toEqual([]);
});
