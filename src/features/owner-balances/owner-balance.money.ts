import type { CanonicalOwnerBalanceAmount } from "./owner-balance.types";

const UNSIGNED_AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/;
const SIGNED_AMOUNT = /^(-?)(?:0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/;
const INVALID_AMOUNT_MESSAGE =
  "Enter a nonnegative amount with up to 12 integer digits and 2 decimal places.";

export function canonicalizeOwnerOpeningAmount(
  input: string,
): CanonicalOwnerBalanceAmount {
  const match = UNSIGNED_AMOUNT.exec(input);
  if (!match) throw new Error(INVALID_AMOUNT_MESSAGE);

  return appendMinorUnits(input, match[1]) as CanonicalOwnerBalanceAmount;
}

export function canonicalizeSignedOwnerOpeningAmount(
  input: string,
): CanonicalOwnerBalanceAmount {
  const match = SIGNED_AMOUNT.exec(input);
  if (!match) throw new Error("Invalid exact owner-opening amount returned by the database.");

  const canonical = appendMinorUnits(input, match[2]);
  return (canonical === "-0.00" ? "0.00" : canonical) as CanonicalOwnerBalanceAmount;
}

export function previewBalanceChange(balance: string, raw: string, direction: string) {
  const value = raw.trim();
  const target = direction === "balance";
  if ((!target && direction !== "take" && direction !== "add") ||
      !/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value) || (!target && value.startsWith("-"))) return null;
  const cents = (amount: string) => BigInt(canonicalizeSignedOwnerOpeningAmount(amount).replace(".", ""));
  const format = (amount: bigint) => {
    const digits = (amount < BigInt(0) ? -amount : amount).toString().padStart(3, "0");
    return `${amount < BigInt(0) ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
  };
  const current = BigInt(balance.replace(".", ""));
  const delta = target ? cents(value) - current : direction === "add" ? cents(value) : -cents(value);
  const magnitude = format(delta).replace(/^-/, "");
  if (delta === BigInt(0) || magnitude.length > 11) return null;
  return { amount: magnitude, direction: delta < BigInt(0) ? "take" : "add", result: format(current + delta) } as const;
}

function appendMinorUnits(input: string, fraction: string | undefined): string {
  const whole = input.includes(".") ? input.slice(0, input.indexOf(".")) : input;
  return `${whole}.${(fraction ?? "").padEnd(2, "0")}`;
}
