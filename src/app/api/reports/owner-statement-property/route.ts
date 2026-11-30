import { exportStatementView } from "@/features/owner-balances/data/export-statement-view";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request) {
  return exportStatementView(request, "property");
}
