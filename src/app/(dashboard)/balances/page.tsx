import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { startingBalancesApproved } from "@/features/owner-close/owner-close-preparation";
import { OwnerBalanceLedger, OwnerSourceResolution } from "@/features/owner-balances/components/owner-balance-ledger";
import { OwnerStatementsReport } from "@/features/owner-balances/components/owner-statements-report";
import { isStatementReportEnabled } from "@/features/owner-balances/statement-report-enabled";
import { OldOwnerPaymentsList } from "@/features/owner-balances/components/old-owner-payments-list";
import { getUnpaidOwnerMonths } from "@/features/owner-balances/data/unpaid-owner-months";
import { getOwnerBalanceData } from "@/features/owner-balances/data/owner-balances";
import { OpeningBalanceScreen } from "@/features/owner-balances/components/opening-balance-screen";
import { getOpeningBalanceAuthorityData } from "@/features/owner-balances/data/opening-balances";
import { OwnerCloseScreen } from "@/features/owner-close/components/owner-close-screen";
import { getOwnerCloseData } from "@/features/owner-close/data/owner-close";
import { getNotClearEntries } from "@/features/finance-operations/data/not-clear-entries";
import { requireFinanceContext } from "@/lib/auth/context";
import { getFinancialWriteContext } from "@/lib/finance/financial-write-context.server";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { getBusinessMonthValue } from "@/lib/dates/business-date";
import { parseOwnerAccountView } from "@/features/owner-balances/owner-account-view";
import { ReportReturnNavigation } from "@/features/reports/components/report-return-navigation";
import { reportReturnHref, withReportReturn } from "@/features/reports/report-return";

type BalancesPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BalancesPage({ searchParams }: BalancesPageProps) {
  const context = await requireFinanceContext();
  const query = (await searchParams) ?? {};
  const selectedMonth = validMonth(first(query.month)) ?? getBusinessMonthValue(new Date(), context.operationalTimezone);
  const requestedPropertyId = validUuid(first(query.propertyId));
  const requestedOwnerPersonId = validUuid(first(query.ownerPersonId));
  const selectedSourceLineId = validUuid(first(query.sourceLineId));
  const selectedView = parseOwnerAccountView(first(query.view));
  const originReportHref = reportReturnHref(first(query.returnTo));
  const showStatementUnits = context.organizationId === PILOT_ORGANIZATION_ID && !originReportHref
    && selectedView === "statements" && first(query.manage) !== "1";
  const includeStatementUnits = showStatementUnits || (context.organizationId === PILOT_ORGANIZATION_ID && selectedView === "statements");
  const requestedUnitId = showStatementUnits ? first(query.unitId) : undefined;
  const registerPage = positiveInteger(first(query.page)) ?? 1;
  const periodStart = `${selectedMonth}-01`;
  const requestedData = await getOwnerBalanceData({
    currency: "USD",
    ownerPersonId: requestedOwnerPersonId,
    periodEnd: periodStart,
    periodStart,
    propertyId: requestedPropertyId,
    registerPage,
    ...(includeStatementUnits ? { includeArchivedUnits: true } : {}),
  });
  const selectedUnit = requestedUnitId ? requestedData.unitOptions?.find(unit => unit.id === requestedUnitId
    && (!requestedPropertyId || unit.propertyId === requestedPropertyId)) : undefined;
  if (requestedUnitId && !selectedUnit) {
    const reset = new URLSearchParams({ view: "statements", month: selectedMonth });
    if (requestedPropertyId) reset.set("propertyId", requestedPropertyId);
    if (requestedOwnerPersonId) reset.set("ownerPersonId", requestedOwnerPersonId);
    return <section className="workspace-gutter-x py-6"><h1 className="font-semibold">Owner statement</h1>
      <p className="my-3 text-sm" role="status">This unit is unavailable for the selected property.</p>
      <Link className="text-sm underline" href={`/balances?${reset}`}>Choose another unit</Link></section>;
  }
  const selectedPropertyId =
    requestedPropertyId &&
    requestedData.propertyOptions.some((option) => option.id === requestedPropertyId)
      ? requestedPropertyId
      : selectedUnit?.propertyId;
  const selectedOwnerPersonId =
    requestedOwnerPersonId &&
    (!requestedPropertyId || Boolean(selectedPropertyId)) &&
    requestedData.ownerOptions.some(
      (option) =>
        option.id === requestedOwnerPersonId &&
        (!selectedPropertyId || option.propertyIds?.includes(selectedPropertyId)),
    )
      ? requestedOwnerPersonId
      : undefined;
  const scopeWasSanitized =
    selectedPropertyId !== requestedPropertyId ||
    selectedOwnerPersonId !== requestedOwnerPersonId;
  const data = scopeWasSanitized
    ? await getOwnerBalanceData({
        currency: "USD",
        ownerPersonId: selectedOwnerPersonId,
        periodEnd: periodStart,
        periodStart,
        propertyId: selectedPropertyId,
        registerPage,
        ...(includeStatementUnits ? { includeArchivedUnits: true } : {}),
      })
    : requestedData;
  const statementFilters = new URLSearchParams({ view: "statements", month: selectedMonth });
  if (selectedPropertyId) statementFilters.set("propertyId", selectedPropertyId);
  if (selectedOwnerPersonId) statementFilters.set("ownerPersonId", selectedOwnerPersonId);
  if (selectedUnit) statementFilters.set("unitId", selectedUnit.id);
  if (registerPage > 1) statementFilters.set("page", String(registerPage));
  if (first(query.reportType)) statementFilters.set("reportType", first(query.reportType)!);
  const statementReturnHref = `/balances?${statementFilters}`;
  const accountReturnHref = withReportReturn(`/balances?${new URLSearchParams({ month: selectedMonth, view: selectedView, ...(first(query.manage) === "1" ? { manage: "1" } : {}), ...(validUuid(first(query.unitId)) ? { unitId: first(query.unitId)! } : {}), propertyId: selectedPropertyId ?? "", ownerPersonId: selectedOwnerPersonId ?? "" })}`, originReportHref);
  const showReport = !originReportHref && isStatementReportEnabled(context) && selectedView === "statements" && first(query.manage) !== "1";
  const draftPreparation = context.organizationId === PILOT_ORGANIZATION_ID
    ? context.capabilities.canOperateFinance && context.capabilities.canCloseOwnerMonth : undefined;
  const renderReport = (workflow?: ReactNode) => (
    <OwnerStatementsReport returnHref={statementReturnHref} workflow={workflow} key={`${selectedMonth}:${selectedPropertyId}:${selectedOwnerPersonId}:${selectedUnit?.id}:${registerPage}:${first(query.reportType)}`}
      enableUnitFilter={showStatementUnits} selectedUnitId={selectedUnit?.id}
      canPrepareDraft={draftPreparation}
      data={data} month={selectedMonth} reportType={["summary", "detail"].includes(first(query.reportType) ?? "") ? first(query.reportType) : "all"}
      selectedOwnerPersonId={selectedOwnerPersonId} selectedPropertyId={selectedPropertyId} />
  );
  const onlyAccount = showReport && selectedPropertyId && data.accountTotal === 1 ? data.accounts[0] : undefined;
  const workflowOwner = selectedOwnerPersonId ?? onlyAccount?.ownerPersonId;
  if (showReport && (!selectedPropertyId || !workflowOwner)) return renderReport();
  const workflowData = onlyAccount && !selectedOwnerPersonId
    ? await getOwnerBalanceData({ currency: "USD", ownerPersonId: workflowOwner, propertyId: selectedPropertyId,
        periodStart, periodEnd: periodStart, includeArchivedUnits: true })
    : data;
  const workflowReturnHref = showReport ? statementReturnHref : accountReturnHref;
  const [openingData, closeData, notClearEntries] = await Promise.all([
    getOpeningBalanceAuthorityData({
      currency: "USD",
      effectiveDate: periodStart,
      ownerPersonId: workflowOwner,
      propertyId: selectedPropertyId,
    }),
    getOwnerCloseData({
      currency: "USD",
      monthStart: periodStart,
      ownerPersonId: workflowOwner,
      propertyId: selectedPropertyId,
    }),
    selectedPropertyId
      ? getNotClearEntries(context.organizationId, { monthStart: periodStart, propertyId: selectedPropertyId })
      : Promise.resolve([]),
  ]);
  const carryoverMonth = context.organizationId === PILOT_ORGANIZATION_ID && context.capabilities.canRequestOwnerOpeningBalanceCorrection &&
    workflowOwner && selectedPropertyId &&
    (await getFinancialWriteContext(context.organizationId)).financial_start_date === periodStart;
  const candidates = carryoverMonth ? workflowData.sources : [];
  const reversed = new Set(candidates.map(source => source.reversalOfAllocationSetId).filter(Boolean));
  const carryovers = candidates.filter(source => source.sourceType === "owner_contribution" &&
    source.eventDate === periodStart && source.unitId && !reversed.has(source.allocationSetId) &&
    source.grossSignedAmount === source.allocatedGrossSignedAmount && !source.grossSignedAmount.startsWith("-"))
    .map(source => ({ id: source.sourceLineId, label: source.unitLabel ?? "Unit", amount: source.grossSignedAmount, fingerprint: source.sourceFingerprint }));
  const openingAuthority = (
        <OpeningBalanceScreen
          organizationName={context.organizationName}
          key={`${selectedPropertyId}:${workflowOwner}:${selectedMonth}`}
          returnTo={workflowReturnHref}
          actorUserId={context.userId}
          canReview={context.capabilities.canReviewOwnerOpeningBalance}
          canSubmitCorrection={context.capabilities.canRequestOwnerOpeningBalanceCorrection}
          canSubmitInitial={context.capabilities.canSubmitOwnerOpeningBalance}
          carryovers={carryovers}
          data={openingData}
          isSuperAdmin={context.role === "super_admin"}
          ownerOptions={data.ownerOptions}
          propertyOptions={data.propertyOptions}
          selectedMonth={selectedMonth}
          selectedOwnerPersonId={workflowOwner}
          selectedPropertyId={selectedPropertyId}
        />
  );
  const hasPendingDeductions = workflowData.queue.some(row => row.sourceType === "owner_invoice_payment" && row.allocationState !== "allocated");
  const closingAuthority = (
    <OwnerCloseScreen
      unitOptions={workflowData.unitOptions} returnTo={workflowReturnHref}
      key={`${selectedPropertyId}:${workflowOwner}:${periodStart}`}
      canClose={context.capabilities.canCloseOwnerMonth}
      canApplyRetainedDeposit={context.capabilities.canOperateFinance && context.permissionKeys.has("leases.change_terms")}
      canCorrectMoveOut={context.capabilities.canOperateFinance && context.permissionKeys.has("leases.close")
        && context.permissionKeys.has("leases.change_terms") && context.permissionKeys.has("finance.correct_records")}
      canLockMonth={context.capabilities.canLockFinancialMonth}
      startingBalancesApproved={startingBalancesApproved(openingData.groups, periodStart, selectedPropertyId, workflowOwner)}
      openingAuthority={openingAuthority}
      sourceAuthority={<OwnerSourceResolution returnTo={workflowReturnHref} data={workflowData} canAllocate={context.capabilities.canOperateFinance} canResolveOwnership={context.permissionKeys.has("properties.view") && context.permissionKeys.has("properties.write")} />}
      canPublish={context.capabilities.canPublishOwnerStatement}
      canReopen={context.capabilities.canReopenOwnerMonth}
      organizationName={context.organizationName}
      periodIsStale={workflowData.periods.some(period => period.monthStart === periodStart && period.status === "stale")}
      draftPreparation={draftPreparation}
      hasPendingDeductions={!selectedUnit && hasPendingDeductions}
      data={closeData}
      notClearEntries={notClearEntries}
      monthStart={periodStart}
      ownerPersonId={workflowOwner}
      propertyId={selectedPropertyId}
      presentation={showReport ? "embedded" : selectedView === "statements" ? "statements" : "close"}
    />
  );
  if (showReport && selectedUnit && workflowOwner && draftPreparation && hasPendingDeductions) {
    const allUnits = new URLSearchParams(statementFilters);
    allUnits.delete("unitId");
    allUnits.set("ownerPersonId", workflowOwner);
    return renderReport(<>
      {closingAuthority}
      <Link className="text-sm font-medium underline underline-offset-4" href={`/balances?${allUnits}`}>Review payment timing for all units</Link>
    </>);
  }
  if (showReport) return renderReport(closingAuthority);
  // Only on the full list of owners: one owner's page asks inside its own payment form.
  const showOldPayments = selectedView === "summary" && !selectedOwnerPersonId && !originReportHref && context.capabilities.canOperateFinance;
  const oldPayments = showOldPayments ? await getUnpaidOwnerMonths(context.organizationId) : [];
  return (
    <>
    <ReportReturnNavigation returnTo={originReportHref} />
    <OwnerBalanceLedger
      openOpeningBalance={!scopeWasSanitized && Boolean(requestedPropertyId && requestedOwnerPersonId && validMonth(first(query.month))) && selectedView === "summary" && first(query.action) === "opening-balance"}
      originReportHref={originReportHref}
      canAllocate={context.capabilities.canOperateFinance}
      canGenerate={context.capabilities.canCloseOwnerMonth}
      canCorrect={context.capabilities.canCorrectFinance}
      canTransfer={context.role === "super_admin"}
      canResolveOwnership={
        context.permissionKeys.has("properties.view") &&
        context.permissionKeys.has("properties.write")
      }
      canViewPropertyRecords={context.permissionKeys.has("properties.view")}
      closingAuthority={closingAuthority}
      data={data}
      oldPaymentsCheck={showOldPayments ? <OldOwnerPaymentsList
        rows={oldPayments?.filter(row => !selectedPropertyId || row.propertyId === selectedPropertyId) ?? null} /> : undefined}
      openingAuthority={
        openingAuthority
      }
      organizationName={context.organizationName}
      selectedMonth={selectedMonth}
      selectedOwnerPersonId={selectedOwnerPersonId}
      selectedPropertyId={selectedPropertyId}
      selectedView={selectedView}
      selectedSourceLineId={selectedSourceLineId}
    />
    </>
  );
}

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function validMonth(value: string | undefined) {
  return value && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) ? value : undefined;
}

function validUuid(value: string | undefined) {
  return value && UUID_PATTERN.test(value) ? value : undefined;
}

function positiveInteger(value: string | undefined) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export const metadata: Metadata = { title: "Balances" };
