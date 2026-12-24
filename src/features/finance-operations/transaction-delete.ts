import { z } from "zod";
import { OWNER_ALREADY_PAID_RULE } from "@/lib/finance/finance-error-catalog";
import { financeErrorMessage, type DatabaseErrorLike, type FinanceErrorRule } from "@/lib/finance/finance-error-message";

export const transactionDeleteSchema = z.object({
  kind: z.enum(["distribution", "contribution", "tenant-invoice", "tenant-payment", "owner-collection"]),
  id: z.string().uuid("Choose a valid transaction."),
  propertyId: z.string().uuid("Choose a valid property."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.").refine(value => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Choose a valid date."),
  reason: z.string().trim().min(8, "Enter a reason with at least 8 characters.").max(500),
  idempotencyKey: z.string().min(8).max(120),
  expectedLines: z.string().optional().transform((value, context) => {
    if (!value) return undefined;
    try {
      return z.array(z.object({ id: z.string().uuid(), amount: z.string().regex(/^-?\d{1,12}\.\d{2}$/) })).min(1).max(500).parse(JSON.parse(value));
    } catch { context.addIssue({ code: "custom", message: "Refresh the invoice before voiding it." }); return z.NEVER; }
  }),
}).refine(value => value.kind !== "tenant-invoice" || Boolean(value.expectedLines?.length), "Refresh the invoice before voiding it.");

export type TransactionDeleteEntry = {
  kind: z.infer<typeof transactionDeleteSchema>["kind"];
  id: string;
  propertyId: string;
  date: string;
  label: string;
  amount: number;
  expectedLines?: Array<{ id: string; amount: string }>;
};

export const transactionUndoLabels: Record<TransactionDeleteEntry["kind"], string> = {
  "tenant-invoice": "Void invoice",
  "tenant-payment": "Remove payment",
  "owner-collection": "Remove owner collection",
  contribution: "Reverse contribution",
  distribution: "Reverse distribution",
};

/** Messages for the reverse / void buttons. They win over the shared finance catalog. */
export const transactionCommandRules: readonly FinanceErrorRule[] = [
  OWNER_ALREADY_PAID_RULE,
  { codes: ["payment_correction_funding_review"],
    message: "A later charge or payout may need this money. Check how it was paid before changing this receipt." },
  { codes: ["payment_correction_source_changed"],
    message: "This payment changed. Refresh the invoice and check its history." },
  { codes: ["payment_correction_inputs_invalid"],
    message: "Check the amount and choose today or an earlier date." },
  { codes: ["tenant_rent_date_owner_assignment_required", "tenant_rent_date_owner_roster_changed"],
    message: "Check who owned the property on the payment date before changing it." },
  { pattern: /privileged_email_step_up_required/, message: "Verify your email first, then try again." },
  { codes: ["tenant_payment_owner_allocation_required"],
    message: "This rent payment is not linked to the owner yet. Open it in Owner accounts first, then reverse the payment." },
  { pattern: /Reversal date cannot be before the (original )?payment date/i,
    message: "The reversal date cannot be before the payment date. Choose the payment date or a later day." },
  { pattern: /Reversal date cannot be before the confirmation date/i,
    message: "The reversal date cannot be before the day the owner got the rent. Choose that day or a later day." },
  { pattern: /forbidden|permission|not authorized/i, message: "You do not have permission to change this. Ask a finance admin." },
  { pattern: /closed|month_locked|month is locked/i, message: "This month is closed. Choose a date in an open month, or ask a finance admin to reopen it." },
  { codes: ["owner_cash_consumption_incomplete"],
    message: "This owner's money is not fully assigned yet. Open the owner statement, choose Prepare draft, then try again." },
  { pattern: /dependent_owner_cash|consumed|held_cash|insufficient|underfund/i,
    message: "This money is already used by a later payment. Check the later payments before you reverse this one." },
  { pattern: /already|not_issued|target_missing/i, message: "This was already changed. Refresh the page to see it." },
  { pattern: /idempotency|sources_changed|serialization/i, message: "This changed while you were working. Refresh the page and check it again." },
  { pattern: /(tenant|owner)_invoice_(has_settlements|settlement_active)/,
    message: "This invoice has payments. Reverse the payments first, then void the invoice." },
];

export function transactionCommandError(error: DatabaseErrorLike, where = "transaction_command") {
  return financeErrorMessage(error, { rules: transactionCommandRules, where });
}
