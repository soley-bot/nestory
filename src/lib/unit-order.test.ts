import { describe, expect, it } from "vitest";
import { compareUnitNames, summarizeUnitNames } from "./unit-order";

describe("unit order", () => {
  it("reads numbers as numbers and puts missing units last", () => {
    expect([null, "Embassy Central #1002", "Embassy Central #802", "#27E4 St. 136", "#7E1 St. 100"].sort(compareUnitNames))
      .toEqual(["#7E1 St. 100", "#27E4 St. 136", "Embassy Central #802", "Embassy Central #1002", null]);
  });

  it("names a few units and counts the rest", () => {
    expect(summarizeUnitNames([])).toBe("");
    expect(summarizeUnitNames(["B10", "B2"])).toBe("B2, B10");
    expect(summarizeUnitNames(["B10", "B2", "A1", "C1"])).toBe("A1, B2 and 2 more");
  });
});
