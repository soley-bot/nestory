import { formatCalendarDate } from "@/lib/dates/format";
import type {
  ReportPropertyOption,
  ReportsViewQuery,
  TrustedReport,
} from "@/features/reports/reports.types";

export function formatLongReportDate(value: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "long",
    weekday: "long",
    year: "numeric",
  })
    .formatToParts(new Date(value))
    .reduce<Record<string, string>>((dateParts, part) => {
      dateParts[part.type] = part.value;
      return dateParts;
    }, {});

  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`;
}

export function getReportScopeLabel(
  propertyId: string,
  propertyOptions: ReportPropertyOption[],
) {
  if (propertyId === "all") {
    return "All properties";
  }

  return (
    propertyOptions.find((property) => property.id === propertyId)?.label ??
    "Selected property"
  );
}

export function slugifyReportPart(value: string) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "report";
}

export function getReportExportFilename(
  report: TrustedReport,
  viewQuery: ReportsViewQuery,
  extension: "csv" | "pdf" | "xlsx",
) {
  if (report.kind === "rent-roll") return `${report.exportFilenameBase}-current-${slugifyReportPart(report.scopeLabel)}.${extension}`;
  if (["transactions", "management-fees", "rent-collections"].includes(report.kind)) {
    const period = viewQuery.dateFrom || viewQuery.dateTo ? `${viewQuery.dateFrom || viewQuery.month}-${viewQuery.dateTo || viewQuery.month}` : viewQuery.month;
    return `${report.exportFilenameBase}-${slugifyReportPart(period)}-${slugifyReportPart(report.scopeLabel)}.${extension}`;
  }
  if (report.kind === "people-readiness") {
    return `${report.exportFilenameBase}-current-${viewQuery.peopleArchiveState}.${extension}`;
  }

  return `${report.exportFilenameBase}-${viewQuery.month}-${slugifyReportPart(
    report.scopeLabel,
  )}.${extension}`;
}

// "2026-12-01", "2026-12-31" -> "01 Dec 2026 - 31 Dec 2026", matching dates on screens.
export function formatReportDateRange(start: string, end: string) {
  return `${formatCalendarDate(start)} - ${formatCalendarDate(end)}`;
}

// Exact cents -> "$1,500.00" / "-$25.00" without floating-point rounding.
export function formatReportDollars(cents: bigint) {
  const zero = BigInt(0);
  const absolute = cents < zero ? -cents : cents;
  const whole = (absolute / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = String(absolute % BigInt(100)).padStart(2, "0");
  return `${cents < zero ? "-" : ""}$${whole}.${fraction}`;
}
