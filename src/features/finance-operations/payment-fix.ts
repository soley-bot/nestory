import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Choose a date.");
const money = z.string().trim().regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/, "Enter an amount like 450 or 450.50.")
  .refine(value => Number(value) > 0, "Enter an amount greater than zero.");

/**
 * A payment fix cancels the old payment on its own date and records the
 * corrected payment. Staff only see one form with the old values filled in.
 */
export const paymentFixSchema = z.object({
  route: z.enum(["through_ips", "direct_to_owner"]),
  settlementId: z.string().uuid("Choose a payment."),
  invoiceId: z.string().uuid("Choose a bill."),
  originalDate: isoDate,
  originalAmount: money,
  originalReference: z.string().trim().max(160).default(""),
  amount: money,
  settlementDate: isoDate,
  reference: z.string().trim().max(160).default(""),
  receivingAccountId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  idempotencyKey: z.string().min(8).max(120),
  oldCancelled: z.enum(["0", "1"]).default("0"),
}).refine(value => value.route === "direct_to_owner" || Boolean(value.receivingAccountId), {
  message: "Choose where the money was received.",
  path: ["receivingAccountId"],
});

export type PaymentFixInput = z.infer<typeof paymentFixSchema>;

export function paymentFixChanges(input: Pick<PaymentFixInput, "originalDate" | "originalAmount" | "originalReference" | "settlementDate" | "amount" | "reference">) {
  const changes: string[] = [];
  if (input.settlementDate !== input.originalDate) changes.push(`date ${input.originalDate} to ${input.settlementDate}`);
  if (Number(input.amount).toFixed(2) !== Number(input.originalAmount).toFixed(2)) {
    changes.push(`amount ${Number(input.originalAmount).toFixed(2)} to ${Number(input.amount).toFixed(2)}`);
  }
  if ((input.reference ?? "").trim() !== (input.originalReference ?? "").trim()) changes.push("reference");
  return changes;
}

/** Audit reason written on the cancelled payment. Staff never type it. */
export function paymentFixReason(changes: string[]) {
  return `Payment fixed: ${changes.join("; ")}`.slice(0, 500);
}
