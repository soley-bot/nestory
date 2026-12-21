import type { OwnerStatementPublicationModel } from "@/features/reports/data/owner-statement-report";
import { statementSourceKey, type StatementCorrectionSources } from "./owner-statement-corrections";
import { ownerStatementLineSign } from "./owner-statement-line-sign";

export type StatementCashView = Omit<ReturnType<typeof ownerStatementCash>, "depositCents"> & { depositCents: number | null };

export function statementExportType(row: { type: string; cashInCents: number }) {
  if (row.type === "Balance adjustment") return "Adjustment";
  if (row.type === "Deposit reclassification") return row.type;
  return row.cashInCents > 0 ? "Payment" : "Expense";
}

// With correction sources (IPS statements) the statement shows the owner's whole
// balance: cash IPS holds for the owner minus what the owner owes IPS. Every cost
// and fee is listed on its own date, even before the owner's cash has paid it,
// and the balance goes below zero when the owner owes IPS.
export function ownerStatementCash(model: {
  components: Pick<OwnerStatementPublicationModel["components"][number], "component" | "openingAmount" | "closingAmount">[];
  lines: OwnerStatementPublicationModel["lines"];
}, correctionSources?: StatementCorrectionSources) {

  const component = model.components.find((item) => item.component === "ips_held_owner_cash");

  if (!component) throw new Error("Owner Statement is missing the Nestory-held cash component.");

  const owed = correctionSources ? model.components.find((item) => item.component === "owner_due_to_ips") : undefined;

  const openingCents = ownerStatementCents(component.openingAmount) - (owed ? ownerStatementCents(owed.openingAmount) : 0);

  const closingCents = ownerStatementCents(component.closingAmount) - (owed ? ownerStatementCents(owed.closingAmount) : 0);

  if (![openingCents, closingCents].every(Number.isSafeInteger)) throw new Error("Owner Statement totals exceed the supported range.");

  let balanceCents = openingCents;

  let cashInCents = 0;

  let cashOutCents = 0;

  const movements = model.lines

    .filter((line) => line.lineKind === "movement" && ownerStatementLineSign(line.component, Boolean(correctionSources)) !== 0)

    .toSorted((a, b) => a.businessDate.localeCompare(b.businessDate) || a.lineNumber - b.lineNumber);

  const transactions = effectiveMovements(movements, correctionSources).map(({ line, signedCents, sourceType }) => {

      const type = ownerStatementTransactionLabel(sourceType, signedCents < 0 ? "Cash out" : "Cash in");
      const ownerLabel = sourceType === "owner_close_correction" ? "Owner balance"
        : sourceType === "owner_paid_cost" ? (signedCents < 0 ? "Property expense" : "Property expense credit")
        : sourceType === "tenant_rent_receipt" && signedCents < 0 ? "Rent refund"
        : sourceType === "management_fee_occurrence" && signedCents > 0 ? "Management fee credit" : type;

      const incoming = signedCents > 0 ? signedCents : 0;

      const outgoing = signedCents < 0 ? -signedCents : 0;

      cashInCents += incoming;

      cashOutCents += outgoing;

      balanceCents += signedCents;

      if (![balanceCents, cashInCents, cashOutCents].every(Number.isSafeInteger)) {

        throw new Error("Owner Statement totals exceed the supported range.");

      }

      return {

        balanceCents,

        cashInCents: incoming,

        cashOutCents: outgoing,

        date: line.businessDate,

        details: correctionSources && sourceType !== "owner_balance_adjustment"
          ? ownerLabel : ownerStatementDescription(line.description),

        type: correctionSources ? ownerLabel : type,

        lineNumber: line.lineNumber,

      };

    });

  if (balanceCents !== closingCents) {

    throw new Error("Owner Statement cash movements do not reconcile to the closing balance.");

  }

  const depositCents = ownerStatementCents(model.components.find((item) => item.component === "security_deposit_custody")?.closingAmount ?? "0.00");

  return { cashInCents, cashOutCents, closingCents, openingCents, depositCents, transactions };

}

