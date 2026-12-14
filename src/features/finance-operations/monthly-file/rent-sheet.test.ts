import { describe, expect, it } from "vitest";
import { guessRentMonth, planRentImport, readRentSheet, rentMonthLabel, rentPaymentKey, rentPaymentReference, type RentFileBill } from "./rent-sheet";

const header = ["No.", "Code", "Owner Name/Property Name", "Unit ID", "Rental Fee", "Collect Payment", "Payment \r\nDate", "Detail of rent collected"];
const sheets = [{
  name: "Rent Collect",
  rows: [
    [],
    header,
    [1, "PM-0001", "Owner", "House St. 65", 700, 700, 46325, "Monthly rent in Nov"],
    [2, "PM-0001", "Owner", "House E0", 600, 600, 46344, "Monthly rent in Nov"],
    [3, "PM-0002", "Owner", "Tower #1303", 900, 925, 46326, "Over charge 25$ for parking"],
    [4, "PM-0002", "Owner", "Tower #2806", 1300, 1300, 46327, "Monthly rent in Nov"],
    [5, "PM-0003", "Owner", "Villa", 850, 850, 46336, "Monthly rent in Nov"],
    [6, "PM-0099", "Owner", "New flat", 500, 66.67, 46353, "Pro-rate"],
    [7, "PM-0003", "Owner", "Villa", 850, 0, 46336, "nothing collected"],
    [8, "PM-0001", "Owner", "House St. 65", 700, 700, "soon", "No date"],
    ["Total", null, null, null, null, 4441.67],
  ],
}];
const lines = readRentSheet(sheets)!;
const bill = (id: string, propertyId: string, unitId: string, totalAmount: number, balanceDue: number, collectionRoute: RentFileBill["collectionRoute"] = "through_ips"): RentFileBill =>
  ({ balanceDue, collectionRoute, id, invoiceNumber: `INV-${id}`, paymentCount: 0, propertyId, totalAmount, unitId });
const options = {
  properties: [{ id: "p1", label: "House — PM-0001" }, { id: "p2", label: "Tower — PM-0002" }, { id: "p3", label: "Villa — PM-0003" }],
  units: [
    { id: "u1", label: "Unit House St. 65 — PM-0001", propertyId: "p1" }, { id: "u2", label: "Unit House E0 — PM-0001", propertyId: "p1" },
    { id: "u3", label: "Unit Tower #1303 — PM-0002", propertyId: "p2" }, { id: "u4", label: "Unit Tower #2806 — PM-0002", propertyId: "p2" },
    { id: "u5", label: "Unit Villa — PM-0003", propertyId: "p3" },
  ],
  bills: [bill("a", "p1", "u1", 700, 700), bill("b", "p1", "u2", 600, 0), bill("c", "p2", "u3", 900, 900), bill("d", "p2", "u4", 1300, 1300, "direct_to_owner")],
};

describe("monthly rent sheet", () => {
  it("reads collected amounts and Excel dates, and guesses the month", () => {
    expect(lines.map((line) => [line.rowNumber, line.code, line.amount, line.paidDate])).toEqual([
      [3, "PM-0001", "700.00", "2026-10-30"], [4, "PM-0001", "600.00", "2026-11-18"], [5, "PM-0002", "925.00", "2026-10-31"],
      [6, "PM-0002", "1300.00", "2026-11-01"], [7, "PM-0003", "850.00", "2026-11-10"], [8, "PM-0099", "66.67", "2026-11-27"],
      [10, "PM-0001", "700.00", null],
    ]);
    expect(guessRentMonth(lines)).toBe("2026-11");
    expect(rentMonthLabel("2026-11")).toBe("Nov 2026");
    expect(readRentSheet([{ name: "Costs", rows: [["Code", "Amount"]] }])).toBeNull();
  });

  it("makes a line ready only for an exact open amount on a bill the company collects", () => {
    const planned = planRentImport(lines, options, "2026-11");
    expect(planned.map((line) => line.status)).toEqual(["ready", "already", "review", "review", "review", "review", "review"]);
    expect(planned[0]).toMatchObject({ invoiceId: "a", settlementDate: "2026-11-01", note: "Paid 30 Oct. Saved on 1 Nov with a note." });
    expect(rentPaymentReference(planned[0], "Rent collect in Nov 2026")).toBe("Rent collect in Nov 2026 (paid 30 Oct)");
    expect(rentPaymentReference(planned[0], "x".repeat(200))).toHaveLength(160);
    expect(rentPaymentKey(planned[0])).toBe("rent-file-a-2026-11-01-70000-0");
    const afterReversal = planRentImport(lines, { ...options, bills: [{ ...options.bills[0], paymentCount: 1 }] }, "2026-11")[0];
    expect(rentPaymentKey(afterReversal)).toBe("rent-file-a-2026-11-01-70000-1");
    expect(planned[2].note).toBe("The file says 925.00, but 900.00 is open on INV-c. Record it by hand.");
    expect(planned[3].note).toContain("Confirm collection");
    expect(planned[4].note).toContain("No rent bill");
    expect(planned[5].note).toBe("Property PM-0099 is not in Nestory yet.");
    expect(planned[6].note).toContain("payment date");
  });

  it("uses one bill for one row and refuses a month before the payments", () => {
    const twice = planRentImport([lines[0], { ...lines[0], rowNumber: 99 }], options, "2026-11");
    expect(twice.map((line) => line.status)).toEqual(["ready", "review"]);
    expect(twice[1].note).toContain("another row");
    expect(planRentImport([lines[1]], options, "2026-10")[0].note).toContain("after this month");
    const sameDay = planRentImport([lines[3]], { ...options, bills: [bill("e", "p2", "u4", 1300, 1300)] }, "2026-11")[0];
    expect(sameDay).toMatchObject({ status: "ready", settlementDate: "2026-11-01", note: "" });
    expect(rentPaymentReference(sameDay, " Rent ")).toBe("Rent");
  });
});
