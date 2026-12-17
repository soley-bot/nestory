import type { ZodIssue } from "zod";
import type { FinanceErrorRule } from "@/lib/finance/finance-error-message";

export type ReportCommandResult =
  | { status: "success" }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]>; nextStep?: "reviewDeductions" };

const labels: Record<string, string> = {
  closeReason: "Close reason", reopenReason: "Reopen reason", reason: "Reason",
  sourceReference: "Source reference", evidenceSha256: "Evidence fingerprint",
  signedAmount: "Correction amount", effectiveDate: "Effective date",
  monthStart: "Month", propertyId: "Property", ownerPersonId: "Owner",
};

export class ReportCommandValidationError extends Error {
  readonly fieldErrors: Record<string, string[]>;
  constructor(issues: ZodIssue[]) {
    super(issues[0]?.message ?? "Check the form.");
    this.fieldErrors = {};
    for (const issue of issues) {
      const field = String(issue.path[0] ?? "form");
      const label = labels[field] ?? "Selected record";
      const message = issue.code === "too_small" ? `${label}: enter at least ${issue.minimum} characters.`
        : issue.code === "too_big" ? `${label}: use no more than ${issue.maximum} characters.`
        : field === "evidenceSha256" ? "Evidence fingerprint: use the 64-character lowercase SHA-256 value."
        : `${label}: check the value and try again.`;
      (this.fieldErrors[field] ??= []).push(message);
    }
  }
}

const knownErrors: Record<string, string> = {
  owner_statement_draft_earlier_month_unresolved: "An earlier month needs preparation. Open Manage statement, then Review earlier month to resolve it.",
  owner_statement_draft_source_unresolved: "Open Manage statement to review the remaining checks for this owner and month.",
  owner_statement_draft_scope_invalid: "Select a month when this owner held the property.",
  owner_statement_draft_month_invalid: "Select a month between the first financial month and the current month.",
  owner_balance_period_closed: "This owner month is already closed. Refresh to view its statement.",
  owner_close_blocked: "The month cannot close yet. Recheck and resolve the remaining preparation checks.",
  owner_close_input_changed_concurrently: "Something changed in this month while it was closing. Refresh the page, then close the month again.",
  owner_close_reopen_required: "This month is already closed. Recheck its saved statement; use a corrected statement only if a correction is needed.",
  owner_statement_artifacts_incomplete: "Finish saving the missing statement files with Resume owner statement before reopening.",
  owner_statement_revision_not_closed: "Close the owner month before publishing its statement.",
  owner_statement_revision_not_current: "A newer close exists. Recheck and publish the current revision.",
  owner_statement_revision_already_published: "This revision is already published. Recheck to download its saved files.",
  owner_statement_pdf_font_unsupported: "The statement was saved, but the PDF could not be made because some text uses letters the PDF cannot show. Download the Excel file, and ask a finance admin to fix the PDF.",
  owner_close_correction_negative_component: "This correction would make a balance negative. Check the component and amount.",
  owner_close_correction_month_not_locked: "The financial month must be locked before recording a close correction.",
  owner_close_correction_target_invalid: "The correction revision has changed. Recheck and select the current preparing revision.",
  owner_close_correction_amount_invalid: "Enter a nonzero correction amount with at most two decimal places.",
  "Enter a nonzero correction amount.": "Enter a nonzero correction amount.",
  "Invalid exact owner-opening amount returned by the database.": "Enter the correction amount as a plain number with up to 2 decimals, for example 1250.50.",
  "Privileged email verification required.": "The statement files could not be finished because your sign-in needs an extra check. Ask a finance admin.",
};

/**
 * A finance command failed and its message is already plain English for staff
 * (made by financeErrorMessage). Forms show it as it is.
 */
export class ReportCommandMessageError extends Error {
  constructor(message: string, readonly nextStep?: "reviewDeductions") {
    super(message);
    this.name = "ReportCommandMessageError";
  }
}

/** The known database errors above, as rules for financeErrorMessage. */
export const REPORT_COMMAND_ERROR_RULES: readonly FinanceErrorRule[] = Object.entries(knownErrors)
  .filter(([code]) => /^[a-z0-9_]+$/.test(code))
  .map(([code, message]) => ({ codes: [code], message }));

export function expectedReportCommandError(error: unknown): ReportCommandResult | null {
  if (error instanceof ReportCommandValidationError) return {
    status: "error", message: Object.values(error.fieldErrors).flat().join(" "), fieldErrors: error.fieldErrors,
  };
  if (error instanceof ReportCommandMessageError) return {
    status: "error", message: error.message, ...(error.nextStep ? { nextStep: error.nextStep } : {}),
  };
  if (!(error instanceof Error)) return null;
  const message = knownErrors[error.message];
  return message ? { status: "error", message } : null;
}