function effectiveMovements(lines: OwnerStatementPublicationModel["lines"], corrections?: StatementCorrectionSources) {
  const signed = lines.map(line => ({ line, sourceType: line.sources[0]?.sourceType,
    signedCents: ownerStatementLineSign(line.component, Boolean(corrections)) * ownerStatementCents(line.signedAmount) }));
  if (!corrections) return signed;
  // One event can move both balances. Paying a cost from the owner's cash lowers
  // the cash and what the owner owes by the same amount, so the owner's whole
  // balance does not change. Join the two sides of an event before listing it.
  const movements: typeof signed = [];
  const sides = new Map<string, (typeof signed)[number]>();
  for (const movement of signed) {
    const key = JSON.stringify([movement.line.businessDate, movement.line.sources.map(statementSourceKey).toSorted()]);
    const other = movement.line.sources.length ? sides.get(key) : undefined;
    if (other && other.line.component !== movement.line.component) {
      other.signedCents += movement.signedCents;
      if (!Number.isSafeInteger(other.signedCents)) throw new Error("Owner Statement totals exceed the supported range.");
      sides.delete(key);
      continue;
    }
    sides.set(key, movement);
    movements.push(movement);
  }
  const originalBySource = new Map<string, (typeof movements)[number] | null>();
  for (const movement of movements) {
    const [source] = movement.line.sources;
    if (movement.line.sources.length === 1 && source.sourceType !== "reversal") {
      const key = statementSourceKey(source);
      originalBySource.set(key, originalBySource.has(key) ? null : movement);
    }
  }
  const absorbed = new Set<number>();
  const unmatchedReversals = new Map<string, typeof movements>();
  for (const movement of movements) {
    const sources = movement.line.sources;
    if (!sources.some(source => source.sourceType === "reversal")) continue;
    const roots = sources.map(source => {
      if (source.sourceType !== "reversal") return source;
      const root = corrections.get(statementSourceKey(source));
      if (!root) throw new Error("Could not verify the corrected statement movement.");
      return root;
    });
    const types = new Set(roots.map(source => source.sourceType));
    movement.sourceType = types.size === 1 ? roots[0].sourceType : "account_activity";
    if (roots.length !== 1) continue;
    const originalKey = statementSourceKey(roots[0]);
    const original = originalBySource.get(originalKey);
    if (!original) {
      if (!originalBySource.has(originalKey) && sources.length === 1 && sources[0].sourceType === "reversal") {
        const source = sources[0];
        // source.id identifies the statement citation, which differs between
        // frozen lines; sourceId and the source key identify the actual event.
        const key = JSON.stringify([source.sourceId, statementSourceKey(source), movement.line.businessDate]);
        unmatchedReversals.set(key, [...(unmatchedReversals.get(key) ?? []), movement]);
      }
      continue;
    }
    original.signedCents += movement.signedCents;
    if (!Number.isSafeInteger(original.signedCents)) throw new Error("Owner Statement totals exceed the supported range.");
    absorbed.add(movement.line.lineNumber);
  }
  // A posted timing repair cancels the misplaced reversal on its original
  // date. Hide only that exact opposite pair; retain the immutable audit rows.
  for (const pair of unmatchedReversals.values()) {
    if (pair.length === 2 && pair[0].signedCents === -pair[1].signedCents) {
      for (const movement of pair) absorbed.add(movement.line.lineNumber);
    }
  }
  return movements.filter(movement => !absorbed.has(movement.line.lineNumber) && movement.signedCents !== 0);
}

const ownerStatementSourceLabels: Record<string, string> = {
  retained_deposit_owner_credit: "Retained deposit credit",
  deposit_rent_application: "Deposit reclassification",
  management_fee_occurrence: "Management fee",
  owner_balance_adjustment: "Balance adjustment",
  owner_close_correction: "Correction",
  owner_component_transfer: "Balance transfer",
  owner_contribution: "Owner contribution",
  owner_distribution: "Payment to owner",
  owner_invoice_payment: "Property expense paid",
  owner_paid_cost: "Property cost paid by owner",
  owner_reimbursement: "Owner reimbursement",
  reversal: "Reversal",
  security_deposit_receipt: "Security deposit received",
  security_deposit_retained: "Security deposit retained",
  security_deposit_refund: "Security deposit refunded",
  tenant_rent_receipt: "Rent received",
};

// Plain name for an owner-balance source type. Never shows the database code.
export function ownerSourceTypeLabel(sourceType: string | null | undefined) {
  if (sourceType === "owner_direct_rent_receipt") return "Rent received by owner";
  return (sourceType && ownerStatementSourceLabels[sourceType]) || "Other activity";
}

function ownerStatementTransactionLabel(sourceType: string | undefined, fallback: string) {
  return sourceType && ownerStatementSourceLabels[sourceType]
    ? ownerStatementSourceLabels[sourceType]
    : fallback.replace(/\s+(?:\u00b7|\u00c2\u00b7|\|)\s+ips_held_owner_cash$/i, "");
}

export function ownerStatementCents(value: string) {

  const match = /^(-?)(\d+)\.(\d{2})$/.exec(value);

  if (!match) throw new Error("Owner Statement amount is not canonical.");

  const cents = Number(match[2]) * 100 + Number(match[3]);

  if (!Number.isSafeInteger(cents)) {

    throw new Error("Owner Statement amount exceeds the supported range.");

  }

  return match[1] === "-" ? -cents : cents;

}


function ownerStatementDescription(value: string) {
  return value
    .replace(/\s+(?:\u00b7|\u00c2\u00b7|\|)\s+(?:ips_held_owner_cash|owner_due_to_ips)$/i, "")
    .replace(/\bRent collected by (?:Nestory|IPS)\b/gi, "Rent received")
    .replace(/\bOwner invoice payment\b/gi, "Property expense paid")
    .replace(/\bOwner distribution\b/gi, "Payment to owner");
}
