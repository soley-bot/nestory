import { AsyncLocalStorage } from "node:async_hooks";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { ipsRuleColor, ownerFacingProfitLossLine, type ReportLogo } from "./owner-report-brand";
import { ownerStatementCash, type StatementCashView } from "@/features/reports/data/owner-statement-cash";
import { needsUnicodeFont, unicodeFontObjects, unicodeTextCommands, unicodeTextWidth, UnsupportedReportTextError } from "./pdf-unicode-font";
import { profitLossSummaryRows, profitLossBasisNote, formatProfitLossAmount, type ProfitLossFunding } from "./profit-loss-funding";
import {
  formatLongReportDate,
  getReportExportFilename,
} from "@/features/reports/data/report-format";
import { formatCalendarDate } from "@/lib/dates/format";
import type { OwnerStatementPublicationModel } from "@/features/reports/data/owner-statement-report";
import type {
  OccupancyReport,
  OccupancyReportRow,
  ReportsViewQuery,
  TrustedReport,
  UnitProfitLossLine,
} from "@/features/reports/reports.types";

type PdfExport = {
  body: Uint8Array;
  filename: string;
};

type PdfExportValidation = {
  validation: {
    message: string;
    status: 400 | 409;
  };
};

type PdfPage = {
  rows: PdfTableRow[];
};

type PdfTableRow = {
  cells: string[];
  fill?: string;
  fontSize?: number;
  height: number;
  index: number;
  isBold?: boolean;
  lineHeight?: number;
  lines: string[][];
  textColor?: string;
};

type PdfColumn = {
  align?: "center" | "left" | "right";
  label: string;
  maxLines?: number;
  width: number;
};

type PdfPageSize = {
  height: number;
  width: number;
};

type PdfImageAsset = {
  bytes: Uint8Array;
  height: number;
  name: string;
  width: number;
};

type DrawTextOptions = {
  align?: "center" | "left" | "right";
  bold?: boolean;
  color?: string;
  fontSize?: number;
  width?: number;
};

type BuildPdfRowOptions = Pick<
  PdfTableRow,
  "fill" | "fontSize" | "isBold" | "lineHeight" | "textColor"
> & {
  minHeight?: number;
  verticalPadding?: number;
};

type IncomeExpenseStatementEntry = {
  amount: number;
  category: string;
  currency: string;
  date: string;
  description: string;
  direction: "Expense" | "Income";
  name: string;
  property: string;
};

type UnitStatementFlowRow =
  | { height: number; kind: "section"; label: "EXPENSES" | "INCOME" }
  | {
      continued?: boolean;
      height: number;
      kind: "category";
      label: string;
    }
  | { height: number; kind: "entry"; line: UnitProfitLossLine; description?: string[]; cells?: string[][]; continued?: boolean }
  | { height: number; kind: "empty"; label: string }
  | {
      height: number;
      kind: "subtotal";
      label: "Expenses subtotal" | "Income subtotal";
      value: string;
    }
  | {
      expenseTotal: string;
      height: number;
      incomeTotal: string;
      kind: "totals";
      netIncome: string;
      funding?: ProfitLossFunding;
      summaryRows: ReturnType<typeof profitLossSummaryRows>;
    };

type UnitStatementPage = {
  firstPage: boolean;
  rows: UnitStatementFlowRow[];
};

const pageWidth = 842;
const pageHeight = 595;
const landscapePageSize: PdfPageSize = {
  height: pageHeight,
  width: pageWidth,
};

const marginX = 36;
const tableWidth = 770;
const unitStatementContentWidth = 770;
const rowFontSize = 8.2;
const rowLineHeight = 10.4;
const cellPaddingX = 5;
const tableTopY = 382;
const trustedTableTopY = 350;
const statementTableTopY = 438;
const tableBottomY = 45;
const headerRowHeight = 24;
const unitStatementFirstContentTop = 438;
const unitStatementContinuationContentTop = 438;
const unitStatementContentBottom = 58;
const unitStatementSectionHeight = 22;
const unitStatementCategoryTextWidth = 310;
const unitStatementEmptyHeight = 30;
const unitStatementSubtotalHeight = 24;
const unitStatementTotalsHeight = 76;

const colors = {
  accent: "#2f5f7f",
  border: "#cbd5df",
  headerFill: "#edf3f8",
  ink: "#17212b",
  muted: "#5d6b78",
  rowAlt: "#f8fafc",
  rowFill: "#ffffff",
  soft: "#f3f6f9",
  warning: "#ad5700",
};

const statementColumns: PdfColumn[] = [
  { label: "Date", maxLines: 1, width: 92 },
  { label: "Type", maxLines: 1, width: 70 },
  { label: "Name / Record", maxLines: 2, width: 142 },
  { label: "Property", maxLines: 2, width: 160 },
  { align: "right", label: "Amount", maxLines: 1, width: 96 },
  { label: "Description", maxLines: 2, width: 210 },
];

const unitStatementColumns: PdfColumn[] = [
  { label: "Account", width: 100 }, { label: "Date", width: 75 }, { label: "Type", width: 58 },
  { label: "Name", width: 108 }, { label: "Property / unit", width: 122 },
  { label: "Description", width: 222 }, { align: "right", label: "Amount", width: 85 },
];

const sourceTraceColumns: PdfColumn[] = [
  { label: "Report row", maxLines: 3, width: 160 },
  { label: "Source", maxLines: 3, width: 150 },
  { label: "Source ID", maxLines: 4, width: 170 },
  { label: "Source link", maxLines: 10, width: 290 },
];



const columns: PdfColumn[] = [
  { align: "center", label: "No.", maxLines: 1, width: 30 },
  { label: "Property Name", maxLines: 2, width: 168 },
  { label: "Unit no. / Floor", maxLines: 2, width: 92 },
  { label: "Type", maxLines: 2, width: 72 },
  { label: "Inclusion", maxLines: 2, width: 70 },
  { align: "right", label: "Price", maxLines: 1, width: 86 },
  { label: "Property Code", maxLines: 2, width: 72 },
  { label: "Remark", maxLines: 3, width: 180 },
];

export async function getReportPdf(
  organizationId: string,
  organizationName: string,
  viewQuery: ReportsViewQuery,
): Promise<PdfExport | PdfExportValidation> {
  // Keep pure PDF rendering available to Node recovery/fixture runners without
  // loading request-bound Server Component dependencies.
  const { getTrustedReport } = await import("@/features/reports/data/trusted-report");
  const readinessReport = await getTrustedReport({
    organizationId,
    viewQuery,
  });
  if (readinessReport.exportValidation) {
    return { validation: readinessReport.exportValidation };
  }
  try {
    const ownerReportLogo = organizationId === PILOT_ORGANIZATION_ID && readinessReport.unitProfitLossLines
      ? await (await import("./owner-statement-presentation")).loadPilotStatementLogo() : undefined;
    return {
      body: buildTrustedReportPdf({ organizationName, report: readinessReport, ownerReportLogo }),
      filename: getReportExportFilename(readinessReport, viewQuery, "pdf"),
    };
  } catch (error) {
    if (error instanceof UnsupportedReportTextError) {
      return { validation: { message: error.message, status: 400 } };
    }
    throw error;
  }
}

export function buildTrustedReportPdf({
  organizationName,
  report,
  ownerReportLogo,
}: {
  organizationName: string;
  report: TrustedReport;
  ownerReportLogo?: ReportLogo;
}) {
  if (
    report.kind === "unit-profit-loss" &&
    report.unitProfitLossLines !== undefined
  ) {
    return buildUnitProfitLossStatementPdf({ organizationName, report, ownerReportLogo });
  }
  if (report.kind === "income-expense") {
    return buildIncomeExpenseStatementPdf({ organizationName, report });
  }
  if (["transactions", "management-fees", "rent-roll", "rent-collections", "monthly-owner-activity"].includes(report.kind) && report.columns.length > 6) {
    // Wide operational tables are split into readable column panels. Every
    // panel repeats the record identity; no selected column is dropped.
    const panelSize = report.kind === "monthly-owner-activity" ? 4 : 5;
    const sections = Array.from({ length: Math.ceil(report.columns.length / panelSize) }, (_, index) => {
      const panel = { ...report, title: `${report.title} - columns ${index * panelSize + 1}-${Math.min(report.columns.length, index * panelSize + panelSize)}`, columns: report.columns.slice(index * panelSize, index * panelSize + panelSize) };
      const columns = buildTrustedReportPdfColumns(panel);
      return paginateRows(buildTrustedReportPdfRows(panel, columns), trustedTableTopY).map((page) => ({ page, columns, panel }));
    }).flat();
    const sourceRows = buildTrustedReportSourceTraceRows(report);
    const sourcePages = sourceRows.length ? paginateRows(sourceRows, trustedTableTopY) : [];
    const totalPages = sections.length + sourcePages.length;
    return createPdfDocument([
      ...sections.map(({ page, columns, panel }, pageIndex) => renderTrustedReportPage({ organizationName, page, pageIndex, report: panel, reportColumns: columns, totalPages })),
      ...sourcePages.map((page, index) => renderTrustedReportSourceTracePage({ organizationName, page, pageIndex: sections.length + index, report, totalPages })),
    ]);
  }
  const reportColumns = buildTrustedReportPdfColumns(report);
  const rows = buildTrustedReportPdfRows(report, reportColumns);
  const pages = paginateRows(rows, trustedTableTopY);
  const sourceTraceRows = buildTrustedReportSourceTraceRows(report);
  const sourceTracePages =
    sourceTraceRows.length > 0 ? paginateRows(sourceTraceRows, trustedTableTopY) : [];
  const totalPages = pages.length + sourceTracePages.length;
  const pageCommands = pages.map((page, pageIndex) =>
    renderTrustedReportPage({
      organizationName,
      page,
      pageIndex,
      report,
      reportColumns,
      totalPages,
    }),
  );
  pageCommands.push(
    ...sourceTracePages.map((page, sourcePageIndex) =>
      renderTrustedReportSourceTracePage({
        organizationName,
        page,
        pageIndex: pages.length + sourcePageIndex,
        report,
        totalPages,
      }),
    ),
  );

  return createPdfDocument(pageCommands);
}

