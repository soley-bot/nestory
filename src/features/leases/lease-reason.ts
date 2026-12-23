import { z } from "zod";

const NO_REASON = "No reason given";
const SHORTEST_STORED_REASON = 8;

// Staff may leave the reason empty. The history still needs a line of at least
// 8 characters, so an empty or very short reason is filled in here.
export const optionalReasonSchema = z
  .string()
  .trim()
  .max(500, "Keep the reason under 500 characters.")
  .transform((reason) => {
    if (!reason) return NO_REASON;
    return reason.length < SHORTEST_STORED_REASON ? `${reason} (staff note)` : reason;
  });
