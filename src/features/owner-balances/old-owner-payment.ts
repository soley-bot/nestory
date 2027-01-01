import type { FinanceErrorRule } from "@/lib/finance/finance-error-message";

/** The month of an old payment, posted by both Pay owner forms. Empty for a normal payment. */
export function readOldPaymentMonth(formData: FormData): string | null {
  const month = formData.get("oldPaymentMonth");
  return typeof month === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ? month : null;
}

export const OLD_OWNER_PAYMENT_RULES: readonly FinanceErrorRule[] = [
  { codes: ["old_owner_payment_already_recorded"],
    message: "A payment to this owner is already recorded for this month. This payment was not saved." },
  { codes: ["old_owner_payment_month_mismatch"],
    message: "Choose a date in the month of the old payment." },
];