export type OwnerStatementPresentation = {
  ipsBranded?: boolean;
  unitLabel?: string;
  unitSourceLabel?: string;
  transactionDetails?: Record<number, import("./owner-statement-transaction-details").StatementTransactionDetail>;
  correctionSources?: import("./owner-statement-corrections").StatementCorrectionSources;
  logo?: Omit<PdfImageAsset, "name">;
  organizationName: string;
  ownerName: string;
  propertyLabel: string;
};

type OwnerStatementTransaction = {
  name?: string;
  property?: string;
  unit?: string;
  balanceCents: number;
  cashInCents: number;
  cashOutCents: number;
  date: string;
  details: string;
  type: string;
  continued?: boolean;
};

const ownerStatementMargin = 28;
const ownerStatementTableWidth = 784;
const ownerStatementRight = ownerStatementMargin + ownerStatementTableWidth;
const ownerStatementCellPadding = 6;
const ownerStatementTableTop = 442;
const ownerStatementTableBottom = 64;
const ownerStatementRowHeight = 26;
const ownerStatementDetailsWidth = 110;
const ownerStatementColumns: PdfColumn[] = [
  { label: "Date", width: 60 }, { label: "Type", width: 52 },
  { label: "Property", width: 110 }, { label: "Unit", width: 80 },
  { label: "Name", width: 130 }, { label: "Category", width: 110 },
  { align: "right", label: "Cash Out", width: 80 },
  { align: "right", label: "Cash In", width: 80 },
  { align: "right", label: "Balance", width: 82 },
];

const legacyOwnerStatementText = new AsyncLocalStorage<boolean>();

// Verify an interrupted pre-Unicode upload against its original bytes only.
export function buildLegacyOwnerStatementPdf(
  model: OwnerStatementPublicationModel,
  presentation: OwnerStatementPresentation,
) {
  return legacyOwnerStatementText.run(true, () => buildOwnerStatementPdf(model, presentation));
}

export function buildOwnerStatementPdf(
  model: OwnerStatementPublicationModel,
  presentation: OwnerStatementPresentation,
) {
  return buildOwnerCashStatementPdf(model, presentation, ownerStatementCash(model, presentation.correctionSources));
}

type StatementPeriod = Pick<OwnerStatementPublicationModel, "monthStart" | "currency">;
export function buildOwnerCashStatementPdf(
  model: StatementPeriod, presentation: OwnerStatementPresentation, cash: StatementCashView,
) {
  const pages: OwnerStatementTransaction[][] = [[]];
  const fontSize = presentation.ipsBranded ? 8.2 : 6.8;
  let used = ownerStatementRowHeight;
  for (const transaction of cash.transactions.filter(row => row.cashInCents !== 0 || row.cashOutCents !== 0)) {
    const detail = presentation.transactionDetails?.[transaction.lineNumber];
    if (!detail?.unit) throw new Error("Statement transaction unit attribution is required before export.");
    const fields = { details: [detail.category, 110], property: [presentation.propertyLabel, 110], unit: [detail.unit, 80], name: [detail.name, 130] } as const;
    const wrapped = Object.fromEntries(Object.entries(fields).map(([key, [text, width]]) => [key, chunk(wrapText(text, width - ownerStatementCellPadding * 2, fontSize, Number.MAX_SAFE_INTEGER), 24)]));
    const count = Math.max(1, ...Object.values(wrapped).map(parts => parts.length));
    for (let index = 0; index < count; index++) {
      const segment = (key: string) => wrapped[key]?.[index]?.join(" ") ?? "";
      const row = { ...transaction, property: segment("property"), unit: segment("unit"), name: segment("name"), type: transaction.type === "Deposit reclassification" ? transaction.type : transaction.cashInCents > 0 ? "Payment" : "Expense", details: segment("details"), continued: index > 0 };
      const height = ownerStatementTransactionHeight(row, fontSize);
      if (used + height > ownerStatementTableTop - headerRowHeight - ownerStatementTableBottom - ownerStatementRowHeight) {
        pages.push([]);
        used = ownerStatementRowHeight;
      }
      pages[pages.length - 1].push(row);
      used += height;
    }
  }
  const totalPages = pages.length;
  const commands = pages.map((transactions, pageIndex) =>
    renderOwnerStatementPage({
      cash,
      model,
      pageNumber: pageIndex + 1,
      pageOffset: 0,
      presentation,
      totalPages,
      transactions,
    }),
  );
  const assets = presentation.logo
    ? [{ ...presentation.logo, name: "Logo" }]
    : [];
  return createPdfDocument(commands, landscapePageSize, assets);
}

function renderOwnerStatementPage({
  cash,
  model,
  pageNumber,
  pageOffset,
  presentation,
  totalPages,
  transactions,
}: {
  cash: StatementCashView;
  model: StatementPeriod;
  pageNumber: number;
  pageOffset: number;
  presentation: OwnerStatementPresentation;
  totalPages: number;
  transactions: OwnerStatementTransaction[];
}) {
  const commands: string[] = [];
  drawOwnerStatementHeader(commands, model, presentation);
  drawOwnerStatementTableHeader(commands, presentation.ipsBranded);

  let y = ownerStatementTableTop - headerRowHeight;
  {
    y -= ownerStatementRowHeight;
    drawOwnerStatementRow(commands, {
      balanceCents: pageNumber === 1 ? cash.openingCents : (transactions[0]?.balanceCents ?? cash.closingCents) - (transactions[0]?.continued ? 0 : (transactions[0]?.cashInCents ?? 0) - (transactions[0]?.cashOutCents ?? 0)),
      cashInCents: 0,
      cashOutCents: 0,
      date: "",
      details: pageNumber === 1 ? "Opening balance" : "Balance brought forward",
      type: "",
    }, y, 0, true, false, presentation.ipsBranded);
  }
  if (transactions.length > 0) {
    transactions.forEach((transaction, index) => {
      y -= ownerStatementTransactionHeight(transaction, presentation.ipsBranded ? 8.2 : 6.8);
      drawOwnerStatementRow(commands, transaction, y, index + (pageNumber === 1 ? 1 : 0), false, false, presentation.ipsBranded);
    });
  }

  if (pageNumber + pageOffset === totalPages) {
    y -= ownerStatementRowHeight;
    drawOwnerStatementRow(commands, {
      balanceCents: cash.closingCents, cashInCents: cash.cashInCents,
      cashOutCents: cash.cashOutCents, date: "", type: "", details: "Closing balance",
    }, y, transactions.length + 1, false, true, presentation.ipsBranded);
  }

  if (cash.depositCents !== null) {
    if (!presentation.ipsBranded) {
      drawText(commands, `Tenant deposits (held separately): ${formatOwnerStatementMoney(cash.depositCents)}`, ownerStatementMargin, 42, { fontSize: 7 });
    } else if (pageNumber + pageOffset === totalPages) {
      drawText(commands, `Tenant deposits held separately     ${formatOwnerStatementMoney(cash.depositCents, true)}`,
        ownerStatementMargin, y - 18, { fontSize: 8, color: colors.muted });
    }
  }
  drawOwnerStatementFooter(commands, model, presentation, pageNumber + pageOffset, totalPages);
  return commands.join("\n");
}

function drawOwnerStatementHeader(
  commands: string[],
  model: StatementPeriod,
  presentation: OwnerStatementPresentation,
) {
  const branded = presentation.ipsBranded || Boolean(presentation.unitLabel);
  if (branded) {
    drawText(commands, "OWNER STATEMENT", ownerStatementRight - 375, 548, { align: "right", bold: true, fontSize: 19, width: 358 });
    const caption = [presentation.unitSourceLabel, `Amounts in ${model.currency}`].filter(Boolean).join(" | ");
    drawText(commands, caption, ownerStatementRight - 375, 530, { align: "right", fontSize: 9, width: 375 });
  } else {
    drawText(commands, "Owner Statement", ownerStatementMargin + 6, 551, { fontSize: 24, width: 500 });
    drawText(commands, `Currency: ${model.currency}`, ownerStatementMargin + 6, 530, { fontSize: 9, width: 400 });
  }
  if (presentation.logo) {
    const fitted = fitImage(presentation.logo, 150, 49);
    const x = branded ? ownerStatementMargin : ownerStatementRight - fitted.width;
    drawImage(commands, "Logo", x, 523, fitted.width, fitted.height);
  }
  drawLine(commands, ownerStatementMargin, 515, ownerStatementRight, 515, branded ? ipsRuleColor : colors.border, branded ? 0.7 : 0.4);

  const identityWidth = ownerStatementTableWidth / 3;
  const identityLeft = ownerStatementMargin + ownerStatementCellPadding;
  const identityContentWidth = identityWidth - ownerStatementCellPadding * 2;
  drawStatementIdentity(commands, "Owner", presentation.ownerName, identityLeft, 497, identityContentWidth);
  drawStatementIdentity(commands, presentation.unitLabel ? "Property / unit" : "Property",
    [presentation.propertyLabel, presentation.unitLabel].filter(Boolean).join(" / "), identityLeft + identityWidth, 497, identityContentWidth);
  drawStatementIdentity(commands, "Period", ownerStatementPeriod(model.monthStart), identityLeft + identityWidth * 2, 497, identityContentWidth, "right");

}

function drawStatementIdentity(
  commands: string[],
  label: string,
  value: string,
  x: number,
  y: number,
  width: number,
  align: "left" | "right" = "left",
) {
  drawText(commands, label.toUpperCase(), x, y, {
    align,
    bold: true,
    color: colors.muted,
    fontSize: 6.6,
    width,
  });
  const lines = wrapText(value, width, 10.5, 2);
  lines.forEach((line, index) => drawText(commands, line, x, y - 15 - index * 13, {
    align,
    bold: true,
    color: colors.ink,
    fontSize: 10.5,
    width,
  }));
}

function drawOwnerStatementTableHeader(commands: string[], branded = false) {
  drawRect(
    commands,
    ownerStatementMargin,
    ownerStatementTableTop - headerRowHeight,
    ownerStatementTableWidth,
    headerRowHeight,
    { fill: branded ? "#eaf1f2" : "#e7eef5" },
  );
  let x = ownerStatementMargin;
  for (const column of ownerStatementColumns) {
    drawText(commands, column.label, x + ownerStatementCellPadding, ownerStatementTableTop - 15, {
      align: column.align,
      bold: true,
      color: colors.ink,
      fontSize: 7.1,
      width: column.width - ownerStatementCellPadding * 2,
    });
    x += column.width;
  }
}

