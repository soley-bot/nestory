export const NOTHING_CHANGED_MESSAGE = "Nothing to change. It was already saved this way.";

// Saving a form without changing it is not a mistake, so callers report it as saved.
export function isNothingChanged(error: { message: string } | null) {
  return Boolean(error && /_unchanged\b/.test(error.message));
}
