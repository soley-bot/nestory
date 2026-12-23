const unitCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Orders unit names the way staff read them: 802 before 1002, 7E1 before 27E4. */
export function compareUnitNames(first: string | null | undefined, second: string | null | undefined) {
  if (!first || !second) return Number(!first) - Number(!second);
  return unitCollator.compare(first, second);
}

/** One line naming every unit of a property, short enough for a list. */
export function summarizeUnitNames(names: readonly string[], limit = 2) {
  const sorted = [...names].sort(compareUnitNames);
  if (sorted.length <= limit) return sorted.join(", ");
  return `${sorted.slice(0, limit).join(", ")} and ${sorted.length - limit} more`;
}
