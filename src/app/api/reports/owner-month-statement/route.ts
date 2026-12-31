import { buildOwnerMonthStatement } from "@/features/owner-statements/export";
import { getCurrentUser, getOwnerStatementMembershipForUser } from "@/lib/auth/context";
import { withFinancialDownloadContext } from "@/lib/finance/financial-write-context.server";
import { captureUnexpectedServerError } from "@/lib/observability/capture-unexpected-server-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const problem = (text: string, status: number) => new Response(text, { headers: privateHeaders, status });

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return problem("Unauthorized", 401);
  const membership = await getOwnerStatementMembershipForUser(user.id);
  if (!membership) return problem("Forbidden", 403);
  const query = new URL(request.url).searchParams;
  const month = query.get("month") ?? "";
  const ownerPersonId = query.get("ownerPersonId") ?? "";
  const propertyId = query.get("propertyId") ?? "";
  const format = query.get("format");
  if (!uuid.test(ownerPersonId) || !uuid.test(propertyId) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || (format !== "pdf" && format !== "xlsx")) {
    return problem("Choose a statement to download.", 400);
  }
  try {
    const statement = await withFinancialDownloadContext(membership.organizationId, request, () => buildOwnerMonthStatement(
      { id: membership.organizationId, name: membership.organizationName }, { month, ownerPersonId, propertyId }, format,
    ), `${month}-01`);
    if (!statement) return problem("This statement is not available. Refresh the page and try again.", 404);
    const name = statement.label.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80);
    return new Response(new Uint8Array(statement.bytes).buffer, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": `attachment; filename="owner-statement-${month}-${name}.${format}"`,
        "Content-Length": String(statement.bytes.byteLength),
        "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  } catch (error) {
    captureUnexpectedServerError(error, "owner_month_statement_download");
    return problem("Refresh the page and try the download again.", 409);
  }
}
