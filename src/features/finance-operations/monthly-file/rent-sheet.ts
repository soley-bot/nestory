import type { FinanceOption } from "@/features/finance-operations/finance-operations.types";
import { cents, findPropertyUnit, money, plain, text } from "./cost-sheet";
import type { WorkbookSheet } from "./read-xlsx";

export type RentSheetLine = {
  amount: string;
  code: string;
  detail: string;
  /** The day the money came in, or null when the cell is not a date. */
  paidDate: string | null;
  rowNumber: number;
  unitName: string;
};

/** One rent bill of the chosen month, as the server reports it. */
export type RentFileBill = {
  balanceDue: number;
  collectionRoute: "direct_to_owner" | "through_ips";
  id: string;
  invoiceNumber: string;
  /** Payments ever recorded on the bill, reversed ones included. */
  paymentCount: number;
  propertyId: string;
  totalAmount: number;
  unitId: string | null;
};

export type PlannedRentLine = RentSheetLine & {
  invoiceId: string | null;
  invoiceNumber: string;
  note: string;
  paymentCount: number;
  propertyId: string | null;
  /** The date the payment is saved on. Never before the first day of the month. */
  settlementDate: string;
  status: "already" | "ready" | "review";
};

export type RentImportOptions = {
  bills: readonly RentFileBill[];
  properties: readonly FinanceOption[];
  units: readonly FinanceOption[];
};

const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Excel stores a date as the number of days since 30 December 1899. */
function dateFromCell(cell: number | string | null | undefined) {
  if (typeof cell === "string" && /^\d{4}-\d{2}-\d{2}/.test(cell)) return cell.slice(0, 10);
  if (typeof cell !== "number" || !Number.isFinite(cell) || cell < 36526 || cell > 73050) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000).toISOString().slice(0, 10);
}

/** "2026-11" becomes "Nov 2026". */
export function rentMonthLabel(month: string) {
  return `${monthNames[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`.trim();
}

function shortDay(date: string) {
  return `${Number(date.slice(8, 10))} ${monthNames[Number(date.slice(5, 7)) - 1]}`;
}

/** Finds the rent sheet by its column titles, so a renamed tab still works. */
export function readRentSheet(sheets: readonly WorkbookSheet[]): RentSheetLine[] | null {
  for (const sheet of sheets) {
    for (let headerIndex = 0; headerIndex < Math.min(sheet.rows.length, 10); headerIndex += 1) {
      const titles = sheet.rows[headerIndex].map((cell) => plain(text(cell)));
      const column = (match: (title: string) => boolean) => titles.findIndex(match);
      const code = column((title) => title === "code");
      const amount = column((title) => title.startsWith("collect payment"));
      const paid = column((title) => title.startsWith("payment date"));
      if (code < 0 || amount < 0 || paid < 0) continue;
      const unit = column((title) => title.startsWith("unit"));
      const detail = column((title) => title.startsWith("detail"));
      const lines: RentSheetLine[] = [];
      sheet.rows.slice(headerIndex + 1).forEach((row, offset) => {
        const value = row[amount];
        const propertyCode = text(row[code]).toUpperCase();
        if (!propertyCode || typeof value !== "number" || !Number.isFinite(value)) return;
        const minorUnits = Math.round(value * 100);
        if (minorUnits <= 0) return;
        lines.push({
          amount: money(minorUnits),
          code: propertyCode,
          detail: text(row[detail]),
          paidDate: dateFromCell(row[paid]),
          rowNumber: headerIndex + offset + 2,
          unitName: text(row[unit]),
        });
      });
      return lines;
    }
  }
  return null;
}

