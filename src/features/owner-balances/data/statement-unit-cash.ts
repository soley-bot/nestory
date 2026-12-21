import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { loadScopedFinanceContext } from "@/features/finance-operations/data/scoped-finance-context";
import { ownerStatementCents, type ownerStatementCash } from "@/features/reports/data/owner-statement-cash";
import { loadStatementLineDetails, type StatementLineDetail, type StatementTransactionDetail } from "@/features/reports/data/owner-statement-transaction-details";
import type { OwnerStatementLine, OwnerStatementPublicationModel } from "@/features/reports/data/owner-statement-report";
import { readReportSource, readReportSourceById } from "@/features/reports/data/report-source-completeness";
import { isNetOwnerStatement, ownerStatementLineSign } from "@/features/reports/data/owner-statement-line-sign";
import { canonicalizeSignedOwnerOpeningAmount } from "../owner-balance.money";

type Client = SupabaseClient<Database>;
type SourceModel = Pick<OwnerStatementPublicationModel, "organizationId" | "ownerPersonId" | "propertyId" | "monthStart" | "currency" | "lines" | "presentationVersion">;
type Cash = ReturnType<typeof ownerStatementCash>;
export type StatementUnit = {
  id: string;
  label: string;
  ownerName: string;
  propertyLabel: string;
  details: Record<number, StatementTransactionDetail>;
};

function exactCents(amount: number | string) {
  return ownerStatementCents(canonicalizeSignedOwnerOpeningAmount(String(amount)));
}

// Use the owner's allocated movements, including historical ownership shares.
// An issued statement may only use entries available when its revision was prepared.
async function readOpening(client: Client, scope: SourceModel, cutoff?: string) {
  const { organizationId, propertyId, ownerPersonId, monthStart } = scope;
  // The IPS statement opens with cash held minus what the owner owes IPS.
  const components = isNetOwnerStatement(scope) ? ["ips_held_owner_cash", "owner_due_to_ips"] as const : ["ips_held_owner_cash"] as const;
  const [movements, entries, assigned] = await Promise.all([
    readReportSourceById("prior owner cash movements", (from, to) => {
      const query = client.from("owner_component_movements").select(
        "id,event_date,signed_amount,component,allocation:owner_event_owner_allocations!owner_component_movements_allocation_fk(source:owner_event_allocation_sets!owner_event_owner_allocations_set_fk(id,source_id,source_line_id,source_fingerprint,source_type))",
        { count: "exact" }).eq("organization_id", organizationId).eq("property_id", propertyId)
        .eq("owner_person_id", ownerPersonId).eq("currency", "USD").in("component", components).lt("event_date", monthStart);
      return (cutoff ? query.lte("created_at", cutoff) : query).order("id").range(from, to);
    }),
    readReportSourceById("owner opening entries", (from, to) => {
      const query = client.from("owner_opening_balance_entries").select("id,signed_amount,component", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId).eq("owner_person_id", ownerPersonId)
        .eq("currency", "USD").in("component", components).lte("effective_date", monthStart);
      return (cutoff ? query.lte("created_at", cutoff) : query).order("id").range(from, to);
    }),
    readReportSource("unit opening assignments", (from, to) => {
      const query = client.from("pilot_owner_opening_activity").select("entry_id,unit_id,amount", { count: "exact" })
        .eq("organization_id", organizationId).eq("property_id", propertyId).lte("effective_date", monthStart);
      return (cutoff ? query.lte("created_at", cutoff) : query).order("entry_id").range(from, to);
    }, row => {
      if (!row.entry_id) throw new Error("Missing owner opening entry.");
      return row.entry_id;
    }),
  ]);
  const lines: OwnerStatementLine[] = movements.map((row, index) => {
    const source = row.allocation?.source;
    if (!source) throw new Error("Prior owner cash source is unavailable.");
    return { id: row.id, lineNumber: -index - 1, businessDate: row.event_date,
      component: row.component, description: "", lineKind: "movement",
      signedAmount: canonicalizeSignedOwnerOpeningAmount(String(row.signed_amount)), sourceCount: 1,
      sources: [{ id: source.id, sourceType: source.source_type, sourceId: source.source_id,
        sourceLineId: source.source_line_id, sourceFingerprint: source.source_fingerprint }] };
  });
  // Unit starting amounts are recorded for held cash only.
  const ownerEntries = new Set(entries.filter(entry => entry.component === "ips_held_owner_cash").map(entry => entry.id));
  return {
    lines,
    entryCents: entries.reduce((sum, row) => sum + ownerStatementLineSign(row.component, true) * exactCents(row.signed_amount), 0),
    assigned: assigned.filter(row => row.entry_id && ownerEntries.has(row.entry_id)).map(row => {
      if (row.amount === null) throw new Error("Missing unit opening amount.");
      return { unitId: row.unit_id, cents: exactCents(row.amount) };
    }),
  };
}

