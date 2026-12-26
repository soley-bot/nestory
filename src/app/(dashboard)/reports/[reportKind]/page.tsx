import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProfitLossWaitingCosts } from "@/features/reports/components/profit-loss-waiting-costs";
import { ReportBuilderScreen } from "@/features/reports/components/reports-screen";
import {
  getReportsScreenData,
  prepareTrustedReportForScreen,
} from "@/features/reports/data/reports";
import { getReportDateRange, parseReportSearchParams } from "@/features/reports/reports.filters";
import { getReportCatalogItem, isReportKind } from "@/features/reports/report-catalog";
import { requireFinanceReportContext } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

type ReportBuilderPageProps = {
  params: Promise<{ reportKind: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ReportBuilderPage({
  params,
  searchParams,
}: ReportBuilderPageProps) {
  const { reportKind } = await params;

  if (!isReportKind(reportKind)) {
    notFound();
  }

  const context = await requireFinanceReportContext();
  const viewQuery = parseReportSearchParams({
    ...(await searchParams),
    report: reportKind,
  }, context.operationalTimezone);
  const data = await getReportsScreenData(context.organizationId, viewQuery);
  if (!context.isSuperAdmin) {
    data.trustedReport = prepareTrustedReportForScreen(data.trustedReport, {
      financeSafeRecords: true,
    });
  }

  const showWaitingCosts = context.organizationId === PILOT_ORGANIZATION_ID && reportKind === "unit-profit-loss"
    && viewQuery.unitId !== "all" && !data.trustedReport.scopeValidation && !data.trustedReport.exportValidation;
  const range = showWaitingCosts ? getReportDateRange(viewQuery) : null;

  return (
    <ReportBuilderScreen
      {...data}
      waitingCosts={range ? (
        <Suspense fallback={null}>
          <ProfitLossWaitingCosts
            canPrepareDraft={context.capabilities.canOperateFinance && context.capabilities.canCloseOwnerMonth}
            from={range.start}
            organizationId={context.organizationId}
            propertyId={viewQuery.propertyId === "all" ? undefined : viewQuery.propertyId}
            to={range.end}
            unitId={viewQuery.unitId}
          />
        </Suspense>
      ) : undefined}
      organizationName={context.organizationName}
      viewStorageKey={`${context.organizationId}:${context.userId}`}
    />
  );
}

export async function generateMetadata({ params }: ReportBuilderPageProps): Promise<Metadata> {
  const { reportKind } = await params;
  return { title: isReportKind(reportKind) ? getReportCatalogItem(reportKind).title : "Report unavailable" };
}
