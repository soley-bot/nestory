import { formatCalendarDate } from "@/lib/dates/format";
import type { FinanceAccountOption } from "@/features/finance-accounts/finance-accounts.types";
import type { FinanceOption } from "@/features/finance-operations/finance-operations.types";
import type { WorkbookCell, WorkbookSheet } from "./read-xlsx";

export type CostSheetLine = {
  amount: string;
  code: string;
  detail: string;
  rowNumber: number;
  supplier: string;
  type: string;
  unitName: string;
};

export type CostLinePayee =
  | { label: string; mode: "external" }
  | { label: string; mode: "person"; personId: string };

export type PlannedCostLine = CostSheetLine & {
  categoryAccountId: string;
  description: string;
  note: string;
  /** The same cost is in Nestory on another day of the month, so it is not ticked. */
  possibleRepeat?: boolean;
  payee: CostLinePayee;
  propertyId: string | null;
  propertyLabel: string;
  status: "already" | "not_cost" | "ready" | "review";
  unitId: string | null;
  unitLabel: string;
};

export type ExistingCostLine = { amount: number; date: string; propertyId: string; unitId: string | null };

export type CostImportOptions = {
  categories: readonly FinanceAccountOption[];
  existing: readonly ExistingCostLine[];
  properties: readonly FinanceOption[];
  units: readonly FinanceOption[];
  vendors: readonly FinanceOption[];
};

export type CostExpenseGroup = {
  idempotencyKey: string;
  lines: PlannedCostLine[];
  payee: CostLinePayee;
  total: string;
};

// Small groups keep each save well inside the database time limit.
export const costExpenseLineLimit = 5;
const fallbackVendorName = "general supplier";

export function text(cell: WorkbookCell | undefined) {
  return cell === null || cell === undefined ? "" : String(cell).replace(/\s+/g, " ").trim();
}

export function plain(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function cents(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function money(minorUnits: number) {
  return `${Math.trunc(minorUnits / 100)}.${String(minorUnits % 100).padStart(2, "0")}`;
}

/** Finds the cost sheet by its column titles, so a renamed tab still works. */
export function readCostSheet(sheets: readonly WorkbookSheet[]): CostSheetLine[] | null {
  for (const sheet of sheets) {
    for (let headerIndex = 0; headerIndex < Math.min(sheet.rows.length, 10); headerIndex += 1) {
      const titles = sheet.rows[headerIndex].map((cell) => plain(text(cell)));
      const column = (match: (title: string) => boolean) => titles.findIndex(match);
      const code = column((title) => title === "code");
      const type = column((title) => title.startsWith("type of expense"));
      const amount = column((title) => title === "amount");
      if (code < 0 || type < 0 || amount < 0) continue;
      const unit = column((title) => title.startsWith("unit"));
      const supplier = column((title) => title.startsWith("supplier"));
      const detail = column((title) => title.startsWith("detail"));
      const lines: CostSheetLine[] = [];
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
          rowNumber: headerIndex + offset + 2,
          supplier: text(row[supplier]),
          type: text(row[type]),
          unitName: text(row[unit]),
        });
      });
      return lines;
    }
  }
  return null;
}

function notCostReason(line: CostSheetLine) {
  const type = plain(line.type);
  const detail = plain(line.detail);
  if (type.includes("remaining balance") || detail.includes("remaining expense from last month")) {
    return "Balance from last month. Nestory keeps this balance by itself.";
  }
  if (detail.includes("withdraw")) return "Payment to the owner. Record it with Pay owner.";
  if (detail.includes("withholding")) return "Money kept back, not a cost. It stays in the owner balance, so do not add it.";
  if (detail.includes("over transfer")) return "Correction of a transfer, not a cost. Use Adjust balance on the owner's balance page.";
  if (detail.includes("repayment")) return "Repayment of money, not a cost. Use Adjust balance on the owner's balance page.";
  return null;
}

function guessCategory(line: CostSheetLine, categories: readonly FinanceAccountOption[], propertyId: string) {
  const usable = categories.filter((account) => account.propertyId == null || account.propertyId === propertyId);
  const words = plain(`${line.type} ${line.detail}`);
  const wanted = plain(line.type).startsWith("management fee") || words.includes("management fee to")
    ? "management"
    : /\b(clean|cleaning)\b/.test(words) ? "clean"
    : /\b(electricity|eletricity|water|utilities|utilties|internet|edc|ppws)\b/.test(words) ? "utilit"
    : /\b(repair|repairing|fix|fixing|replace|install|purchase|silicone|silicones|checking)\b/.test(words) ? "repair"
    : "other";
  return (usable.find((account) => plain(account.displayName).includes(wanted))
    ?? usable.find((account) => plain(account.displayName).includes("other"))
    ?? usable[0])?.id ?? "";
}

function withoutUnitSuffix(detail: string, unitName: string) {
  const cut = detail.lastIndexOf("_");
  if (cut < 2) return detail;
  const tail = plain(detail.slice(cut + 1));
  const unit = plain(unitName);
  return tail.length >= 3 && unit && (unit.startsWith(tail) || tail.startsWith(unit)) ? detail.slice(0, cut).trim() : detail;
}

/**
 * A property with one unit accepts a small spelling difference in the unit
 * name, but never a different unit number such as #2012 against #2105.
 */