/** The month most payments fall in. Payments a few days early still count for the next month in her file. */
export function guessRentMonth(lines: readonly RentSheetLine[]) {
  const counts = new Map<string, number>();
  for (const line of lines) if (line.paidDate) counts.set(line.paidDate.slice(0, 7), (counts.get(line.paidDate.slice(0, 7)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? "";
}

/**
 * Matches every sheet line to one rent bill of the month. A line is ready only
 * when the amount is exactly what is still open on a bill collected by the
 * company. Everything else is left for a person to record.
 */
export function planRentImport(lines: readonly RentSheetLine[], options: RentImportOptions, month: string): PlannedRentLine[] {
  const monthStart = `${month}-01`;
  const used = new Set<string>();
  return lines.map((line) => {
    const { property, unit } = findPropertyUnit(line.code, line.unitName, options.properties, options.units);
    const early = !!line.paidDate && line.paidDate < monthStart;
    const base = {
      ...line, invoiceId: null as string | null, invoiceNumber: "", paymentCount: 0, propertyId: property?.id ?? null,
      settlementDate: early || !line.paidDate ? monthStart : line.paidDate,
    };
    const review = (note: string) => ({ ...base, note, status: "review" as const });
    if (!property) return review(`Property ${line.code} is not in Nestory yet.`);
    if (!unit) return review(`Unit ${line.unitName || "(empty)"} is not in property ${line.code} in Nestory. Check the code.`);
    if (!line.paidDate) return review("The payment date is empty or not a date.");
    if (line.paidDate.slice(0, 7) > month) return review(`Paid on ${shortDay(line.paidDate)}, after this month. Choose the right month.`);
    const amount = cents(line.amount);
    const bills = options.bills.filter((bill) => bill.propertyId === property.id && bill.unitId === unit.id && !used.has(bill.id));
    if (!bills.length) {
      return review(options.bills.some((bill) => bill.propertyId === property.id && bill.unitId === unit.id)
        ? "The bill of this month is used by another row of the file."
        : "No rent bill for this unit in this month. Make the bill first.");
    }
    const open = bills.filter((bill) => Math.round(bill.balanceDue * 100) > 0);
    const exact = open.filter((bill) => Math.round(bill.balanceDue * 100) === amount);
    if (exact.length > 1) return review("Two open bills have this amount. Record this payment by hand.");
    const bill = exact[0];
    if (!bill) {
      const paid = bills.find((item) => Math.round(item.balanceDue * 100) === 0 && Math.round(item.totalAmount * 100) === amount);
      if (paid) {
        used.add(paid.id);
        return { ...base, invoiceId: paid.id, invoiceNumber: paid.invoiceNumber, paymentCount: paid.paymentCount, note: "This bill is already paid in Nestory.", status: "already" as const };
      }
      if (!open.length) return review("The bill is already paid in Nestory with another amount. Check it.");
      return review(`The file says ${line.amount}, but ${money(Math.round(open[0].balanceDue * 100))} is open on ${open[0].invoiceNumber}. Record it by hand.`);
    }
    used.add(bill.id);
    const matched = { ...base, invoiceId: bill.id, invoiceNumber: bill.invoiceNumber, paymentCount: bill.paymentCount };
    if (bill.collectionRoute !== "through_ips") {
      return { ...matched, note: "The owner collects this rent. Use Confirm collection on the bill.", status: "review" as const };
    }
    return { ...matched, note: early ? `Paid ${shortDay(line.paidDate)}. Saved on ${shortDay(monthStart)} with a note.` : "", status: "ready" as const };
  });
}

/** The note saved on one payment. Early payments keep their real day in the note. */
export function rentPaymentReference(line: PlannedRentLine, note: string) {
  const early = line.paidDate && line.paidDate < line.settlementDate ? ` (paid ${shortDay(line.paidDate)})` : "";
  return `${note.trim().slice(0, 160 - early.length)}${early}`.trim();
}

/**
 * The same row on the same state of the bill gives the same key, so sending it
 * twice records one payment. After a payment on the bill is reversed, the count
 * has grown, so the row can be recorded again as a new payment.
 */
export function rentPaymentKey(line: PlannedRentLine) {
  return `rent-file-${line.invoiceId}-${line.settlementDate}-${cents(line.amount)}-${line.paymentCount}`;
}
