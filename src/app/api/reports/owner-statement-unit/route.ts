import { getCurrentUser, getOwnerStatementMembershipForUser } from "@/lib/auth/context";
import { withFinancialDownloadContext } from "@/lib/finance/financial-write-context.server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { readStatementReport } from "@/features/owner-balances/statement-report-action";
import { buildOwnerCashStatementPdf } from "@/features/reports/data/pdf";
import { buildOwnerCashStatementXlsx } from "@/features/reports/data/excel";
import { loadPilotStatementLogo } from "@/features/reports/data/owner-statement-presentation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const problem = (text: string, status: number) => new Response(text, { status, headers: privateHeaders });

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return problem("Unauthorized", 401);
  const membership = await getOwnerStatementMembershipForUser(user.id);
  if (membership?.organizationId !== PILOT_ORGANIZATION_ID) return problem("Forbidden", 403);
  const query = new URL(request.url).searchParams;
  const month = query.get("month") ?? "";
  const propertyId = query.get("propertyId") ?? "";
  const ownerPersonId = query.get("ownerPersonId") ?? "";
  const unitId = query.get("unitId") ?? "";
  const format = query.get("format");
  if (![unitId, propertyId, ownerPersonId].every(id => uuid.test(id)) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
    || (format !== "pdf" && format !== "xlsx")) return problem("Choose a month, owner, property and unit to export.", 400);
  try {
    return await withFinancialDownloadContext(membership.organizationId, request, async () => {
      const generation = query.get("financialGeneration");
      const report = await readStatementReport({ month, ownerPersonId, propertyId, unitId,
        ...(generation === null ? {} : { expectedGeneration: Number(generation) }) });
      if (!report?.unit || report.unit.id !== unitId) return problem("The selected unit statement is unavailable.", 409);
      const { unit } = report;
      const period = { monthStart: month + "-01", currency: "USD" as const, generatedAt: new Date().toISOString() };
      const presentation = { ownerName: unit.ownerName, propertyLabel: unit.propertyLabel, unitLabel: unit.label,
        unitSourceLabel: report.statementNumber,
        organizationName: "IPS Cambodia", transactionDetails: unit.details, logo: await loadPilotStatementLogo() };
      const isPdf = format === "pdf";
      const bytes = isPdf ? buildOwnerCashStatementPdf(period, presentation, report.cash)
        : buildOwnerCashStatementXlsx(period, presentation, report.cash);
      const fileName = `owner-statement-${month}-${unit.label.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80) || unit.id}.${format}`;
      return new Response(new Uint8Array(bytes).buffer, { headers: { ...privateHeaders,
        "Content-Type": isPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`, "Content-Length": String(bytes.byteLength) } });
    }, month + "-01");
  } catch {
    return problem("Refresh the unit statement and try the export again.", 409);
  }
}
