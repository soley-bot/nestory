import type { TrustedReport, TrustedReportRow } from "../reports.types";
import { buildOwnerReportModel, type OwnerReportFact } from "./owner-report-model";
import { parseExactMoneyToCents } from "@/features/finance/data/property-cash-events.money";
import { formatProfitLossAmount } from "./profit-loss-funding";
import { formatReportDateRange } from "./report-format";
import { formatCalendarDate } from "@/lib/dates/format";

// Plain names for report rows. Database source keys, IDs and fingerprints stay
// in the model (for checks and the export fingerprint), not in what people read.
const activityLabels: Record<string, string> = {
  custody: "Deposit held",
  deposit_rent_settlement: "Deposit used for rent",
  distribution: "Payment to owner",
  expense_settled: "Expense paid",
  fee_settled: "Management fee paid",
  funding: "Money from owner",
  income_received: "Rent received",
  manager_funded_cost: "Cost paid by IPS for owner",
  other_activity: "Other activity",
  recognition: "Income or expense",
  transfer: "Balance transfer",
  vendor_payment: "Vendor payment",
};

function activityLabel(kind: string) {
  return activityLabels[kind] ?? "Other activity";
}

function directionLabel(direction: string) {
  return direction === "income" ? "Income" : direction === "expense" ? "Expense" : "Other activity";
}

// "-PM-0003-Bellavita-unit-8F-D2" style filename part; empty when no name is known.
export function scopeFilenamePart(scopeName: string | undefined) {
  const slug = (scopeName ?? "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return slug ? `-${slug}` : "";
}

// Draft ad hoc adapter only. The caller still owns authorization and certified
// source reads. Deliberately use the generic renderer: the legacy P&L renderer
// assumes Accrual and recomputes totals from potentially incomplete detail.
export function presentOwnerReport(model: ReturnType<typeof buildOwnerReportModel>, options: {
  generatedAt: string; expectedFingerprint?: string;
  // Readable property/unit names (for example "PM-0003 Bellavita, unit 8F-D2").
  // Callers pass names, never IDs, so a downloaded file still says what it covers.
  scopeName?: string;
}): TrustedReport {
  if (options.expectedFingerprint !== undefined && options.expectedFingerprint !== model.sourceFingerprint) {
    throw new Error("Owner report sources changed. Refresh before exporting.");
  }
  const rows: TrustedReportRow[] = [];
  const add = (id: string, date: string, type: string, detail: string, cents: bigint | null) => {
    const magnitude = cents === null ? null : cents < BigInt(0) ? -cents : cents;
    const decimal = magnitude === null ? undefined
      : `${cents! < BigInt(0) ? "-" : ""}${magnitude / BigInt(100)}.${String(magnitude % BigInt(100)).padStart(2, "0")}`;
    rows.push({ id, title: type, cells: { date: date ? formatCalendarDate(date) : "", type, detail, amount: formatProfitLossAmount(cents) },
      amounts: decimal === undefined ? undefined : { amount: decimal }, sourceCount: id.startsWith("metadata:") || id.startsWith("coverage:") || id === "activity-coverage" ? 0 : 1, sourceLinks: [], sourceSummary: id });
  };
  const included = new Set(model.lines.map(line => line.sourceKey));
  for (const line of model.lines) add(line.sourceKey, line.date, directionLabel(line.direction), `${line.category}: ${line.description}${line.reversalOfSourceKey ? " (reverses an earlier entry)" : ""}`, line.signedAmountCents);
  const activity = (fact: OwnerReportFact, unassigned: boolean) => {
    const key = `${fact.sourceType}:${fact.sourceId}`;
    if (!unassigned && included.has(key)) return;
    const date = fact.kind === "manager_funded_cost" ? fact.vendorPaidOn
      : fact.kind === "recognition" ? fact.recognizedOn : fact.kind === "income_received" ? fact.receivedOn
        : "settledOn" in fact ? fact.settledOn : fact.eventOn;
    const detail = fact.kind === "manager_funded_cost"
      ? `Vendor cost ${fact.vendorCost} on ${formatCalendarDate(fact.vendorPaidOn)}; owner charge ${fact.ownerCharge} on ${formatCalendarDate(fact.ownerChargeRecognizedOn)}; markup ${fact.markup}; owner paid ${fact.ownerSettlements.map(item => `${item.amount} on ${formatCalendarDate(item.settledOn)}`).join(", ") || "nothing yet"}`
      : `${fact.category}: ${fact.description}`;
    add(key, date, `${activityLabel(fact.kind)}${unassigned ? " (not assigned to a unit)" : ""}`, `${detail}${fact.reversalOfSourceKey ? " (reverses an earlier entry)" : ""}`,
      fact.kind === "manager_funded_cost" ? null : parseExactMoneyToCents(fact.signedAmount));
  };
  model.activity.forEach(fact => activity(fact, false));
  model.unassigned.forEach(fact => activity(fact, true));
  model.coverageIssues.forEach((issue, index) => add(`coverage:${index}`, "", "Check needed", issue.message, null));
  if (model.activityCoverage !== "complete") add("activity-coverage", "", "Check needed", "Some activity could not be checked, so these totals may be incomplete.", null);
  const scopeName = options.scopeName?.trim();
  const scopeLabel = scopeName || (model.scope.propertyIds.length === 1 ? (model.scope.unitId ? "Selected property and unit" : "Selected property") : `${model.scope.propertyIds.length} properties`);
  const scopeSlug = scopeFilenamePart(scopeName);
  for (const [key, detail] of [["basis", model.basisLabel], ...(scopeName ? [["scope", scopeName]] : []), ["period", formatReportDateRange(model.scope.periodStart, model.scope.periodEnd)], ["caution", "Profit is not cash held for the owner"]]) {
    add(`metadata:${key}`, "", "Report context", detail, null);
    rows[rows.length - 1].cells.amount = "";
  }
  return {
    kind: "unit-profit-loss", preserveRowDetails: true, title: `Owner operating report - ${model.basisLabel}`,
    description: "Ad hoc projection. Activity and unassigned amounts are excluded from operating totals. Profit is not management-held cash.",
    emptyTitle: "No verified operating lines", emptyDescription: "Review source coverage before relying on totals.",
    exportFilenameBase: `owner-report-${model.basis}${scopeSlug}-${model.scope.periodStart}-${model.scope.periodEnd}`,
    generatedAt: options.generatedAt, periodLabel: formatReportDateRange(model.scope.periodStart, model.scope.periodEnd),
    scopeLabel,
    columns: [{ key: "date", label: "Date" }, { key: "type", label: "Type" },
      { key: "detail", label: "Detail" }, { key: "amount", label: "USD amount", numeric: true }], rows,
    summary: [
      { label: "Income", value: formatProfitLossAmount(model.incomeCents), detail: model.basisLabel, sourceCount: model.lines.filter(line => line.direction === "income").length },
      { label: "Expenses", value: formatProfitLossAmount(model.expenseCents), detail: model.basisLabel, sourceCount: model.lines.filter(line => line.direction === "expense").length },
      { label: "Net operating income", value: formatProfitLossAmount(model.netOperatingIncomeCents), detail: model.basisLabel, sourceCount: model.lines.length },
    ],
    totalsTraceLabel: model.basisLabel,
  };
}
