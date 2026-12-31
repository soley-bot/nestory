import type { OwnerStatementEntry } from "./data";
import { getOwnerStatementEntries, getOwnerStatementMonths } from "./data";
import type { OwnerStatementMonth } from "./owner-statement-months";
import type { StatementCashView } from "@/features/reports/data/owner-statement-cash";
import type { StatementTransactionDetail } from "@/features/reports/data/owner-statement-transaction-details";
import { buildOwnerCashStatementXlsx } from "@/features/reports/data/excel";
import { ipsCompanyName } from "@/features/reports/data/owner-report-brand";
import { loadPilotStatementLogo } from "@/features/reports/data/owner-statement-presentation";
import { buildOwnerCashStatementPdf } from "@/features/reports/data/pdf";
import { formatLeaseMonth } from "@/lib/dates/format";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

type Scope = { month: string; ownerPersonId: string; propertyId: string };
const cents = (value: number) => Math.round(value * 100);

/** The printed lines. They must add up to the balance shown on the page. */
export function statementCash(row: OwnerStatementMonth, entries: OwnerStatementEntry[]) {
  const openingCents = cents(row.openingBalance);
  const details: Record<number, StatementTransactionDetail> = {};
  let balanceCents = openingCents;
  let cashInCents = 0;
  let cashOutCents = 0;
  const transactions: StatementCashView["transactions"] = [];
  for (const entry of entries) {
    const change = cents(entry.balanceEffect);
    // The starting balance is already the opening line.
    if (change === 0 || (entry.kind === "starting_balance" && !entry.carriedForward)) continue;
    const lineNumber = transactions.length + 1;
    const incoming = Math.max(0, change);
    const outgoing = Math.max(0, -change);
    balanceCents += change;
    cashInCents += incoming;
    cashOutCents += outgoing;
    const label = entry.carriedForward ? `${entry.printedLabel}, from ${formatLeaseMonth(entry.date.slice(0, 7), "long")}` : entry.printedLabel;
    details[lineNumber] = { category: label, name: entry.payee ?? "", unit: entry.unitLabel ?? "All units" };
    transactions.push({ balanceCents, cashInCents: incoming, cashOutCents: outgoing, date: entry.date, details: label, lineNumber, type: label });
  }
  if (balanceCents !== cents(row.closingBalance)) throw new Error("The statement lines do not add up to its balance.");
  const cash: StatementCashView = { cashInCents, cashOutCents, closingCents: balanceCents, depositCents: null, openingCents, transactions };
  return { cash, details };
}

export async function buildOwnerMonthStatement(
  organization: { id: string; name: string },
  scope: Scope,
  format: "pdf" | "xlsx",
) {
  const row = (await getOwnerStatementMonths(organization.id, scope.month))
    .find((item) => item.propertyId === scope.propertyId && item.ownerPersonId === scope.ownerPersonId);
  if (!row) return null;
  const { entries, more } = await getOwnerStatementEntries(organization.id, scope);
  if (more) throw new Error("This statement has too many entries to print.");
  const { cash, details } = statementCash(row, entries);
  const branded = organization.id === PILOT_ORGANIZATION_ID;
  const period = { currency: "USD" as const, generatedAt: new Date().toISOString(), monthStart: `${scope.month}-01` };
  const presentation = {
    ipsBranded: branded,
    logo: branded ? await loadPilotStatementLogo() : undefined,
    organizationName: branded ? ipsCompanyName : organization.name,
    ownerName: row.ownerName,
    propertyLabel: row.propertyLabel,
    transactionDetails: details,
    unitLabel: row.unitLabel ?? undefined,
    unitSourceLabel: row.published ? "Published" : "Draft",
  };
  return {
    bytes: format === "pdf" ? buildOwnerCashStatementPdf(period, presentation, cash) : buildOwnerCashStatementXlsx(period, presentation, cash),
    label: row.unitLabel ?? row.propertyLabel,
  };
}