function ownerStatementTransactionHeight(transaction: OwnerStatementTransaction, fontSize = 6.8) {
  return Math.max(ownerStatementRowHeight, ...[[transaction.details, ownerStatementDetailsWidth], [transaction.property ?? "", 110], [transaction.unit ?? "", 80], [transaction.name ?? "", 130], [transaction.type, 52]].map(([text, width]) => wrapText(String(text), Number(width) - ownerStatementCellPadding * 2, fontSize, Number.MAX_SAFE_INTEGER).length * 9 + 12));
}

function drawOwnerStatementRow(
  commands: string[],
  transaction: OwnerStatementTransaction,
  y: number,
  index: number,
  opening = false,
  totals = false,
  ipsBranded = false,
) {
  const fontSize = ipsBranded ? 8.2 : 6.8;
  const height = opening ? ownerStatementRowHeight : ownerStatementTransactionHeight(transaction, fontSize);
  if (ipsBranded ? totals || index % 2 === 1 : opening || totals) {
    drawRect(commands, ownerStatementMargin, y, ownerStatementTableWidth, height, {
      fill: ipsBranded ? totals ? "#eaf1f2" : "#f6f9f9" : colors.soft,
    });
  }
  drawLine(commands, ownerStatementMargin, y, ownerStatementRight, y, colors.border, 0.35);
  const values = [
    transaction.date ? formatCalendarDate(transaction.date) : "",
    opening ? "" : transaction.continued ? "Continued" : transaction.type,
    transaction.property ?? "", transaction.unit ?? "", transaction.name ?? "",
    transaction.details,
    opening || transaction.continued || transaction.cashOutCents === 0 ? (ipsBranded ? "" : "-") : formatOwnerStatementMoney(transaction.cashOutCents, ipsBranded),
    opening || transaction.continued || transaction.cashInCents === 0 ? (ipsBranded ? "" : "-") : formatOwnerStatementMoney(transaction.cashInCents, ipsBranded),
    transaction.continued ? "" : formatOwnerStatementMoney(transaction.balanceCents, ipsBranded),
  ];  let x = ownerStatementMargin;
  ownerStatementColumns.forEach((column, cellIndex) => {
    const value = values[cellIndex] ?? "";
    const lines = ipsBranded && !value ? [] : wrapText(value, column.width - ownerStatementCellPadding * 2, fontSize, Number.MAX_SAFE_INTEGER);
    lines.forEach((line, lineIndex) => drawText(commands, line, x + ownerStatementCellPadding, y + (height + lines.length * 9) / 2 - 8 - lineIndex * 9, {
      align: totals && cellIndex === 5 ? "right" : column.align,
      bold: totals || cellIndex === values.length - 1,
      color: opening ? colors.muted : colors.ink,
      fontSize,
      width: column.width - ownerStatementCellPadding * 2,
    }));
    x += column.width;
  });
}

function drawOwnerStatementFooter(
  commands: string[],
  model: StatementPeriod,
  presentation: OwnerStatementPresentation,
  pageNumber: number,
  totalPages: number,
) {
  drawLine(commands, ownerStatementMargin, 28, ownerStatementRight, 28, colors.border, 0.6);
  if (!presentation.ipsBranded) drawText(commands, presentation.organizationName, ownerStatementMargin, 14, {
    color: colors.muted,
    fontSize: 6.5,
    width: 230,
  });
  if (!presentation.ipsBranded) drawText(commands, ownerStatementPeriod(model.monthStart), 260, 14, {
    align: "center",
    color: colors.muted,
    fontSize: 6.5,
    width: 320,
  });
  drawText(commands, `Page ${pageNumber} of ${totalPages}`, 700, 14, {
    align: "right",
    color: colors.muted,
    fontSize: 6.5,
    width: 114,
  });
}