export function sameUnitNumber(sheetName: string, unitLabel: string) {
  const numbers = (value: string) => (value.toLowerCase().match(/#\s*[a-z0-9-]+/g) ?? []).map((item) => item.replace(/\s+/g, ""));
  const wanted = numbers(sheetName);
  if (!wanted.length) return true;
  const found = numbers(unitLabel);
  return wanted.some((item) => found.includes(item));
}

/** Finds the property by its code at the end of the label, then the unit by name. */
export function findPropertyUnit(code: string, sheetUnitName: string, properties: readonly FinanceOption[], units: readonly FinanceOption[]) {
  const property = properties.find((option) => option.label.toUpperCase().endsWith(`— ${code}`));
  const propertyUnits = property ? units.filter((unit) => unit.propertyId === property.id) : [];
  const unitName = plain(sheetUnitName);
  const unit = propertyUnits.find((option) => plain(option.label.replace(/^Unit /, "").replace(/ — [^—]*$/, "")) === unitName)
    ?? (propertyUnits.length === 1 && sameUnitNumber(sheetUnitName, propertyUnits[0].label) ? propertyUnits[0] : undefined);
  return { property, unit };
}

/** Matches every sheet line to Nestory records. Nothing is saved here. */
export function planCostImport(lines: readonly CostSheetLine[], options: CostImportOptions, date: string): PlannedCostLine[] {
  const unused = new Map<string, number>();
  const otherDays = new Map<string, string[]>();
  for (const existing of options.existing) {
    const key = `${existing.propertyId}|${existing.unitId ?? ""}|${Math.round(existing.amount * 100)}`;
    if (existing.date !== date) {
      otherDays.set(key, [...(otherDays.get(key) ?? []), existing.date]);
      continue;
    }
    unused.set(key, (unused.get(key) ?? 0) + 1);
  }
  const fallbackVendor = options.vendors.find((vendor) => plain(vendor.label) === fallbackVendorName);
  return lines.map((line) => {
    const { property, unit } = findPropertyUnit(line.code, line.unitName, options.properties, options.units);
    const vendor = line.supplier ? options.vendors.find((option) => plain(option.label) === plain(line.supplier)) : undefined;
    const usedVendor = vendor ?? fallbackVendor;
    const supplierPrefix = !vendor && line.supplier ? `${line.supplier}: ` : "";
    const detail = withoutUnitSuffix(line.detail, line.unitName) || line.type;
    const base = {
      ...line,
      categoryAccountId: property ? guessCategory(line, options.categories, property.id) : "",
      description: `${usedVendor ? supplierPrefix : ""}${detail}`.slice(0, 500),
      payee: usedVendor
        ? { label: usedVendor.label, mode: "person" as const, personId: usedVendor.id }
        : { label: line.supplier.length >= 2 ? line.supplier : "General supplier", mode: "external" as const },
      propertyId: property?.id ?? null,
      propertyLabel: property?.label ?? line.code,
      unitId: unit?.id ?? null,
      unitLabel: unit ? line.unitName || unit.label : line.unitName,
    };
    const reason = notCostReason(line);
    if (reason) return { ...base, note: reason, status: "not_cost" as const };
    if (!property) return { ...base, note: `Property ${line.code} is not in Nestory yet.`, status: "review" as const };
    if (line.unitName && !unit) {
      return { ...base, note: `Unit ${line.unitName} is not in property ${line.code} in Nestory. Check the code.`, status: "review" as const };
    }
    if (!base.categoryAccountId) return { ...base, note: "No expense category is set up.", status: "review" as const };
    if (base.description.length < 2) return { ...base, note: "The detail is empty.", status: "review" as const };
    const key = `${property.id}|${unit?.id ?? ""}|${cents(line.amount)}`;
    const left = unused.get(key) ?? 0;
    if (left > 0) {
      unused.set(key, left - 1);
      return { ...base, note: "Same property, unit, amount and date is already in Nestory.", status: "already" as const };
    }
    // The same cost was often typed by hand on another day of the month.
    const otherDay = otherDays.get(key)?.shift();
    if (otherDay) {
      return { ...base, note: `Maybe already in Nestory on ${formatCalendarDate(otherDay)}. Tick only if this is a second cost.`, possibleRepeat: true, status: "ready" as const };
    }
    return { ...base, note: "", status: "ready" as const };
  });
}

function hash(value: string) {
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second + code, 0x85ebca6b) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

/**
 * Groups the chosen lines into expenses of one payee each. The key depends only
 * on the date and the lines, so sending the same group twice posts it once.
 * The revision counts rejected and removed costs on that date, as the server
 * reports it, so a group that was rejected can be sent again as a new expense.
 */
export function groupCostExpenses(lines: readonly PlannedCostLine[], date: string, revision = 0): CostExpenseGroup[] {
  const byPayee = new Map<string, PlannedCostLine[]>();
  for (const line of lines) {
    const key = line.payee.mode === "person" ? `person:${line.payee.personId}` : `external:${plain(line.payee.label)}`;
    byPayee.set(key, [...(byPayee.get(key) ?? []), line]);
  }
  const groups: CostExpenseGroup[] = [];
  for (const [payeeKey, payeeLines] of byPayee) {
    for (let start = 0; start < payeeLines.length; start += costExpenseLineLimit) {
      const chunk = payeeLines.slice(start, start + costExpenseLineLimit);
      const identity = chunk.map((line) =>
        [line.rowNumber, line.propertyId, line.unitId ?? "", line.categoryAccountId, line.amount, line.description].join("|"));
      groups.push({
        idempotencyKey: `cost-file-${date}-${hash([date, payeeKey, ...identity].join("\n"))}${revision ? `-${revision}` : ""}`,
        lines: chunk,
        payee: chunk[0].payee,
        total: money(chunk.reduce((sum, line) => sum + cents(line.amount), 0)),
      });
    }
  }
  return groups;
}

export function costLinesTotal(lines: readonly Pick<CostSheetLine, "amount">[]) {
  return money(lines.reduce((sum, line) => sum + cents(line.amount), 0));
}
