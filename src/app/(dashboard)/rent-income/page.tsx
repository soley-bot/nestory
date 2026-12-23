import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { financeReturnHref } from "@/features/finance-operations/finance-tab-route";
import { LeaseEndingReminder } from "@/features/leases/components/lease-ending-reminder";
import { ReportReturnNavigation } from "@/features/reports/components/report-return-navigation";
import { reportReturnHref } from "@/features/reports/report-return";
import { createSupabaseServerClient } from "@/lib/db/server";
import { FinanceOperationsScreen } from "@/features/finance-operations/components/finance-operations-screen";
import { getFinanceOperationsData } from "@/features/finance-operations/data/finance-operations";
import { parseRentInvoiceQuery, RentPropertyUnavailableError, type RentInvoiceSearchParams } from "@/features/finance-operations/rent-invoice-query";
import { requireFinanceContext } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

export default async function RentIncomePage({
  searchParams = Promise.resolve({}),
}: {
  searchParams?: Promise<RentInvoiceSearchParams & { action?: string; leaseId?: string; invoiceId?: string; returnTo?: string }>;
}) {
  const context = await requireFinanceContext();
  const query = await searchParams;
  const returnHref = financeReturnHref(query.returnTo);
  const leaseReturn = returnHref?.startsWith("/leases/") ? <nav aria-label="Lease navigation" className="workspace-gutter-x border-b border-border py-3 text-sm">
    <Link className="font-medium underline underline-offset-4" href={returnHref}>Back to lease</Link>
  </nav> : null;
  const selectedInvoice = typeof query.invoiceId === "string" && /^[0-9a-f-]{36}$/i.test(query.invoiceId)
    ? await (await createSupabaseServerClient()).from("tenant_invoices").select("id,property_id").eq("organization_id", context.organizationId).eq("id", query.invoiceId).maybeSingle()
    : null;
  if (selectedInvoice?.error) throw new Error("Could not load the report invoice.");
  let data: Awaited<ReturnType<typeof getFinanceOperationsData>>;
  let selectedPropertyId: string | undefined;
  try {
    const rentInvoiceQuery = parseRentInvoiceQuery(query);
    selectedPropertyId = rentInvoiceQuery.propertyId;
    data = await getFinanceOperationsData(context.organizationId, rentInvoiceQuery.propertyId, {
      includeExpenses: false,
      rentInvoiceQuery: { ...rentInvoiceQuery, ...(!query.invoiceId && query.action !== "billing" && query.leaseId ? { leaseId: query.leaseId } : {}), selectedInvoiceId: selectedInvoice?.data?.id },
    });
  } catch (error) {
    if (!(error instanceof RentPropertyUnavailableError)) throw error;
    const remaining = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (key === "property" || key === "page" || value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) remaining.append(key, item);
    }
    return <>
      {leaseReturn}
      <ReportReturnNavigation returnTo={reportReturnHref(query.returnTo)} />
      <section className="workspace-gutter-x space-y-3 py-6">
        <h1 className="text-xl font-semibold">Rent income</h1>
        <p role="alert">This property is unavailable for your current access.</p>
        <Link className="text-sm underline" href={`/rent-income${remaining.size ? `?${remaining}` : ""}`}>Clear property filter</Link>
      </section>
    </>;
  }
  const initialBillingLeaseId =
    query.action === "billing" ? query.leaseId : undefined;
  return (
    <>
    {leaseReturn}
    <ReportReturnNavigation returnTo={reportReturnHref(query.returnTo)} />
    {query.invoiceId && !selectedInvoice?.data ? <p role="alert" className="workspace-gutter-x py-3">This report invoice is unavailable or outside your access.</p> : null}
    {context.organizationId === PILOT_ORGANIZATION_ID && context.permissionKeys.has("leases.view") && !query.leaseId && !query.invoiceId ? (
      <Suspense fallback={null}>
        <LeaseEndingReminder organizationId={context.organizationId} propertyId={selectedPropertyId} />
      </Suspense>
    ) : null}
    <FinanceOperationsScreen
      key={selectedInvoice?.data?.id ?? "rent"}
      initialInvoiceId={selectedInvoice?.data?.id}
      reportReturnHref={reportReturnHref(query.returnTo)}
      isSuperAdmin={context.isSuperAdmin}
      currentUserId={context.userId}
      canApproveOwnExpense={context.capabilities.canReverseExpense}
      canPostExpense={context.capabilities.canPostExpense}
      canPostTenantExpense={context.capabilities.canPostTenantExpense}
      canCorrectExpense={context.capabilities.canCorrectExpense}
      {...data}
      canConfigureRent={context.permissionKeys.has("leases.change_terms")}
      canCorrectFinance={context.capabilities.canCorrectFinance}
      canChangeRentReceiptDate={context.organizationId === PILOT_ORGANIZATION_ID}
      canRecordOwnerCash={context.capabilities.canOperateFinance}
      canRecordPayments={context.capabilities.canOperateFinance}
      canReadFinanceReports={context.capabilities.canReadFinanceReports}
      canRecoverRent={context.capabilities.canRecoverHistoricalRent}
      canGeneratePastRent={context.organizationId === PILOT_ORGANIZATION_ID && context.isSuperAdmin && context.capabilities.canRecoverHistoricalRent}
      canReviewExpense={context.capabilities.canReviewExpense}
      canReverseExpense={context.capabilities.canReverseExpense}
      canRetryCurrentRent={context.capabilities.canRetryCurrentRent}
      canSubmitExpense={context.capabilities.canSubmitExpense}
      canViewLeases={context.permissionKeys.has("leases.view")}
      canViewPropertyRecords={context.permissionKeys.has("properties.view")}
      initialBillingLeaseId={initialBillingLeaseId}
      initialRentLeaseId={query.invoiceId || query.action === "billing" ? undefined : query.leaseId}
      hideRentUnitList={typeof query.leaseId === "string" && query.leaseId.length > 0}
      organizationName={context.organizationName}
      selectedPropertyId={selectedPropertyId}
      view="rent"
    />
    </>
  );
}

export const metadata: Metadata = { title: "Rent income" };
