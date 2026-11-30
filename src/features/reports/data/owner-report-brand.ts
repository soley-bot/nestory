import type { UnitProfitLossLine } from "../reports.types";

export const ipsCompanyName = "IPS Cambodia";
export const ipsRuleColor = "#007f90";
export type ReportLogo = { bytes: Uint8Array; width: number; height: number };

export function ownerFacingProfitLossLine(line: UnitProfitLossLine): UnitProfitLossLine {
  // These two recognition rules append the posting date to the original memo.
  const hasPostingNote = line.recognitionBasis === "rent_billing_month"
    || line.recognitionBasis === "management_fee_rent_billing_month";
  return { ...line,
    description: hasPostingNote ? line.description.replace(/ \(posted \d{4}-\d{2}-\d{2}\)$/, "") : line.description,
    name: line.sourceType === "management_fee_occurrence" ? ipsCompanyName : line.name,
  };
}
