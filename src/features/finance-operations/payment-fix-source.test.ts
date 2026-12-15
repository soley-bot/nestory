import { describe, expect, it } from "vitest";
import { correctedAllocations } from "./payment-fix-source";

const two = [{ lineId: "rent", amount: 300 }, { lineId: "water", amount: 200 }];

describe("correctedAllocations", () => {
  it("keeps the same split when the amount is the same", () => {
    expect(correctedAllocations(two, 500)).toEqual([{ lineId: "rent", amount: 30000 }, { lineId: "water", amount: 20000 }]);
  });
  it("takes a lower amount off the last charges first", () => {
    expect(correctedAllocations(two, 250)).toEqual([{ lineId: "rent", amount: 25000 }]);
    expect(correctedAllocations(two, 450.5)).toEqual([{ lineId: "rent", amount: 30000 }, { lineId: "water", amount: 15050 }]);
  });
  it("moves the whole amount when only one charge was paid", () => {
    expect(correctedAllocations([{ lineId: "water", amount: 40 }], 45)).toEqual([{ lineId: "water", amount: 4500 }]);
  });
  it("uses the normal order for a higher amount across several charges", () => {
    expect(correctedAllocations(two, 600)).toEqual([]);
  });
});
