import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

export const NOT_CLEAR_SOURCE_TYPES = [
  "expense_transaction",
  "tenant_invoice_payment",
  "lease_deposit_event",
  "owner_cash_event",
  "property_withdrawal",
] as const;

export type NotClearSourceType = (typeof NOT_CLEAR_SOURCE_TYPES)[number];

export type NotClearRequest = {
  dayUnknown: boolean;
  note: string | null;
};

const DEFAULT_NOT_CLEAR_NOTE = "Check this entry";

/**
 * Reads the "I don't know the day" and "Not clear" choices of a money form.
 * Returns null when the entry is clear. A day-unknown entry must be dated on
 * the 1st of its month; anything else is a form error.
 */
export function readNotClearRequest(
  formData: FormData,
  entryDate: string,
): { error: string } | NotClearRequest | null {
  const dayUnknown = formData.get("dayUnknown") === "1";
  const notClear = formData.get("notClear") === "1";
  const rawNote = formData.get("notClearNote");
  const typedNote = typeof rawNote === "string" ? rawNote.trim().slice(0, 300) : "";
  if (dayUnknown && !/^\d{4}-\d{2}-01$/.test(entryDate)) {
    return { error: "Choose the month. The entry is saved on the 1st of that month." };
  }
  if (!dayUnknown && !notClear) return null;
  const note = notClear ? (typedNote.length >= 2 ? typedNote : DEFAULT_NOT_CLEAR_NOTE) : null;
  return { dayUnknown, note };
}

/**
 * Marks a saved entry "Not clear". The entry itself is already saved, so a
 * failure here never undoes it; the caller only adds a short warning.
 */
export async function flagEntryNotClear(
  client: SupabaseClient<Database>,
  organizationId: string,
  sourceType: NotClearSourceType,
  sourceId: string,
  request: NotClearRequest,
): Promise<boolean> {
  try {
    const { error } = await client.rpc("flag_finance_entry_not_clear", {
      p_day_unknown: request.dayUnknown,
      p_note: request.note as string,
      p_organization_id: organizationId,
      p_source_id: sourceId,
      p_source_type: sourceType,
    });
    return !error;
  } catch {
    return false;
  }
}

export const NOT_CLEAR_SAVE_FAILED_MESSAGE =
  "It was saved, but we could not add it to the Not clear list. Tell your manager what to check.";

export function withNotClearMessage(message: string, request: NotClearRequest | null, flagged: boolean) {
  if (!request) return message;
  if (!flagged) return `${message} ${NOT_CLEAR_SAVE_FAILED_MESSAGE}`;
  return `${message} Added to Not clear.`;
}