function formatOwnerStatementMoney(value: number, showCurrencyCode = false) {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  const dollars = Math.trunc(absolute / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${showCurrencyCode ? "USD " : "$"}${dollars}.${(absolute % 100).toString().padStart(2, "0")}`;
}

function ownerStatementPeriod(monthStart: string) {
  const [year, month] = monthStart.split("-").map(Number);
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return `${formatCalendarDate(monthStart)} - ${formatCalendarDate(end)}`;
}

function fitImage(image: { height: number; width: number }, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  return { height: image.height * scale, width: image.width * scale };
}

function chunk<T>(items: T[], size: number) {
  if (items.length === 0) return [[]] as T[][];
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function buildTrustedReportSourceTraceRows(
  report: TrustedReport,
  columns = sourceTraceColumns,
) {
  let sourceIndex = 0;

  return report.rows.flatMap((row, rowIndex) =>
    row.sourceLinks.map((source) =>
      buildPdfRow(
        [
          `${rowIndex + 1}. ${row.title}`,
          `${source.recordType}:${source.label}`,
          source.id,
          source.href ?? "No source link",
        ],
        sourceIndex++,
        columns,
        {
          fontSize: 7.2,
          lineHeight: 8.4,
          minHeight: 22,
          verticalPadding: 8,
        },
      ),
    ),
  );
}

function renderTrustedReportSourceTracePage({
  organizationName,
  page,
  pageIndex,
  report,
  totalPages,
}: {
  organizationName: string;
  page: PdfPage;
  pageIndex: number;
  report: TrustedReport;
  totalPages: number;
}) {
  const commands: string[] = [];

  drawTrustedReportHeader(commands, organizationName, report);
  drawText(commands, "SOURCE TRACE", marginX, 363, {
    bold: true,
    color: colors.muted,
    fontSize: 7,
    width: tableWidth,
  });
  drawTableHeader(commands, trustedTableTopY, sourceTraceColumns);

  let y = trustedTableTopY - headerRowHeight;
  for (const row of page.rows) {
    y -= row.height;
    drawTableRow(commands, row, y, sourceTraceColumns);
  }

  drawFooter(commands, pageIndex + 1, totalPages);
  return commands.join("\n");
}

export function buildOccupancyReportPdf({
  organizationName,
  report,
  scopeLabel,
}: {
  organizationName: string;
  report?: OccupancyReport;
  scopeLabel: string;
}) {
  const rows = buildPdfRows(report?.rows ?? []);
  const pages = paginateRows(rows);
  const pageCommands = pages.map((page, pageIndex) =>
    renderPage({
      organizationName,
      page,
      pageIndex,
      report,
      scopeLabel,
      totalPages: pages.length,
    }),
  );

  return createPdfDocument(pageCommands);
}

function buildPdfRows(rows: OccupancyReportRow[]) {
  if (rows.length === 0) {
    return [
      buildPdfRow(
        [
          "",
          "No units match this report.",
          "",
          "",
          "",
          "",
          "",
          "",
        ],
        0,
        columns,
      ),
    ];
  }

  return rows.map((row, index) =>
    buildPdfRow(
      [
        String(index + 1),
        row.propertyName,
        getUnitFloorLabel(row),
        row.typeLabel,
        row.inclusionLabel,
        row.rentLabel,
        row.propertyCode,
        row.remark,
      ],
      index,
      columns,
    ),
  );
}

function buildPdfRow(
  cells: string[],
  index: number,
  pdfColumns: PdfColumn[],
  options: BuildPdfRowOptions = {},
): PdfTableRow {
  const fontSize = options.fontSize ?? rowFontSize;
  const lineHeight = options.lineHeight ?? rowLineHeight;
  const lines = cells.map((cell, cellIndex) =>
    wrapText(
      cell,
      pdfColumns[cellIndex].width - cellPaddingX * 2,
      fontSize,
      pdfColumns[cellIndex].maxLines ?? 2,
    ),
  );
  const lineCount = Math.max(...lines.map((cellLines) => cellLines.length), 1);

  return {
    cells,
    fill: options.fill,
    fontSize,
    height: Math.max(
      options.minHeight ?? 22,
      lineCount * lineHeight + (options.verticalPadding ?? 9),
    ),
    index,
    isBold: options.isBold,
    lineHeight,
    lines,
    textColor: options.textColor,
  };
}

function paginateRows(rows: PdfTableRow[], yTop = tableTopY) {
  const pages: PdfPage[] = [];
  let currentRows: PdfTableRow[] = [];
  let remainingHeight = yTop - headerRowHeight - tableBottomY;

  for (const row of rows) {
    if (currentRows.length > 0 && row.height > remainingHeight) {
      pages.push({ rows: currentRows });
      currentRows = [];
      remainingHeight = yTop - headerRowHeight - tableBottomY;
    }

    currentRows.push(row);
    remainingHeight -= row.height;
  }

  pages.push({ rows: currentRows });

  return pages;
}

function renderPage({
  organizationName,
  page,
  pageIndex,
  report,
  scopeLabel,
  totalPages,
}: {
  organizationName: string;
  page: PdfPage;
  pageIndex: number;
  report?: OccupancyReport;
  scopeLabel: string;
  totalPages: number;
}) {
  const commands: string[] = [];
  const pageNumber = pageIndex + 1;

  drawHeader(commands, organizationName, report, scopeLabel);
  drawTableHeader(commands, tableTopY, columns);

  let y = tableTopY - headerRowHeight;

  for (const row of page.rows) {
    y -= row.height;
    drawTableRow(commands, row, y, columns);
  }

  drawFooter(commands, pageNumber, totalPages);

  return commands.join("\n");
}

function buildTrustedReportPdfColumns(report: TrustedReport): PdfColumn[] {
  const sourceWidth = 74;
  const recordWidth = 164;
  const dataWidth = Math.floor(
    (tableWidth - sourceWidth - recordWidth) / Math.max(1, report.columns.length),
  );

  return [
    { label: "Record", maxLines: 3, width: recordWidth },
    ...report.columns.map((column) => ({
      align: column.align,
      label: column.label,
      maxLines: column.align === "right" ? 1 : 2,
      width: dataWidth,
    })),
    { align: "right", label: "Sources", maxLines: 1, width: sourceWidth },
  ];
}

function buildTrustedReportPdfRows(
  report: TrustedReport,
  reportColumns: PdfColumn[],
) {
  if (report.rows.length === 0) {
    return [
      buildPdfRow(
        [
          report.emptyTitle,
          ...report.columns.map((_, index) =>
            index === 0 ? report.emptyDescription : "",
          ),
          "",
        ],
        0,
        reportColumns,
      ),
    ];
  }

  if (report.preserveRowDetails) {
    // Keep source identities and coverage warnings complete. Split long rows
    // into bounded continuation rows so pagination cannot clip a tall cell.
    return report.rows.flatMap((row, index) => {
      const full = buildPdfRow([row.title, ...report.columns.map(column => row.cells[column.key] ?? "-"), String(row.sourceCount)],
        index, reportColumns.map(column => ({ ...column, maxLines: Number.MAX_SAFE_INTEGER })));
      const count = Math.max(...full.lines.map(lines => lines.length));
      return Array.from({ length: Math.ceil(count / 16) }, (_, part) => {
        const lines = full.lines.map((cell, column) => {
          if (column === 0) return wrapText(`${row.title}${part ? " (continued)" : ""}`, reportColumns[0].width - cellPaddingX * 2, rowFontSize, Number.MAX_SAFE_INTEGER);
          const key = report.columns[column - 1]?.key;
          if (key === "source" || key === "date" || key === "type") return cell;
          // Numeric values appear once; a continuation must not resemble a new entry.
          if (key === "amount" || column === full.lines.length - 1) return part ? [] : cell;
          return cell.slice(part * 16, (part + 1) * 16);
        });
        return { ...full, lines, height: Math.max(22, Math.max(...lines.map(cell => cell.length)) * (full.lineHeight ?? rowLineHeight) + 9) };
      });
    });
  }
  return report.rows.map((row, index) =>
    buildPdfRow(
      [
        row.title,
        ...report.columns.map((column) => row.cells[column.key] ?? "-"),
        String(row.sourceCount),
      ],
      index,
      reportColumns,
      report.kind === "monthly-owner-activity" ? {
        fontSize: Math.min(rowFontSize, ...report.columns.map((column, columnIndex) =>
          column.align === "right"
            ? fitTextFontSize(row.cells[column.key] ?? "-", reportColumns[columnIndex + 1].width - cellPaddingX * 2, rowFontSize)
            : rowFontSize,
        )),
      } : {},
    ),
  );
}

function renderTrustedReportPage({
  organizationName,
  page,
  pageIndex,
  report,
  reportColumns,
  totalPages,
}: {
  organizationName: string;
  page: PdfPage;
  pageIndex: number;
  report: TrustedReport;
  reportColumns: PdfColumn[];
  totalPages: number;
}) {
  const commands: string[] = [];
  const pageNumber = pageIndex + 1;

  drawTrustedReportHeader(commands, organizationName, report);
  drawTableHeader(commands, trustedTableTopY, reportColumns);

  let y = trustedTableTopY - headerRowHeight;

  for (const row of page.rows) {
    y -= row.height;
    drawTableRow(commands, row, y, reportColumns);
  }

  drawFooter(commands, pageNumber, totalPages);

  return commands.join("\n");
}

function buildUnitProfitLossStatementPdf({
  organizationName,
  report,
  ownerReportLogo,
}: {
  organizationName: string;
  report: TrustedReport;
  ownerReportLogo?: ReportLogo;
}) {
  const sourceLines = report.unitProfitLossLines ?? [];
  const lines = ownerReportLogo ? sourceLines.map(ownerFacingProfitLossLine) : sourceLines;
  const incomeLines = lines.filter(({ direction }) => direction === "income");
  const expenseLines = lines.filter(({ direction }) => direction === "expense");
  const incomeTotal =
    report.summary.find(({ label }) => label === "Income")?.value ?? "USD 0.00";
  const expenseTotal =
    report.summary.find(({ label }) => label === "Expenses")?.value ??
    "USD 0.00";
  const netIncome =
    report.summary.find(({ label }) => label === "Net income")?.value ??
    "USD 0.00";
  const rows = buildUnitStatementFlowRows({
    expenseLines,
    incomeTotal,
    expenseTotal,
    incomeLines,
    netIncome,
    funding: report.unitProfitLossFunding,
    unitScope: report.unitProfitLossDetailScope === "single-unit",
  });
  const pages = paginateUnitStatementRows(rows);
  const totalPages = pages.length;
  const renderedSections = new Set<"EXPENSES" | "INCOME">();
  const pageCommands = pages.map((page, pageIndex) =>
    renderUnitProfitLossPage({
      organizationName,
      ownerReportLogo,
      page,
      pageIndex,
      renderedSections,
      report,
      totalPages,
    }),
  );

  return createPdfDocument(pageCommands, landscapePageSize, ownerReportLogo ? [{ ...ownerReportLogo, name: "Logo" }] : []);
}

function buildUnitStatementFlowRows({
  expenseLines,
  expenseTotal,
  incomeLines,
  incomeTotal,
  netIncome,
  funding,
  unitScope,
}: {
  expenseLines: UnitProfitLossLine[];
  expenseTotal: string;
  incomeLines: UnitProfitLossLine[];
  incomeTotal: string;
  netIncome: string;
  funding?: ProfitLossFunding;
  unitScope?: boolean;
}): UnitStatementFlowRow[] {
  const buildEntries = (lines: UnitProfitLossLine[]) =>
    lines.flatMap((line): UnitStatementFlowRow[] => {
      const values = [line.category, formatCalendarDate(line.date), line.type ?? (line.direction === "income" ? "Invoice" : "Expense"), line.name ?? "", unitScope || line.property === line.unit ? line.unit : `${line.property} / ${line.unit}`, line.description, formatExactMoneyCents(line.amountCents, line.currency)];
      const cells = values.map((value, index) => wrapText(value, unitStatementColumns[index].width - cellPaddingX * 2, 8.2, Number.MAX_SAFE_INTEGER));
      const count = Math.max(...cells.map(cell => cell.length));
      return Array.from({ length: Math.ceil(count / 22) }, (_, index) => ({
        height: Math.max(22, Math.min(22, count - index * 22) * 11 + 10), kind: "entry" as const, line,
        cells: cells.map((cell, column) => column === 6 && index > 0 ? [] : cell.slice(index * 22, (index + 1) * 22)), continued: index > 0,
      }));
    });
  const buildCategoryRows = buildEntries;
  const summaryRows = profitLossSummaryRows([...incomeLines, ...expenseLines], funding);

  return [
    {
      height: unitStatementSectionHeight,
      kind: "section",
      label: "INCOME",
    },
    ...(incomeLines.length > 0
      ? buildCategoryRows(incomeLines)
      : [
          {
            height: unitStatementEmptyHeight,
            kind: "empty" as const,
            label: "No income recorded",
          },
        ]),
    {
      height: unitStatementSubtotalHeight,
      kind: "subtotal",
      label: "Income subtotal",
      value: incomeTotal,
    },
    {
      height: unitStatementSectionHeight,
      kind: "section",
      label: "EXPENSES",
    },
    ...(expenseLines.length > 0
      ? buildCategoryRows(expenseLines)
      : [
          {
            height: unitStatementEmptyHeight,
            kind: "empty" as const,
            label: "No expenses recorded",
          },
        ]),
    {
      height: unitStatementSubtotalHeight,
      kind: "subtotal",
      label: "Expenses subtotal",
      value: expenseTotal,
    },
    {
      expenseTotal,
      height: funding ? summaryRows.length * 18 + 18 : unitStatementTotalsHeight,
      incomeTotal,
      kind: "totals",
      netIncome,
      funding,
      summaryRows,
    },
  ];
}

function paginateUnitStatementRows(
  rows: UnitStatementFlowRow[],
): UnitStatementPage[] {
  const pages: UnitStatementPage[] = [{ firstPage: true, rows: [] }];
  let page = pages[0];
  let remainingHeight =
    unitStatementFirstContentTop - unitStatementContentBottom;
  let activeSection: "EXPENSES" | "INCOME" | undefined;
  let activeCategory:
    | Extract<UnitStatementFlowRow, { kind: "category" }>
    | undefined;

  const startPage = (
    continuedSection?: "EXPENSES" | "INCOME",
    continuedCategory?: Extract<UnitStatementFlowRow, { kind: "category" }>,
  ) => {
    page = { firstPage: false, rows: [] };
    pages.push(page);
    remainingHeight =
      unitStatementContinuationContentTop - unitStatementContentBottom;

    if (continuedSection) {
      page.rows.push({
        height: unitStatementSectionHeight,
        kind: "section",
        label: continuedSection,
      });
      remainingHeight -= unitStatementSectionHeight;
    }

    if (continuedCategory) {
      page.rows.push({ ...continuedCategory, continued: true });
      remainingHeight -= continuedCategory.height;
    }
  };

  for (const [index, row] of rows.entries()) {
    if (row.kind === "section") {
      const firstSectionRow = rows[index + 1];
      const firstCategoryEntry = rows[index + 2];
      const firstSectionRowHeight =
        firstSectionRow?.kind === "category"
          ? firstSectionRow.height +
            (firstCategoryEntry?.kind === "entry"
              ? firstCategoryEntry.height
              : 0)
          : firstSectionRow?.kind === "entry" ||
              firstSectionRow?.kind === "empty"
            ? firstSectionRow.height
            : 0;

      if (
        remainingHeight < row.height + firstSectionRowHeight &&
        page.rows.length > 0
      ) {
        startPage();
      }

      page.rows.push(row);
      remainingHeight -= row.height;
      activeSection = row.label;
      activeCategory = undefined;
      continue;
    }

    if (row.kind === "category") {
      const firstCategoryRow = rows[index + 1];
      const firstCategoryRowHeight =
        firstCategoryRow?.kind === "entry" ? firstCategoryRow.height : 0;

      if (
        remainingHeight < row.height + firstCategoryRowHeight &&
        page.rows.length > 0
      ) {
        startPage(activeSection);
      }

      page.rows.push(row);
      remainingHeight -= row.height;
      activeCategory = row;
      continue;
    }

    if (row.height > remainingHeight) {
      startPage(activeSection, row.kind === "entry" ? activeCategory : undefined);
    }

    page.rows.push(row);
    remainingHeight -= row.height;

    if (row.kind === "subtotal") {
      activeSection = undefined;
      activeCategory = undefined;
    }
  }

  return pages;
}

function renderUnitProfitLossPage({
  organizationName,
  ownerReportLogo,
  page,
  pageIndex,
  renderedSections,
  report,
  totalPages,
}: {
  organizationName: string;
  ownerReportLogo?: ReportLogo;
  page: UnitStatementPage;
  pageIndex: number;
  renderedSections: Set<"EXPENSES" | "INCOME">;
  report: TrustedReport;
  totalPages: number;
}) {
  const commands: string[] = [];
  const contentTop = page.firstPage
    ? unitStatementFirstContentTop
    : unitStatementContinuationContentTop;

  drawUnitProfitLossHeader(
    commands,
    organizationName,
    report,
    page.firstPage,
    ownerReportLogo,
  );
  drawUnitProfitLossTableHeader(commands, contentTop + headerRowHeight, report.unitProfitLossDetailScope === "single-unit");

  let y = contentTop;
  let entryIndex = 0;

  for (const row of page.rows) {
    y -= row.height;

    if (row.kind === "section") {
      const continued = renderedSections.has(row.label);
      drawUnitProfitLossSectionRow(commands, row, y, continued);
      renderedSections.add(row.label);
    } else if (row.kind === "category") {
      drawUnitProfitLossCategoryRow(commands, row, y);
    } else if (row.kind === "entry") {
      drawUnitProfitLossEntryRow(commands, row, y, entryIndex);
      entryIndex += 1;
    } else if (row.kind === "empty") {
      drawUnitProfitLossEmptyRow(commands, row, y);
    } else if (row.kind === "subtotal") {
      drawUnitProfitLossSubtotalRow(commands, row, y);
    } else {
      drawUnitProfitLossTotals(
        commands,
        row,
        y + row.height - 16,
      );
    }
  }

  drawUnitProfitLossFooter(commands, pageIndex + 1, totalPages, Boolean(ownerReportLogo));
  return commands.join("\n");
}

function drawUnitProfitLossHeader(commands: string[], organizationName: string, report: TrustedReport, firstPage: boolean, logo?: ReportLogo) {
  if (logo) {
    const fitted = fitImage(logo, 100, 49);
    drawImage(commands, "Logo", marginX, 536, fitted.width, fitted.height);
    drawText(commands, "PROFIT & LOSS", marginX, 551, { bold: true, fontSize: 19, align: "right", width: unitStatementContentWidth });
    drawLine(commands, marginX, 529, marginX + unitStatementContentWidth, 529, ipsRuleColor, 0.7);
    const scope = wrapText(report.scopeLabel, unitStatementContentWidth, 10, 3);
    scope.forEach((line, index) => drawText(commands, line, marginX, 514 - index * 12, { bold: true, fontSize: 10, width: unitStatementContentWidth }));
    drawText(commands, report.periodLabel, marginX, 475, { fontSize: 9, color: colors.muted, width: 500 });
    drawText(commands, "Amounts in USD", marginX + 620, 475, { fontSize: 9, align: "right", width: 150 });
    return;
  }
  drawText(commands, organizationName, marginX, 563, { bold: true, fontSize: 11, width: 450 });
  drawText(commands, firstPage ? "PROFIT & LOSS" : "PROFIT & LOSS (continued)", marginX + 470, 560, { bold: true, fontSize: 17, align: "right", width: 300 });
  drawLine(commands, marginX, 546, marginX + unitStatementContentWidth, 546, colors.accent, 1);
  const scopeLines = wrapText(report.scopeLabel, unitStatementContentWidth, 10, 3);
  scopeLines.forEach((line, index) => drawText(commands, line, marginX, 530 - index * 12, { bold: true, fontSize: 10, width: unitStatementContentWidth }));
  drawText(commands, report.periodLabel, marginX, 489, { fontSize: 9, color: colors.muted, width: 500 });
  drawText(commands, "Amounts in USD", marginX + 620, 489, { fontSize: 9, align: "right", width: 150 });
  drawText(commands, report.unitProfitLossBasisNote ?? profitLossBasisNote, marginX, 473, { fontSize: 8, color: colors.muted, width: unitStatementContentWidth });
}

function drawUnitProfitLossSectionRow(
  commands: string[],
  row: Extract<UnitStatementFlowRow, { kind: "section" }>,
  y: number,
  continued: boolean,
) {
  const label = continued
    ? `${row.label[0]}${row.label.slice(1).toLowerCase()} (continued)`
    : row.label;

  drawText(commands, label, marginX, y + 9, {
    bold: true,
    color: colors.ink,
    fontSize: 9,
    width: unitStatementContentWidth,
  });
}

function drawUnitProfitLossEntryRow(commands: string[], row: Extract<UnitStatementFlowRow, { kind: "entry" }>, y: number, index: number) {
  drawRect(commands, marginX, y, unitStatementContentWidth, row.height, { fill: index % 2 === 0 ? colors.rowFill : colors.rowAlt });
  drawLine(commands, marginX, y, marginX + unitStatementContentWidth, y, colors.border, 0.35);
  let x = marginX;
  for (const [columnIndex, column] of unitStatementColumns.entries()) {
    for (const [lineIndex, line] of (row.cells?.[columnIndex] ?? []).entries()) {
      drawText(commands, line, x + cellPaddingX, y + row.height - 14 - lineIndex * 11, {
        align: column.align, color: colors.ink, fontSize: 8.2, width: column.width - cellPaddingX * 2,
      });
    }
    x += column.width;
  }
}

function formatExactMoneyCents(cents: bigint, currency: string) {
  const sign = cents < BigInt(0) ? "-" : "";
  const magnitude = cents < BigInt(0) ? -cents : cents;
  const dollars = magnitude / BigInt(100);
  const fraction = (magnitude % BigInt(100)).toString().padStart(2, "0");
  const groupedDollars = dollars
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return `${sign}${currency} ${groupedDollars}.${fraction}`;
}

function drawUnitProfitLossCategoryRow(
  commands: string[],
  row: Extract<UnitStatementFlowRow, { kind: "category" }>,
  y: number,
) {
  const [dateColumn, detailColumn] = unitStatementColumns;
  const detailX = marginX + dateColumn.width;
  const lines = wrapText(
    row.continued ? `${row.label} (continued)` : row.label,
    unitStatementCategoryTextWidth,
    8.4,
    1,
  );
  let textY = y + row.height - 5 - 8.4;

  drawRect(commands, marginX, y, unitStatementContentWidth, row.height, {
    fill: colors.soft,
  });
  drawLine(
    commands,
    marginX,
    y,
    marginX + unitStatementContentWidth,
    y,
    colors.border,
    0.35,
  );

  for (const line of lines) {
    drawText(commands, line, detailX + cellPaddingX, textY, {
      bold: true,
      color: colors.accent,
      fontSize: 8.4,
      width: detailColumn.width - cellPaddingX * 2,
    });
    textY -= 10;
  }
}

function drawUnitProfitLossEmptyRow(
  commands: string[],
  row: Extract<UnitStatementFlowRow, { kind: "empty" }>,
  y: number,
) {
  drawRect(commands, marginX, y, unitStatementContentWidth, row.height, {
    fill: colors.rowFill,
  });
  drawLine(
    commands,
    marginX,
    y,
    marginX + unitStatementContentWidth,
    y,
    colors.border,
    0.35,
  );
  drawText(commands, row.label, marginX + cellPaddingX, y + 11, {
    color: colors.muted,
    fontSize: 8.5,
    width: unitStatementContentWidth - cellPaddingX * 2,
  });
}

function drawUnitProfitLossSubtotalRow(
  commands: string[],
  row: Extract<UnitStatementFlowRow, { kind: "subtotal" }>,
  y: number,
) {
  drawLine(
    commands,
    marginX,
    y + row.height,
    marginX + unitStatementContentWidth,
    y + row.height,
    colors.border,
    0.7,
  );
  drawText(commands, row.label, marginX + 470, y + 10, {
    align: "right",
    bold: true,
    color: colors.ink,
    fontSize: 8.5,
    width: 205,
  });
  drawText(commands, row.value, marginX + 685, y + 10, {
    align: "right",
    bold: true,
    color: colors.ink,
    fontSize: 8.5,
    width: 85,
  });
}

function drawUnitProfitLossTableHeader(commands: string[], yTop: number, unitScope = false) {
  drawRect(
    commands,
    marginX,
    yTop - headerRowHeight,
    unitStatementContentWidth,
    headerRowHeight,
    {
      fill: colors.headerFill,
      stroke: colors.border,
    },
  );

  let x = marginX;
  for (const column of unitStatementColumns) {
    drawText(commands, unitScope && column.label === "Property / unit" ? "Unit" : column.label, x + cellPaddingX, yTop - 15, {
      align: column.align,
      bold: true,
      color: colors.ink,
      fontSize: 7.6,
      width: column.width - cellPaddingX * 2,
    });
    x += column.width;
  }
}

function drawUnitProfitLossTotals(
  commands: string[],
  row: Extract<UnitStatementFlowRow, { kind: "totals" }>,
  yTop: number,
) {
  const labelX = marginX + 470;
  const labelWidth = 205;
  const amountX = marginX + 685;
  const amountWidth = 85;

  row.summaryRows.forEach(({ label, amountCents, isClosingBalance }, index) => {
    const value = formatProfitLossAmount(amountCents);
    const y = yTop - index * (row.funding ? 18 : 22);
    const emphasize = index === 2 || isClosingBalance === true;
    drawText(commands, label, labelX, y, {
      align: "right",
      bold: emphasize,
      color: colors.ink,
      fontSize: emphasize ? 10 : 8.5,
      width: labelWidth,
    });
    drawText(commands, value, amountX, y, {
      align: "right",
      bold: emphasize,
      color: colors.ink,
      fontSize: emphasize ? 10 : 8.5,
      width: amountWidth,
    });
  });
}

function drawUnitProfitLossFooter(
  commands: string[],
  pageNumber: number,
  totalPages: number,
  ipsBranded = false,
) {
  drawLine(
    commands,
    marginX,
    30,
    marginX + unitStatementContentWidth,
    30,
    colors.border,
    0.6,
  );
  if (!ipsBranded) drawText(commands, "Nestory profit and loss report", marginX, 18, {
    color: colors.muted,
    fontSize: 8,
  });
  drawText(commands, `Page ${pageNumber} of ${totalPages}`, marginX, 18, {
    align: "right",
    color: colors.muted,
    fontSize: 8,
    width: unitStatementContentWidth,
  });
}

function buildIncomeExpenseStatementPdf({
  organizationName,
  report,
}: {
  organizationName: string;
  report: TrustedReport;
}) {
  const rows = buildIncomeExpenseStatementRows(report);
  const pages = paginateRows(rows, statementTableTopY);
  const pageCommands = pages.map((page, pageIndex) =>
    renderIncomeExpenseStatementPage({
      organizationName,
      page,
      pageIndex,
      report,
      totalPages: pages.length,
    }),
  );

  return createPdfDocument(pageCommands);
}

function buildIncomeExpenseStatementRows(report: TrustedReport) {
  const entries = report.rows
    .map(toIncomeExpenseStatementEntry)
    .filter((entry): entry is IncomeExpenseStatementEntry => Boolean(entry));
  const currency = entries[0]?.currency ?? "USD";
  const rows: PdfTableRow[] = [];

  if (entries.length === 0) {
    return [
      buildPdfRow(
        [report.emptyTitle, "", "", "", "", report.emptyDescription],
        0,
        statementColumns,
      ),
    ];
  }

  let rowIndex = 0;
  const incomeEntries = entries.filter((entry) => entry.direction === "Income");
  const expenseEntries = entries.filter((entry) => entry.direction === "Expense");
  const incomeTotal = sumStatementEntries(incomeEntries);
  const expenseTotal = sumStatementEntries(expenseEntries);

  rowIndex = appendStatementSectionRows(rows, rowIndex, {
    entries: incomeEntries,
    sectionLabel: "Income",
    totalLabel: "Total Income",
  });
  rowIndex = appendStatementSectionRows(rows, rowIndex, {
    entries: expenseEntries,
    sectionLabel: "Expenses",
    totalLabel: "Total Expenses",
  });

  rows.push(
    buildStatementTotalRow(
      "Net operating income",
      formatStatementMoney(incomeTotal - expenseTotal, currency),
      rowIndex++,
    ),
    buildStatementTotalRow("Other income", formatStatementMoney(0, currency), rowIndex++),
    buildStatementTotalRow("Other expenses", formatStatementMoney(0, currency), rowIndex++),
    buildStatementTotalRow("Net other income", formatStatementMoney(0, currency), rowIndex++),
    buildStatementTotalRow(
      "Net income",
      formatStatementMoney(incomeTotal - expenseTotal, currency),
      rowIndex++,
    ),
  );

  return rows;
}

function appendStatementSectionRows(
  rows: PdfTableRow[],
  startIndex: number,
  {
    entries,
    sectionLabel,
    totalLabel,
  }: {
    entries: IncomeExpenseStatementEntry[];
    sectionLabel: string;
    totalLabel: string;
  },
) {
  let rowIndex = startIndex;
  const compactRow = {
    fontSize: 7.8,
    lineHeight: 8.6,
    minHeight: 16,
    verticalPadding: 6,
  } satisfies BuildPdfRowOptions;

  rows.push(
    buildPdfRow(
      [sectionLabel, "", "", "", "", ""],
      rowIndex++,
      statementColumns,
      {
        fill: "#e9eef6",
        fontSize: 8.6,
        isBold: true,
        lineHeight: 8.8,
        minHeight: 16,
        verticalPadding: 6,
      },
    ),
  );

  for (const [categoryKey, categoryEntries] of groupStatementEntries(entries)) {
    const category = categoryKey.split("::")[0] ?? "Uncategorized";
    rows.push(
      buildPdfRow(
        ["", "", category, "", "", ""],
        rowIndex++,
        statementColumns,
        {
          ...compactRow,
          fontSize: 8.1,
          isBold: true,
        },
      ),
    );

    for (const entry of categoryEntries) {
      rows.push(
        buildPdfRow(
          [
            entry.date,
            entry.direction,
            entry.name,
            entry.property,
            formatStatementMoney(entry.amount, entry.currency),
            entry.description,
          ],
          rowIndex++,
          statementColumns,
          compactRow,
        ),
      );
    }

    rows.push(
      buildPdfRow(
        [
          "",
          "",
          `Total ${category}`,
          "",
          formatStatementMoney(
            sumStatementEntries(categoryEntries),
            categoryEntries[0]?.currency ?? "USD",
          ),
          "",
        ],
        rowIndex++,
        statementColumns,
        { ...compactRow, fill: "#f5f7fa", isBold: true },
      ),
    );
  }

  rows.push(
    buildStatementTotalRow(
      totalLabel,
      formatStatementMoney(sumStatementEntries(entries), entries[0]?.currency ?? "USD"),
      rowIndex++,
    ),
  );

  return rowIndex;
}

function buildStatementTotalRow(label: string, amount: string, index: number) {
  return buildPdfRow(
    ["", "", label, "", amount, ""],
    index,
    statementColumns,
    {
      fill: "#e9eef6",
      fontSize: 8.6,
      isBold: true,
      lineHeight: 8.8,
      minHeight: 16,
      verticalPadding: 6,
    },
  );
}

function groupStatementEntries(entries: IncomeExpenseStatementEntry[]) {
  const groups = new Map<string, IncomeExpenseStatementEntry[]>();

  for (const entry of entries) {
    const key = `${entry.category}::${entry.currency}`;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }

  return groups;
}

function sumStatementEntries(entries: IncomeExpenseStatementEntry[]) {
  return entries.reduce((total, entry) => total + entry.amount, 0);
}

function toIncomeExpenseStatementEntry(
  row: TrustedReport["rows"][number],
): IncomeExpenseStatementEntry | null {
  const amount = parseReportMoney(row.cells.amount ?? "");

  if (!amount) {
    return null;
  }

  const direction = row.cells.direction === "Expense" ? "Expense" : "Income";
  const unit = row.cells.unit ?? "";

  return {
    amount: amount.value,
    category: row.cells.category ?? "Uncategorized",
    currency: amount.currency,
    date: row.cells.date ?? "-",
    description: row.cells.description ?? "-",
    direction,
    name: unit && unit !== "Property-level" ? unit : "Property-level",
    property: row.cells.property ?? "-",
  };
}

function parseReportMoney(value: string) {
  const match = value.match(/^([A-Z]{3})\s+([\d,]+(?:\.\d+)?)$/);

  if (!match) {
    return null;
  }

  return {
    currency: match[1],
    value: Number.parseFloat(match[2].replaceAll(",", "")),
  };
}

function formatStatementMoney(amount: number, currency: string) {
  return `${currency} ${amount.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })}`;
}

function renderIncomeExpenseStatementPage({
  organizationName,
  page,
  pageIndex,
  report,
  totalPages,
}: {
  organizationName: string;
  page: PdfPage;
  pageIndex: number;
  report: TrustedReport;
  totalPages: number;
}) {
  const commands: string[] = [];
  const pageNumber = pageIndex + 1;

  drawIncomeExpenseHeader(commands, organizationName, report);
  drawStatementTableHeader(commands, statementTableTopY);

  let y = statementTableTopY - headerRowHeight;

  for (const row of page.rows) {
    y -= row.height;
    drawStatementTableRow(commands, row, y);
  }

  drawFooter(commands, pageNumber, totalPages);

  return commands.join("\n");
}

function drawStatementTableHeader(commands: string[], yTop: number) {
  drawRect(commands, marginX, yTop - headerRowHeight, tableWidth, headerRowHeight, {
    fill: "#f4f7fa",
  });
  drawLine(commands, marginX, yTop, marginX + tableWidth, yTop, colors.border, 0.6);
  drawLine(
    commands,
    marginX,
    yTop - headerRowHeight,
    marginX + tableWidth,
    yTop - headerRowHeight,
    colors.border,
    0.7,
  );

  let x = marginX;

  for (const column of statementColumns) {
    drawText(commands, column.label, x + cellPaddingX, yTop - 15, {
      align: column.align,
      bold: true,
      color: colors.ink,
      fontSize: 7.8,
      width: column.width - cellPaddingX * 2,
    });
    x += column.width;
  }
}

function drawStatementTableRow(commands: string[], row: PdfTableRow, y: number) {
  if (row.fill) {
    drawRect(commands, marginX, y, tableWidth, row.height, { fill: row.fill });
  }

  const isSummaryRow = Boolean(row.fill);
  const lineColor = isSummaryRow ? colors.border : "#e4eaf0";
  const lineWidth = isSummaryRow ? 0.65 : 0.35;

  drawLine(commands, marginX, y, marginX + tableWidth, y, lineColor, lineWidth);

  let x = marginX;

  for (const [cellIndex, column] of statementColumns.entries()) {
    drawCellText(commands, row.lines[cellIndex], x, y, column, row);
    x += column.width;
  }
}

function drawIncomeExpenseHeader(
  commands: string[],
  organizationName: string,
  report: TrustedReport,
) {
  drawText(commands, "Profit and loss details", marginX, 548, {
    color: colors.ink,
    fontSize: 18,
  });
  drawText(commands, report.periodLabel, marginX, 527, {
    color: colors.muted,
    fontSize: 11,
  });
  drawText(
    commands,
    `Cash basis ${formatLongReportDate(report.generatedAt)}`,
    marginX,
    507,
    {
      color: colors.ink,
      fontSize: 10.5,
    },
  );

  drawBrandPlaceholder(commands, organizationName);

  drawRect(commands, marginX, 473, 118, 24, {
    fill: "#ffffff",
    stroke: colors.accent,
  });
  drawText(commands, "Scope:", marginX + 6, 481, {
    bold: true,
    color: colors.ink,
    fontSize: 8.5,
  });
  drawText(commands, report.scopeLabel, marginX + 46, 481, {
    color: colors.ink,
    fontSize: 8.5,
    width: 66,
  });

  drawRect(commands, marginX + 126, 473, 148, 24, {
    fill: "#ffffff",
    stroke: colors.accent,
  });
  drawText(commands, "Beginning balance:", marginX + 132, 481, {
    bold: true,
    color: colors.ink,
    fontSize: 8.5,
  });
  drawText(commands, "No", marginX + 232, 481, {
    color: colors.ink,
    fontSize: 8.5,
  });

  drawLine(commands, marginX, 456, marginX + tableWidth, 456, colors.border, 0.6);
}

function drawBrandPlaceholder(commands: string[], organizationName: string) {
  const x = pageWidth - marginX - 150;
  const y = 522;

  drawRect(commands, x, y, 150, 48, {
    fill: "#ffffff",
    stroke: colors.border,
  });
  drawText(commands, "Company logo", x, y + 28, {
    align: "center",
    bold: true,
    color: colors.ink,
    fontSize: 12,
    width: 150,
  });
  drawText(commands, organizationName, x, y + 14, {
    align: "center",
    color: colors.muted,
    fontSize: 8,
    width: 150,
  });
  drawText(commands, "Branding settings", x, y + 4, {
    align: "center",
    color: colors.muted,
    fontSize: 7,
    width: 150,
  });
}

function drawTrustedReportHeader(
  commands: string[],
  organizationName: string,
  report: TrustedReport,
) {
  const rowCount = report.totalRowCount ?? report.rows.length;
  const sourceCount = report.rows.reduce((total, row) => total + row.sourceCount, 0);

  drawRect(commands, marginX, 542, 28, 28, {
    fill: colors.ink,
    stroke: colors.ink,
  });
  drawText(commands, "N", marginX, 551, {
    align: "center",
    bold: true,
    color: "#ffffff",
    fontSize: 13,
    width: 28,
  });
  drawText(commands, "Nestory", marginX + 38, 557, {
    bold: true,
    color: colors.ink,
    fontSize: 11,
  });
  drawText(commands, "Property report", marginX + 38, 544, {
    color: colors.muted,
    fontSize: 8.5,
  });

  drawText(commands, `${report.title} - ${organizationName}`, 0, 550, {
    align: "center",
    bold: true,
    color: colors.ink,
    fontSize: 15,
    width: pageWidth,
  });
  drawText(
    commands,
    `Generated ${formatLongReportDate(report.generatedAt)}`,
    0,
    532,
    {
      align: "center",
      color: colors.muted,
      fontSize: 9.5,
      width: pageWidth,
    },
  );

  drawText(commands, "TRACEABLE OPERATING REPORT", pageWidth - marginX - 170, 557, {
    align: "right",
    bold: true,
    color: colors.warning,
    fontSize: 8,
    width: 170,
  });
  drawText(
    commands,
    `Prepared ${formatLongReportDate(new Date().toISOString())}`,
    pageWidth - marginX - 190,
    544,
    {
      align: "right",
      color: colors.muted,
      fontSize: 8,
      width: 190,
    },
  );

  drawRect(commands, marginX, 484, tableWidth, 40, {
    fill: colors.soft,
    stroke: colors.border,
  });
  drawRect(commands, marginX, 484, 4, 40, { fill: colors.accent });
  const metadata = [
    { label: "Scope", value: report.scopeLabel, offset: 16, width: 230 },
    { label: "Period", value: report.periodLabel, offset: 270, width: 270 },
    { label: "Rows", value: String(rowCount), offset: 566, width: 65 },
    { label: "Source rows", value: String(sourceCount), offset: 652, width: 100 },
  ];
  for (const field of metadata) {
    drawText(commands, field.label.toUpperCase(), marginX + field.offset, 513, {
      bold: true, color: colors.muted, fontSize: 6.8, width: field.width,
    });
    wrapText(field.value, field.width - 12, 8.5, 2).forEach((line, index) => {
      drawText(commands, line, marginX + field.offset, 501 - index * 10, {
        color: colors.ink, fontSize: 8.5, width: field.width,
      });
    });
  }

  drawReportDescription(commands, report.description, 461);
  drawSummaryCards(commands, report);
  wrapText(`Trace: ${report.totalsTraceLabel}`, tableWidth, 8, 2).forEach((line, index) => {
    drawText(commands, line, marginX, 381 - index * 10, {
      color: colors.muted, fontSize: 8, width: tableWidth,
    });
  });
}
function drawReportDescription(
  commands: string[],
  description: string,
  y: number,
) {
  drawText(commands, "REPORT PURPOSE", marginX, y + 11, {
    bold: true,
    color: colors.muted,
    fontSize: 7,
    width: 120,
  });

  const lines = wrapText(description, tableWidth, 8.6, 2);

  lines.forEach((line, index) => {
    drawText(commands, line, marginX, y - index * 11, {
      color: colors.ink,
      fontSize: 8.6,
      width: tableWidth,
    });
  });
}

function drawSummaryCards(commands: string[], report: TrustedReport) {
  const isOwnerActivity = report.kind === "monthly-owner-activity";
  const metrics = isOwnerActivity ? report.summary : report.summary.slice(0, 4);
  const cardCount = isOwnerActivity ? Math.max(metrics.length, 1) : 4;
  const cardGap = 8;
  const cardWidth = (tableWidth - cardGap * (cardCount - 1)) / cardCount;
  const cardHeight = 42;
  const y = 396;

  metrics.forEach((metric, index) => {
    const x = marginX + index * (cardWidth + cardGap);

    drawRect(commands, x, y, cardWidth, cardHeight, {
      fill: "#ffffff",
      stroke: colors.border,
    });
    drawText(commands, metric.label.toUpperCase(), x + 8, y + 27, {
      bold: true,
      color: colors.muted,
      fontSize: isOwnerActivity ? fitTextFontSize(metric.label.toUpperCase(), cardWidth - 16, 6.8, true) : 6.8,
      width: cardWidth - 16,
    });
    drawText(commands, metric.value, x + 8, y + 14, {
      bold: true,
      color: colors.ink,
      fontSize: isOwnerActivity ? fitTextFontSize(metric.value, cardWidth - 16, 10, true) : 10,
      width: cardWidth - 16,
    });
    drawText(commands, `${metric.sourceCount} source rows`, x + 8, y + 4, {
      color: colors.muted,
      fontSize: 7,
      width: cardWidth - 16,
    });
  });
}

function fitTextFontSize(value: string, width: number, preferredSize: number, bold = false) {
  const fittedSize = (width - 1) / Math.max(estimateTextWidth(sanitizeText(value), 1, bold), 1);
  return Math.min(preferredSize, Math.floor(fittedSize * 100) / 100);
}

function drawHeader(
  commands: string[],
  organizationName: string,
  report: OccupancyReport | undefined,
  scopeLabel: string,
) {
  drawRect(commands, marginX, 542, 28, 28, {
    fill: colors.ink,
    stroke: colors.ink,
  });
  drawText(commands, "N", marginX, 551, {
    align: "center",
    bold: true,
    color: "#ffffff",
    fontSize: 13,
    width: 28,
  });
  drawText(commands, "Nestory", marginX + 38, 557, {
    bold: true,
    color: colors.ink,
    fontSize: 11,
  });
  drawText(commands, "Available unit report", marginX + 38, 544, {
    color: colors.muted,
    fontSize: 8.5,
  });

  drawText(commands, `Available Units - ${organizationName}`, 0, 550, {
    align: "center",
    bold: true,
    color: colors.ink,
    fontSize: 16,
    width: pageWidth,
  });
  drawText(
    commands,
    report ? `(Last Update: ${formatLongReportDate(report.generatedAt)})` : "",
    0,
    532,
    {
      align: "center",
      color: colors.muted,
      fontSize: 9.5,
      width: pageWidth,
    },
  );

  drawText(commands, "STRICTLY FOR LEASING REVIEW", pageWidth - marginX - 160, 557, {
    align: "right",
    bold: true,
    color: colors.warning,
    fontSize: 8,
    width: 160,
  });
  drawText(commands, `Page prepared ${formatLongReportDate(new Date().toISOString())}`, pageWidth - marginX - 190, 544, {
    align: "right",
    color: colors.muted,
    fontSize: 8,
    width: 190,
  });

  drawRect(commands, marginX, 492, tableWidth, 30, {
    fill: colors.soft,
    stroke: colors.border,
  });
  drawRect(commands, marginX, 492, 4, 30, { fill: colors.accent });
  drawMeta(commands, "Scope", scopeLabel, marginX + 16, 501, 250);
  drawMeta(
    commands,
    "Report rows",
    String(report?.totals.visible ?? 0),
    marginX + 300,
    501,
    115,
  );
  drawMeta(
    commands,
    "Vacant units",
    String(report?.totals.vacant ?? 0),
    marginX + 448,
    501,
    115,
  );
  drawMeta(
    commands,
    "Template",
    "Available units",
    marginX + 594,
    501,
    150,
  );
}

function drawMeta(
  commands: string[],
  label: string,
  value: string,
  x: number,
  y: number,
  width: number,
) {
  drawText(commands, label.toUpperCase(), x, y + 10, {
    bold: true,
    color: colors.muted,
    fontSize: 6.8,
    width,
  });
  drawText(commands, value, x, y - 1, {
    bold: true,
    color: colors.ink,
    fontSize: 9,
    width,
  });
}

function drawTableHeader(
  commands: string[],
  yTop: number,
  pdfColumns: PdfColumn[],
) {
  drawRect(commands, marginX, yTop - headerRowHeight, tableWidth, headerRowHeight, {
    fill: colors.headerFill,
    stroke: colors.border,
  });

  let x = marginX;

  for (const column of pdfColumns) {
    drawLine(commands, x, yTop - headerRowHeight, x, yTop, colors.border, 0.6);
    drawText(commands, column.label, x + cellPaddingX, yTop - 15, {
      align: column.align,
      bold: true,
      color: colors.ink,
      fontSize: 7.6,
      width: column.width - cellPaddingX * 2,
    });
    x += column.width;
  }

  drawLine(commands, marginX + tableWidth, yTop - headerRowHeight, marginX + tableWidth, yTop, colors.border, 0.6);
}

function drawTableRow(
  commands: string[],
  row: PdfTableRow,
  y: number,
  pdfColumns: PdfColumn[],
) {
  const fill = row.fill ?? (row.index % 2 === 0 ? colors.rowFill : colors.rowAlt);
  drawRect(commands, marginX, y, tableWidth, row.height, {
    fill,
    stroke: colors.border,
  });

  let x = marginX;

  for (const [cellIndex, column] of pdfColumns.entries()) {
    drawLine(commands, x, y, x, y + row.height, colors.border, 0.4);
    drawCellText(commands, row.lines[cellIndex], x, y, column, row);
    x += column.width;
  }

  drawLine(commands, marginX + tableWidth, y, marginX + tableWidth, y + row.height, colors.border, 0.4);
}

function drawCellText(
  commands: string[],
  lines: string[],
  x: number,
  y: number,
  column: PdfColumn,
  row: PdfTableRow,
) {
  const fontSize = row.fontSize ?? rowFontSize;
  const lineHeight = row.lineHeight ?? rowLineHeight;
  let textY = y + row.height - 5 - fontSize;
  const textWidthLimit = column.width - cellPaddingX * 2;

  for (const line of lines) {
    if (line === "") {
      textY -= lineHeight;
      continue;
    }

    drawText(commands, line, x + cellPaddingX, textY, {
      align: column.align,
      bold: row.isBold,
      color: row.textColor ?? colors.ink,
      fontSize,
      width: textWidthLimit,
    });
    textY -= lineHeight;
  }
}

function drawFooter(commands: string[], pageNumber: number, totalPages: number) {
  drawLine(commands, marginX, 30, marginX + tableWidth, 30, colors.border, 0.6);
  drawText(commands, "Nestory property report", marginX, 18, {
    color: colors.muted,
    fontSize: 8,
  });
  drawText(commands, `Page ${pageNumber} of ${totalPages}`, marginX, 18, {
    align: "right",
    color: colors.muted,
    fontSize: 8,
    width: tableWidth,
  });
}

function drawRect(
  commands: string[],
  x: number,
  y: number,
  width: number,
  height: number,
  options: { fill?: string; lineWidth?: number; stroke?: string },
) {
  commands.push(`${options.lineWidth ?? 0.5} w`);

  if (options.fill) {
    commands.push(`${toRgb(options.fill)} rg`);
  }

  if (options.stroke) {
    commands.push(`${toRgb(options.stroke)} RG`);
  }

  commands.push(`${round(x)} ${round(y)} ${round(width)} ${round(height)} re`);

  if (options.fill && options.stroke) {
    commands.push("B");
  } else if (options.fill) {
    commands.push("f");
  } else {
    commands.push("S");
  }
}

function drawLine(
  commands: string[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 0.5,
) {
  commands.push(`${width} w`);
  commands.push(`${toRgb(color)} RG`);
  commands.push(`${round(x1)} ${round(y1)} m ${round(x2)} ${round(y2)} l S`);
}

function drawImage(
  commands: string[],
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  commands.push(
    `q ${round(width)} 0 0 ${round(height)} ${round(x)} ${round(y)} cm /${name} Do Q`,
  );
}

function drawText(
  commands: string[],
  value: string,
  x: number,
  y: number,
  options: DrawTextOptions = {},
) {
  const fontSize = options.fontSize ?? 9;
  const font = options.bold ? "F2" : "F1";
  const width = options.width ?? 0;
  const text = sanitizeText(value);
  const offset =
    options.align === "right"
      ? Math.max(0, width - estimateTextWidth(text, fontSize, options.bold))
      : options.align === "center"
        ? Math.max(0, (width - estimateTextWidth(text, fontSize, options.bold)) / 2)
        : 0;

  commands.push(`${toRgb(options.color ?? colors.ink)} rg`);
  if (needsUnicodeFont(text)) {
    commands.push(...unicodeTextCommands(text, x + offset, y, fontSize));
    return;
  }
  commands.push(
    `BT /${font} ${fontSize} Tf 1 0 0 1 ${round(x + offset)} ${round(y)} Tm (${escapePdfString(
      text,
    )}) Tj ET`,
  );
}

function wrapText(
  value: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number,
) {
  if (value.trim() === "") {
    return [""];
  }

  const text = sanitizeText(value);

  if (maxLines <= 1) {
    return [truncateSingleLineToWidth(text, maxWidth, fontSize)];
  }

  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words.length > 0 ? words : ["-"]) {
    const candidate = current ? `${current} ${word}` : word;

    if (estimateTextWidth(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = "";
    }

    if (estimateTextWidth(word, fontSize) <= maxWidth) {
      current = word;
      continue;
    }

    if (needsUnicodeFont(word)) {
      for (const character of graphemes(word)) {
        if (current && estimateTextWidth(current + character, fontSize) > maxWidth) {
          lines.push(current);
          current = "";
        }
        current += character;
      }
    } else {
      const chunkSize = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)));
      for (let index = 0; index < word.length; index += chunkSize) {
        lines.push(word.slice(index, index + chunkSize));
      }
    }
  }

  if (current) {
    lines.push(current);
  }

  if (lines.length <= maxLines) {
    return lines;
  }

  const trimmed = lines.slice(0, maxLines);
  trimmed[trimmed.length - 1] =
    `${trimmed[trimmed.length - 1].replace(/\.*$/, "")}...`;

  return trimmed;
}

function truncateSingleLineToWidth(
  value: string,
  maxWidth: number,
  fontSize: number,
) {
  if (estimateTextWidth(value, fontSize) <= maxWidth) {
    return value;
  }

  return ellipsizeTextToWidth(value, maxWidth, fontSize);
}

function ellipsizeTextToWidth(
  value: string,
  maxWidth: number,
  fontSize: number,
) {
  const ellipsis = "...";
  const text = value.replace(/\.*$/, "");

  if (estimateTextWidth(ellipsis, fontSize) > maxWidth) {
    return "";
  }

  let truncated = "";

  for (const char of graphemes(text)) {
    const candidate = `${truncated}${char}`;

    if (estimateTextWidth(`${candidate}${ellipsis}`, fontSize) > maxWidth) {
      break;
    }

    truncated = candidate;
  }

  return `${truncated}${ellipsis}`;
}

function estimateTextWidth(value: string, fontSize: number, bold = false) {
  if (needsUnicodeFont(value)) return unicodeTextWidth(value, fontSize);
  let units = 0;

  for (const char of value) {
    if (char === " ") {
      units += 0.32;
    } else if (/[il.,'|]/.test(char)) {
      units += 0.28;
    } else if (/[mwMW@#%]/.test(char)) {
      units += 0.82;
    } else if (/[A-Z0-9]/.test(char)) {
      units += 0.58;
    } else {
      units += 0.5;
    }
  }

  return units * fontSize * (bold ? 1.04 : 1);
}

function createPdfDocument(
  pageContents: string[],
  pageSize: PdfPageSize = landscapePageSize,
  imageAssets: PdfImageAsset[] = [],
) {
  const firstImageObjectId = 5 + pageContents.length * 2;
  const firstFontObjectId = firstImageObjectId + imageAssets.length;
  const fontObjects = pageContents.some(content => /^BT \/F3 /m.test(content))
    ? unicodeFontObjects(firstFontObjectId) : [];
  const fontResource = fontObjects.length ? ` /F3 ${firstFontObjectId} 0 R` : "";
  const maxObjectId = firstFontObjectId + fontObjects.length - 1;
  const objects: Array<Buffer | string> = new Array(maxObjectId + 1);
  const pageRefs = pageContents
    .map((_, index) => `${5 + index * 2} 0 R`)
    .join(" ");
  const imageResources = imageAssets.length > 0
    ? ` /XObject << ${imageAssets.map((asset, index) =>
        `/${asset.name} ${firstImageObjectId + index} 0 R`).join(" ")} >>`
    : "";

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageRefs}] /Count ${pageContents.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";

  pageContents.forEach((content, index) => {
    const pageObjectId = 5 + index * 2;
    const contentObjectId = pageObjectId + 1;
    const contentLength = Buffer.byteLength(content, "latin1");

    objects[pageObjectId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageSize.width} ${pageSize.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R${fontResource} >>${imageResources} >> /Contents ${contentObjectId} 0 R >>`;
    objects[contentObjectId] =
      `<< /Length ${contentLength} >>\nstream\n${content}\nendstream`;
  });

  imageAssets.forEach((asset, index) => {
    const header = Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${asset.width} /Height ${asset.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${asset.bytes.byteLength} >>\nstream\n`,
      "latin1",
    );
    objects[firstImageObjectId + index] = Buffer.concat([
      header,
      Buffer.from(asset.bytes),
      Buffer.from("\nendstream", "latin1"),
    ]);
  });

  fontObjects.forEach((object, index) => { objects[firstFontObjectId + index] = object; });

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  let byteLength = parts[0].byteLength;
  const offsets = [0];

  for (let objectId = 1; objectId <= maxObjectId; objectId += 1) {
    offsets[objectId] = byteLength;
    const source = objects[objectId];
    if (!source) throw new Error(`PDF object ${objectId} is missing.`);
    const body = typeof source === "string"
      ? Buffer.from(source, "latin1")
      : source;
    const object = Buffer.concat([
      Buffer.from(`${objectId} 0 obj\n`, "latin1"),
      body,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    parts.push(object);
    byteLength += object.byteLength;
  }

  const xrefOffset = byteLength;
  let trailer = `xref\n0 ${maxObjectId + 1}\n`;
  trailer += "0000000000 65535 f \n";

  for (let objectId = 1; objectId <= maxObjectId; objectId += 1) {
    trailer += `${String(offsets[objectId]).padStart(10, "0")} 00000 n \n`;
  }

  trailer += `trailer\n<< /Size ${maxObjectId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(trailer, "latin1"));

  return new Uint8Array(Buffer.concat(parts));
}

function getUnitFloorLabel(row: OccupancyReportRow) {
  return row.floorLabel === "-" ? row.unitNumber : `${row.unitNumber} / ${row.floorLabel}`;
}

function sanitizeText(value: string) {
  const punctuation = value
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"');
  const sanitized = legacyOwnerStatementText.getStore()
    ? punctuation.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").trim()
    : punctuation
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return sanitized || "-";
}

const graphemeSegmenter = new Intl.Segmenter("km", { granularity: "grapheme" });
function graphemes(text: string) {
  return Array.from(graphemeSegmenter.segment(text), part => part.segment);
}

function escapePdfString(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function toRgb(hex: string) {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16) / 255;
  const green = Number.parseInt(value.slice(2, 4), 16) / 255;
  const blue = Number.parseInt(value.slice(4, 6), 16) / 255;

  return `${round(red)} ${round(green)} ${round(blue)}`;
}

function round(value: number) {
  return Number(value.toFixed(3));
}
