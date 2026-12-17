import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { financeReturnHref } from "@/features/finance-operations/finance-tab-route";
import {
  FinanceOperationsScreen,
  type FinanceOperationsView,
} from "@/features/finance-operations/components/finance-operations-screen";
import {
  getFinanceOperationsData,
  scopeFinanceOperationsData,
} from "@/features/finance-operations/data/finance-operations";
import { getUnitDetail } from "@/features/units/data/units";
import { requireFinanceContext } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { parseRentInvoiceQuery, type RentInvoiceSearchParams } from "@/features/finance-operations/rent-invoice-query";

export default async function UnitFinancePage({
  params,
  searchParams = Promise.resolve({}),
}: {
  params: Promise<{ unitId: string }>;
  searchParams?: Promise<RentInvoiceSearchParams & { view?: string; expenseMonth?: string | string[]; returnTo?: string | string[] }>;
}) {
  const [{ unitId }, query, context] = await Promise.all([
    params,
    searchParams,
    requireFinanceContext(),
  ]);
  if (!context.permissionKeys.has("properties.view")) {
    const returnHref = financeReturnHref(query.returnTo);
    return <section className="workspace-gutter-x space-y-3 py-6">
      <h1 className="text-xl font-semibold">Unit finance</h1>
      <p role="alert">Your current access does not include property records required for this view. You can view authorized records in Finance.</p>
      {returnHref ? <Link className="block text-sm underline" href={returnHref}>Back to previous page</Link> : null}
      <Link className="block text-sm underline" href={query.view === "rent" ? "/rent-income" : query.view === "expenses" ? "/bills-expenses" : "/finance"}>Open Finance</Link>
    </section>;
  }
  const unit = await getUnitDetail(context.organizationId, unitId, { operationalTimezone: context.operationalTimezone });
  if (!unit) notFound();
  const expenseMonth = typeof query.expenseMonth === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(query.expenseMonth) ? query.expenseMonth : "";
  const view = unitFinanceView(query.view);
  const allData = await getFinanceOperationsData(
    context.organizationId,
    unit.propertyId,
    {
      expenseMonth,
      listView: view === "expenses" ? "expenses" : undefined,
      includeExpenses: view !== "rent",
      completeTransactionHistory: view === "transactions",
      includeAccountSources: view === "transactions",
      ...(view === "rent" ? { rentInvoiceQuery: { ...parseRentInvoiceQuery({ ...query, property: unit.propertyId }), unitId } } : {}),
    },
  );
  const data = scopeFinanceOperationsData(allData, {
    propertyId: unit.propertyId,
    unitId,
  });

  return (
    <FinanceOperationsScreen
      isSuperAdmin={context.isSuperAdmin}
      currentUserId={context.userId}
      canApproveOwnExpense={context.capabilities.canReverseExpense}
      canPostExpense={context.capabilities.canPostExpense}
      canPostTenantExpense={context.capabilities.canPostTenantExpense}
      canCorrectExpense={context.capabilities.canCorrectExpense}
      {...data}
      canConfigureRent={context.permissionKeys.has("leases.change_terms")}
      canCorrectFinance={context.capabilities.canCorrectFinance}
      canRecordOwnerCash={context.capabilities.canOperateFinance}
      canRecordPayments={context.capabilities.canOperateFinance}
      canReadFinanceReports={context.capabilities.canReadFinanceReports}
      canRecoverRent={context.capabilities.canRecoverHistoricalRent}
      canGeneratePastRent={context.organizationId === PILOT_ORGANIZATION_ID && context.isSuperAdmin && context.capabilities.canRecoverHistoricalRent}
      canChangeRentReceiptDate={context.organizationId === PILOT_ORGANIZATION_ID}
      canReviewExpense={context.capabilities.canReviewExpense}
      canReverseExpense={context.capabilities.canReverseExpense}
      canRetryCurrentRent={context.capabilities.canRetryCurrentRent}
      canSubmitExpense={context.capabilities.canSubmitExpense}
      canViewLeases={context.permissionKeys.has("leases.view")}
      canViewPropertyRecords={context.permissionKeys.has("properties.view")}
      expenseMonth={expenseMonth}
      organizationName={context.organizationName}
      scope={{
        id: unitId,
        kind: "unit",
        label: unit.unitNumber,
        propertyId: unit.propertyId,
        propertyLabel: unit.propertyName,
      }}
      selectedPropertyId={unit.propertyId}
      view={view}
    />
  );
}

function unitFinanceView(view?: string): FinanceOperationsView {
  return view === "expenses" ? "expenses" : view === "rent" ? "rent" : "transactions";
}

export const metadata: Metadata = { title: "Unit finances" };
