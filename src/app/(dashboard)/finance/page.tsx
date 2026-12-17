import type { Metadata } from "next";
import { FinanceOperationsScreen } from "@/features/finance-operations/components/finance-operations-screen";
import { getFinanceOperationsData } from "@/features/finance-operations/data/finance-operations";
import { getNotClearEntries } from "@/features/finance-operations/data/not-clear-entries";
import { requireFinanceContext } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

export default async function FinancePage(_props: {
  searchParams?: Promise<{ view?: string }>;
}) {
  void _props;
  const context = await requireFinanceContext();
  const [data, notClearEntries] = await Promise.all([
    getFinanceOperationsData(context.organizationId, undefined, {
      listView: "work",
    }),
    getNotClearEntries(context.organizationId),
  ]);

  return (
    <FinanceOperationsScreen
      isSuperAdmin={context.isSuperAdmin}
      currentUserId={context.userId}
      canApproveOwnExpense={context.capabilities.canReverseExpense}
      canPostExpense={context.capabilities.canPostExpense}
      canPostTenantExpense={context.capabilities.canPostTenantExpense}
      canCorrectExpense={context.capabilities.canCorrectExpense}
      {...data}
      notClearEntries={notClearEntries}
      canCorrectMoveOut={context.capabilities.canOperateFinance && context.permissionKeys.has("leases.close")
        && context.permissionKeys.has("leases.change_terms") && context.permissionKeys.has("finance.correct_records")}
      canConfigureRent={context.permissionKeys.has("leases.change_terms")}
      canManageFinanceCategories={context.isSuperAdmin}
      canCorrectFinance={context.capabilities.canCorrectFinance}
      canChangeRentReceiptDate={context.organizationId === PILOT_ORGANIZATION_ID}
      canRecordOwnerCash={context.capabilities.canOperateFinance}
      canRecordPayments={context.capabilities.canOperateFinance}
      canReadFinanceReports={context.capabilities.canReadFinanceReports}
      canRecoverRent={context.capabilities.canRecoverHistoricalRent}
      canReviewExpense={context.capabilities.canReviewExpense}
      canReverseExpense={context.capabilities.canReverseExpense}
      canRetryCurrentRent={context.capabilities.canRetryCurrentRent}
      canSubmitExpense={context.capabilities.canSubmitExpense}
      canViewLeases={context.permissionKeys.has("leases.view")}
      canViewPropertyRecords={context.permissionKeys.has("properties.view")}
      organizationName={context.organizationName}
      view="work"
    />
  );
}

export const metadata: Metadata = { title: "Portfolio review" };