export function projectStatementUnit(cash: Cash, details: Record<number, StatementLineDetail>, unitId: string,
  opening: Awaited<ReturnType<typeof readOpening>>) {
  function belongsToUnit(lineNumber: number) {
    const line = details[lineNumber];
    if (!line) throw new Error("Statement transaction unit is unavailable.");
    // A movement covering multiple units has no proven split.
    return line.unitIds.length === 1 && line.unitIds[0] === unitId;
  }
  let accountOpening = opening.entryCents;
  let openingCents = opening.assigned.reduce((sum, entry) => sum + (entry.unitId === unitId ? entry.cents : 0), 0);
  for (const row of opening.lines) {
    const cents = ownerStatementLineSign(row.component, true) * ownerStatementCents(row.signedAmount);
    accountOpening += cents;
    if (cents && belongsToUnit(row.lineNumber)) openingCents += cents;
  }
  if (accountOpening !== cash.openingCents) throw new Error("Unit opening does not reconcile with this statement.");
  let balance = openingCents;
  let cashInCents = 0;
  let cashOutCents = 0;
  const transactions = cash.transactions.filter(row =>
    (row.cashInCents !== 0 || row.cashOutCents !== 0) && belongsToUnit(row.lineNumber)).map(row => {
    cashInCents += row.cashInCents;
    cashOutCents += row.cashOutCents;
    balance += row.cashInCents - row.cashOutCents;
    if (![balance, cashInCents, cashOutCents].every(Number.isSafeInteger)) throw new Error("Unit statement amount exceeds supported precision.");
    return { ...row, balanceCents: balance };
  });
  if (!Number.isSafeInteger(openingCents)) throw new Error("Unit opening exceeds supported precision.");
  return { openingCents, closingCents: balance, cashInCents, cashOutCents, transactions, depositCents: null };
}

export async function readStatementUnitDetails(client: Client, model: SourceModel, cash: Cash, unitId?: string, cutoff?: string) {
  const finance = await loadScopedFinanceContext(client, model.organizationId, model.propertyId);
  const owner = finance.people.find(person => person.id === model.ownerPersonId);
  const property = finance.properties.find(item => item.id === model.propertyId);
  const unit = unitId ? finance.units.find(item => item.id === unitId && item.property_id === model.propertyId) : undefined;
  if (!owner || !property || (unitId && !unit)) throw new Error("The selected owner, property or unit is unavailable.");
  const opening = unit ? await readOpening(client, model, cutoff) : undefined;
  const visible = new Set(cash.transactions.map(row => row.lineNumber));
  const lines = [...model.lines.filter(row => visible.has(row.lineNumber)), ...(opening?.lines ?? [])];
  const details = await loadStatementLineDetails(client, { ...model, lines },
    { ownerName: owner.display_name, organizationName: "IPS Cambodia" }, finance);
  const scopedCash = unit && opening ? projectStatementUnit(cash, details, unit.id, opening) : cash;
  const unitLabels: Record<number, string> = {};
  const selectedDetails: Record<number, StatementTransactionDetail> = {};
  for (const row of scopedCash.transactions) {
    if (!row.cashInCents && !row.cashOutCents) continue;
    const { unit: label, name, category, description } = details[row.lineNumber];
    unitLabels[row.lineNumber] = label;
    selectedDetails[row.lineNumber] = { unit: label, name, category, ...(description ? { description } : {}) };
  }
  const identity = { ownerName: owner.display_name, propertyLabel: [property.code, property.name].filter(Boolean).join(" / "),
    details: selectedDetails };
  return { cash: scopedCash, unitLabels, ...(unit
    ? { unit: { ...identity, id: unit.id, label: unit.unit_number } }
    : { property: { ...identity, id: property.id } }) };
}
