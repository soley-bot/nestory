// Inputs have already passed ISO date validation.
export function nextDeductionMonth(original: string) {
  const start = new Date(original.slice(0, 7) + "-01T00:00:00Z");
  if (!Number.isFinite(start.valueOf())) return "";
  start.setUTCMonth(start.getUTCMonth() + 1);
  return start.toISOString().slice(0, 10);
}
