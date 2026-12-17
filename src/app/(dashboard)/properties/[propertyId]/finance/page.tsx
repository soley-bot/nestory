import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  FinanceOperationsScreen,
  type FinanceOperationsView,
} from "@/features/finance-operations/components/finance-operations-screen";
import {
  getFinanceOperationsData,
  scopeFinanceOperationsData,
} from "@/features/finance-operations/data/finance-operations";
import { requireFinanceContext } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { parseRentInvoiceQuery, type RentInvoiceSearchParams } from "@/features/finance-operations/rent-invoice-query";

export default async function PropertyFinancePage({
  params,
  searchParams = Promise.resolve({}),
}: {
  params: Promise<{ propertyId: string }>;
  searchParams?: Promise<RentInvoiceSearchParams & { view?: string; expenseMonth?: string | string[] }>;
}) {
  const [{ propertyId }, query, context] = await Promise.all([
    params,
    searchParams,
    requireFinanceContext(),
  ]);
  const expenseMonth = typeof query.expenseMonth === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(query.expenseMonth) ? query.expenseMonth : "";
  const view = propertyFinanceView(query.view);
  const allData = await getFinanceOperationsData(context.organizationId, propertyId, {
    expenseMonth,
    listView: view === "expenses" ? "expenses" : undefined,
    includeExpenses: view !== "rent",
    accountActivityOnly: view === "account",
    completeTransactionHistory: view === "transactions",
    includeAccountSources: view === "transactions" || view === "account",
    ...(view === "rent" ? { rentInvoiceQuery: parseRentInvoiceQuery({ ...query, property: propertyId }) } : {}),
  });
  const property = allData.propertyOptions.find((option) => option.id === propertyId);
  if (!property) notFound();
  const data = scopeFinanceOperationsData(allData, { propertyId });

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
        id: propertyId,
        kind: "property",
        label: property.label,
        propertyId,
        propertyLabel: property.label,
      }}
      selectedPropertyId={propertyId}
      view={view}
    />
  );
}

function propertyFinanceView(view?: string): FinanceOperationsView {
  if (view === "expenses") return "expenses";
  if (view === "owner") return "account";
  return view === "rent" ? "rent" : "transactions";
}

export const metadata: Metadata = { title: "Property finances" };
