export function getPreviousBusinessMonthValue(businessMonth: string) {
  const [year, month] = businessMonth.split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

export function getBusinessDateValue(
  date = new Date(),
  timeZone = "Asia/Phnom_Penh",
) {
  const { day, month, year } = getBusinessDateParts(date, timeZone);

  return `${year}-${month}-${day}`;
}

/**
 * Default date for a new entry in a chosen month: today when the month is the
 * current month, otherwise the 1st of that month (only the month must be right).
 */
export function defaultEntryDate(month: string, today = getBusinessDateValue()) {
  return today.startsWith(`${month}-`) ? today : `${month}-01`;
}

export function getBusinessMonthValue(
  date = new Date(),
  timeZone = "Asia/Phnom_Penh",
) {
  const { month, year } = getBusinessDateParts(date, timeZone);

  return `${year}-${month}`;
}

function getBusinessDateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date);
  const getPart = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return {
    day: getPart("day"),
    month: getPart("month"),
    year: getPart("year"),
  };
}
