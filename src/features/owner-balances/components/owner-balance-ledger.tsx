import { EvidenceFileField, OwnerTransactionPicker, type OwnerTransactionOption } from "./owner-operation-inputs";
import { FinancialForm, FinancialReportBoundary } from "@/lib/finance/financial-write-provider";
import { OwnerContributionControl, OwnerDistributionDateControl } from "@/features/owner-balances/components/owner-cash-controls";
import { OwnerBalanceAdjustmentControl, OwnerBalanceAdjustmentRowActions } from "@/features/owner-balances/components/owner-balance-adjustment-controls";
import { assignReportSourceAction, calculateReportMonthAction } from "@/features/reports/remediation-actions";
import { reportReturnHref, withReportReturn } from "@/features/reports/report-return";
import { randomUUID } from "node:crypto";
import { ReportActionForm, ReportRemediation } from "@/features/reports/components/report-remediation-controls";
import type { ReactNode } from "react";
import { defaultEntryDate } from "@/lib/dates/business-date";
import type { OwnerAccountView } from "@/features/owner-balances/owner-account-view";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PageHeader } from "@/components/layout/page-header";
import { AuditDetails } from "@/components/ui/audit-details";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/select-control";
import { formatCalendarDate } from "@/lib/dates/format";
import {
  OwnerAccountOperations,
  OwnerAccountScopeForm,
} from "@/features/owner-balances/components/owner-account-controls";
import { PropertyRecordNavigation } from "@/features/properties/components/property-detail-view";
import { workflowReturnHref } from "@/features/leases/workflow-return";
import { ownerSourceTypeLabel } from "@/features/reports/data/owner-statement-cash";
import {
  recordOwnerCashEventFormAction,
  recordOwnerDistributionFormAction,
  reverseOwnerInvoicePaymentFormAction,
  reversePropertyWithdrawalFormAction,
  transferOwnerBalanceComponentFormAction,
} from "@/features/owner-balances/lifecycle-form-actions";
import {
  OWNER_BALANCE_COMPONENTS,
  ownerComponentLabel,
  type OwnerAccountRegisterRecord,
  type OwnerBalanceData,
  type OwnerNetBalance,
  type OwnerEventAllocationQueueRecord,
} from "@/features/owner-balances/owner-balance.types";

export type PropertyAccountActivityFilter =
  "all" | "rent" | "owner_cash" | "costs" | "deposits" | "corrections";

const PROPERTY_ACCOUNT_PAGE_SIZE = 8;

type OwnerBalanceLedgerProps = {
  canAllocate: boolean;
  canRecordOwnerCash?: boolean;
  canGenerate?: boolean;
  canCorrect: boolean;
  canTransfer: boolean;
  canResolveOwnership?: boolean;
  canViewPropertyRecords?: boolean;
  closingAuthority?: ReactNode;
  data: OwnerBalanceData;
  openingAuthority?: ReactNode;
  openOpeningBalance?: boolean;
  organizationName: string;
  originReportHref?: string;
  propertyAccount?: {
    returnTo?: string;
    activityFilter: PropertyAccountActivityFilter;
    focusAllocationSetId?: string;
    page: number;
    propertyLabel: string;
  };
  selectedMonth: string;
  selectedOwnerPersonId?: string;
  selectedPropertyId?: string;
  selectedSourceLineId?: string;
  selectedView?: OwnerAccountView;
};

export function OwnerBalanceLedger({
  canAllocate,
  canRecordOwnerCash = false,
  canGenerate = false,
  canCorrect,
  canTransfer,
  canResolveOwnership = false,
  canViewPropertyRecords = false,
  closingAuthority,
  data,
  openingAuthority,
  openOpeningBalance = false,
  organizationName,
  originReportHref,
  propertyAccount,
  selectedMonth,
  selectedOwnerPersonId,
  selectedPropertyId,
  selectedSourceLineId,
  selectedView = "summary",
}: OwnerBalanceLedgerProps) {
  if (propertyAccount && selectedPropertyId) {
    return (
      <PropertyAccountLedger
        returnTo={propertyAccount.returnTo}
        canRecordOwnerCash={canRecordOwnerCash}
        canAdjustBalance={canTransfer}
        canCorrect={canCorrect}
        canViewPropertyRecords={canViewPropertyRecords}
        data={data}
        activityFilter={propertyAccount.activityFilter}
        focusAllocationSetId={propertyAccount.focusAllocationSetId}
        page={propertyAccount.page}
        propertyId={selectedPropertyId}
        propertyLabel={propertyAccount.propertyLabel}
        organizationName={organizationName}
        selectedMonth={selectedMonth}
        selectedOwnerPersonId={selectedOwnerPersonId}
      />
    );
  }

  const unresolved = data.queue.filter(item => item.allocationState !== "allocated");
  const selectedOwnerOption = data.ownerOptions.find(
    (option) => option.id === selectedOwnerPersonId,
  );
  const hasExactScope = Boolean(
    selectedPropertyId &&
      selectedOwnerPersonId &&
      selectedOwnerOption &&
      (!selectedOwnerOption.propertyIds ||
        selectedOwnerOption.propertyIds.includes(selectedPropertyId)),
  );
  const scopedHiddenFields = hasExactScope ? (
    <>
      <input name="propertyId" type="hidden" value={selectedPropertyId} />
      <input name="ownerPersonId" type="hidden" value={selectedOwnerPersonId} />
      <input name="currency" type="hidden" value="USD" />
    </>
  ) : null;
  const activityIds = sourceAnchorIds(data.sources);
  const generationAuthority = canGenerate ? (
    <ReportActionForm key={`${selectedPropertyId}:${selectedOwnerPersonId}:${selectedMonth}`} action={calculateReportMonthAction} newCommandLabel="Start a new calculation" className="space-y-4">
      {scopedHiddenFields}
      <input
        name="monthStart"
        type="hidden"
        value={`${selectedMonth}-01`}
      />
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-period-${randomUUID()}`}
      />
      <p className="text-sm text-muted-foreground">
        Calculate {selectedMonth} from the recorded account activity.
      </p>
      <div className="flex justify-end">
        <Button type="submit">Generate month</Button>
      </div>
    </ReportActionForm>
  ) : undefined;

  const reportScope = new URLSearchParams({ month: selectedMonth, view: selectedView });
  if (selectedPropertyId) reportScope.set("propertyId", selectedPropertyId);
  if (selectedOwnerPersonId) reportScope.set("ownerPersonId", selectedOwnerPersonId);
  const returnTo = `/balances?${reportScope}`;
  return (
    <main className="workspace-gutter-x mx-auto w-full max-w-[1280px] space-y-4 px-4 pb-12 pt-4 sm:px-6 2xl:px-8">
      <PageHeader
        breadcrumb={
          <PageBreadcrumb
            current="Owner accounts"
            items={[{ href: "/finance", label: "Finance" }]}
          />
        }
        className="border-b border-border pb-3 pt-0"
        title="Owner accounts"
      />

      <OwnerAccountScopeForm
        returnTo={originReportHref}
        key={`${selectedPropertyId ?? ""}:${selectedOwnerPersonId ?? ""}:${selectedMonth}:${selectedView}`}
        ownerOptions={data.ownerOptions}
        propertyOptions={data.propertyOptions}
        selectedMonth={selectedMonth}
        selectedOwnerPersonId={selectedOwnerPersonId}
        selectedPropertyId={selectedPropertyId}
        selectedView={selectedView}
      />

      <nav aria-label="Owner account views" className="flex gap-6 border-b border-border">
        {(["summary", "activity", "statements"] as const).map((view) => {
          const params = new URLSearchParams({ month: selectedMonth, view });
          if (originReportHref) params.set("returnTo", originReportHref);
          if (selectedPropertyId) params.set("propertyId", selectedPropertyId);
          if (selectedOwnerPersonId) params.set("ownerPersonId", selectedOwnerPersonId);
          return (
            <Link
              aria-current={selectedView === view ? "page" : undefined}
              className={`border-b-2 px-1 py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedView === view ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              href={`/balances?${params.toString()}`}
              key={view}
            >
              {view === "summary" ? "Summary" : view === "activity" ? "Activity" : "Statements"}
            </Link>
          );
        })}
      </nav>

      <FinancialReportBoundary expectedGeneration={data.financialGeneration} fallback={!hasExactScope ? (
        <nav aria-label="Owner account records" className="grid gap-2">
          {data.accounts.map(account => (
            <Link className="text-primary underline" key={`${account.propertyId}:${account.ownerPersonId}`}
              href={`/balances?${new URLSearchParams({ month: selectedMonth, view: selectedView, propertyId: account.propertyId, ownerPersonId: account.ownerPersonId })}`}>
              {account.ownerLabel}  {account.propertyLabel}
            </Link>
          ))}
        </nav>
      ) : undefined}>
      {!hasExactScope ? (
        <OwnerAccountRegister
          canResolveOwnership={canResolveOwnership}
          data={data}
          selectedMonth={selectedMonth}
          selectedOwnerPersonId={selectedOwnerPersonId}
          selectedPropertyId={selectedPropertyId}
          selectedView={selectedView}
        />
      ) : (
        <>
          {selectedView === "statements" ? closingAuthority : null}

          <div className="space-y-4" hidden={selectedView !== "summary"}>
            {selectedView === "summary" ? <OwnerAccountOperations
              key={`${selectedPropertyId}:${selectedOwnerPersonId}:${selectedMonth}:${openOpeningBalance}`}
              openOpeningBalance={openOpeningBalance}
              closingAuthority={closingAuthority}
              generationAuthority={generationAuthority}
              openingAuthority={openingAuthority}
            /> : null}

            {data.withdrawalCapacity?.ownerBalance ? (
              <OwnerBalanceSummary capacity={data.withdrawalCapacity} ownerBalance={data.withdrawalCapacity.ownerBalance}
                canAdjust={canTransfer} ownerLabel={selectedOwnerOption!.label} ownerPersonId={selectedOwnerPersonId!}
                propertyId={selectedPropertyId!} month={selectedMonth}
                hasUnmatched={unresolved.length > 0} />
            ) : <WithdrawalCapacityCard capacity={data.withdrawalCapacity} />}

            <section
              aria-labelledby="owner-periods-heading"
              className="space-y-3"
            >
              <h2 className="text-base font-semibold" id="owner-periods-heading">
                Monthly balances
              </h2>
              {data.periods.length === 0 ? (
                <div className="space-y-3 border-y border-border py-4 text-sm">
                  <p>No monthly balance exists for {selectedMonth}.</p>
                  {openingAuthority ? <ReportRemediation key={`${selectedPropertyId}:${selectedOwnerPersonId}:${selectedMonth}`} label="Review opening balances">{openingAuthority}</ReportRemediation> : null}
                  {generationAuthority ?? <p className="text-muted-foreground">A staff member with Finance close-period permission must calculate this month.</p>}
                </div>
              ) : (
                data.periods.map((period) => (
                  <article
                    className="overflow-hidden border-y border-border"
                    data-testid={`owner-period-${period.monthStart}`}
                    key={period.id}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 py-3">
                      <div>
                        <h3 className="font-semibold">
                          {formatMonth(period.monthStart)}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          Status:{" "}
                          <span className="font-medium uppercase">
                            {periodStatusLabel(period.status)}
                          </span>
                        </p>
                      </div>
                    </div>
                    {period.components.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[42rem] text-left text-sm">
                          <thead className="bg-[var(--table-header-bg)] text-xs uppercase tracking-wide text-muted-foreground">
                            <tr>
                              <th className="py-2 pr-4" scope="col">
                                Component
                              </th>
                              <th className="px-4 py-2 text-right" scope="col">
                                Opening
                              </th>
                              <th className="px-4 py-2 text-right" scope="col">
                                Movement
                              </th>
                              <th className="px-4 py-2 text-right" scope="col">
                                Closing
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {period.components.map((component) => (
                              <tr key={component.component}>
                                <th
                                  className="py-2.5 pr-4 font-medium"
                                  scope="row"
                                >
                                  {
                                    ownerComponentLabel(
                                      component.component,
                                      organizationName,
                                    )
                                  }
                                </th>
                                <td className="px-4 py-2.5 text-right tabular-nums">
                                  {formatExactMoney(component.openingAmount)}
                                </td>
                                <td className="px-4 py-2.5 text-right tabular-nums">
                                  {formatExactMoney(component.movementAmount)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                                  {formatExactMoney(component.closingAmount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="bg-amber-50/70 px-4 py-4 text-sm text-amber-950">
                        <p className="font-semibold">
                          {remediationLabel(period.blockedReasonCode)}
                        </p>
                        <AuditDetails
                          className="mt-2"
                          entries={[
                            {
                              label: "Reason code",
                              value: period.blockedReasonCode,
                            },
                            ...auditEntries(period.blockedReasonDetail),
                          ]}
                          label="Technical details"
                        />
                      </div>
                    )}
                    <AuditDetails
                      className="border-t border-border/60 py-2"
                      entries={[
                        {
                          label: "Period status",
                          value: period.status,
                        },
                        {
                          label: "Component codes",
                          value: period.components
                            .map((component) => component.component)
                            .join(", "),
                        },
                        {
                          label: "Input watermark",
                          value: period.inputWatermark,
                        },
                        { label: "Input hash", value: period.inputHash },
                      ]}
                    />
                    {period.status === "stale" && generationAuthority ? <div className="py-3">{generationAuthority}</div> : null}
                  </article>
                ))
              )}
            </section>

            <details
              className="border-y border-border"
              open={Boolean(selectedSourceLineId && unresolved.some((item) => item.sourceLineId === selectedSourceLineId))}
            >
              <summary className="flex cursor-pointer items-center justify-between py-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <span id="owner-remediation-heading">Items to resolve</span>
                <span className="text-sm font-normal text-muted-foreground">
                  {unresolved.length}
                </span>
              </summary>
              {unresolved.length === 0 ? (
                <p className="border-t border-border py-4 text-sm text-muted-foreground">
                  No account items need attention in this month.
                </p>
              ) : (
                <div className="overflow-x-auto border-t border-border">
                  <table className="w-full min-w-[56rem] text-left text-sm">
                    <thead className="bg-[var(--table-header-bg)] text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2" scope="col">
                          Event
                        </th>
                        <th className="px-4 py-2" scope="col">
                          Source
                        </th>
                        <th className="px-4 py-2 text-right" scope="col">
                          Amount
                        </th>
                        <th className="px-4 py-2" scope="col">
                          Status
                        </th>
                        <th className="px-4 py-2" scope="col">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {unresolved.map((item) => (
                        <RemediationRow
                          returnTo={returnTo}
                          canAllocate={canAllocate}
                          canResolveOwnership={canResolveOwnership}
                          item={item}
                          key={`${item.sourceType}:${item.sourceLineId}`}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>

          </div>
          <div hidden={selectedView !== "activity"}>
            <details className="border-y border-border" open>
              <summary className="flex cursor-pointer items-center justify-between py-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <span id="owner-sources-heading">Recorded activity</span>
                <span className="text-sm font-normal text-muted-foreground">
                  {data.sources.length}
                </span>
              </summary>
              <div className="divide-y divide-border border-t border-border">
                {data.sources.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No recorded activity for this month.</p>
                ) : null}
                {data.sources.map((source) => (
                  <details
                    className="group"
                    data-testid={activityIds.get(source)}
                    key={`${source.allocationSetId}:${source.eventDate}`}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <ChevronRight aria-hidden="true" size={14} className="shrink-0 group-open:rotate-90" />
                          {sourceTypeLabel(source.sourceType)}
                          {source.unitLabel ? <p className="text-xs font-normal text-muted-foreground">{source.unitLabel}</p> : null}
                        </span>
                        <span className="tabular-nums">
                          {source.eventDate} ·{" "}
                          {formatExactMoney(datedActivityAmount(source))}
                        </span>
                      </div>
                    </summary>
                    <div className="space-y-2 border-t border-border/60 px-4 py-3 text-xs">
                      <p className="text-muted-foreground">
                        Ownership at event {source.ownershipPercentSnapshot}%
                      </p>
                      {source.reversalOfAllocationSetId ? (
                        <p className="font-medium text-warning">
                          Reverses an earlier balance assignment.
                        </p>
                      ) : null}
                      <ul className="space-y-1">
                        {source.movements.length === 0 ? (
                          <li className="text-muted-foreground">
                            Activity only — no owner component movement.
                          </li>
                        ) : (
                          source.movements.map((movement) => (
                            <li
                              className="flex flex-wrap justify-between gap-2"
                              key={movement.id}
                            >
                              <span>
                                {
                                  ownerComponentLabel(
                                    movement.component,
                                    organizationName,
                                  )
                                }{" "}
                                {formatSignedExactMoney(movement.signedAmount)}
                              </span>
                              {movement.reversalOfMovementId ? (
                                <span>Reversal</span>
                              ) : null}
                            </li>
                          ))
                        )}
                      </ul>
                      <AuditDetails
                        entries={[
                          { label: "Source type", value: source.sourceType },
                          {
                            label: "Component codes",
                            value: source.movements
                              .map((movement) => movement.component)
                              .join(", "),
                          },
                          { label: "Source line", value: source.sourceLineId },
                          {
                            label: "Source fingerprint",
                            value: source.sourceFingerprint,
                          },
                          {
                            label: "Ownership hash",
                            value: source.ownershipRosterHash,
                          },
                          {
                            label: "Reversed assignment",
                            value: source.reversalOfAllocationSetId,
                          },
                        ]}
                      />
                    </div>
                  </details>
                ))}
              </div>
            </details>
          </div>

          <div hidden={selectedView !== "summary"}>
            {canCorrect || canTransfer ? (
              <details className="border-y border-border">
                <summary className="cursor-pointer py-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  Balance operations
                </summary>
                <div className="space-y-4 border-t border-border py-4">
                  {canCorrect ? (
                    <OwnerCashActions
                      ownerInvoicePayments={data.ownerInvoicePayments ?? []}
                      ownerDistributions={data.ownerDistributions ?? []}
                      scopeLabel={`${selectedOwnerOption?.label ?? "Owner"} · ${data.propertyOptions.find(option => option.id === selectedPropertyId)?.label ?? "Property"}`}
                      scopedHiddenFields={scopedHiddenFields}
                      selectedMonth={selectedMonth}
                    />
                  ) : null}

                  {canTransfer ? (
                    <TransferAction
                      organizationName={organizationName}
                      ownerOptions={data.ownerOptions}
                      scopedHiddenFields={scopedHiddenFields}
                      selectedMonth={selectedMonth}
                      selectedOwnerPersonId={selectedOwnerPersonId!}
                    />
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        </>
      )}
      </FinancialReportBoundary>
    </main>
  );
}

function OwnerAccountRegister({
  canResolveOwnership,
  data,
  selectedMonth,
  selectedOwnerPersonId,
  selectedPropertyId,
  selectedView,
}: {
  canResolveOwnership: boolean;
  data: OwnerBalanceData;
  selectedMonth: string;
  selectedOwnerPersonId?: string;
  selectedPropertyId?: string;
  selectedView: OwnerAccountView;
}) {
  const hasFilters = Boolean(selectedOwnerPersonId || selectedPropertyId);
  const registerHref = (page: number) => {
    const params = new URLSearchParams({ month: selectedMonth });
    if (selectedView !== "summary") params.set("view", selectedView);
    if (selectedPropertyId) params.set("propertyId", selectedPropertyId);
    if (selectedOwnerPersonId) params.set("ownerPersonId", selectedOwnerPersonId);
    if (page > 1) params.set("page", String(page));
    return `/balances?${params.toString()}`;
  };

  if (data.accounts.length === 0) {
    return (
      <EmptyState
        action={
          hasFilters ? (
            <Link
              className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted"
              href={`/balances?month=${selectedMonth}${selectedView === "summary" ? "" : `&view=${selectedView}`}`}
            >
              Clear filters
            </Link>
          ) : undefined
        }
        body={
          hasFilters
            ? "Try another property, owner, or month."
            : "Assign an owner to a property to start tracking owner cash."
        }
        className="border-y border-border"
        kind={hasFilters ? "filtered" : "empty"}
        title={
          hasFilters
            ? "No owner accounts match these filters"
            : "No owner accounts yet"
        }
      />
    );
  }

  const firstVisible =
    (data.accountPage - 1) * data.accountPageSize + 1;
  const lastVisible = Math.min(
    firstVisible + data.accounts.length - 1,
    data.accountTotal,
  );

  return (
    <section aria-labelledby="owner-account-register-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold" id="owner-account-register-heading">
            {selectedView === "statements" ? "Choose an owner account" : "Owner account register"}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Showing {firstVisible}–{lastVisible} of {data.accountTotal} for {selectedMonth}
          </p>
        </div>
      </div>

      <div className="overflow-x-auto border-y border-border">
        <table
          aria-label="Owner account register"
          className={`w-full ${selectedView === "statements" ? "min-w-[32rem]" : "min-w-[62.5rem] table-fixed"} text-left text-[13px] leading-5`}
        >
          {selectedView !== "statements" ? (
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[24%]" />
              <col className="w-[12%]" />
              <col className="w-[13%]" />
              <col className="w-[9%]" />
              <col className="w-[12%]" />
              <col className="w-[14%]" />
            </colgroup>
          ) : null}
          <thead className="bg-[var(--table-header-bg)] text-[11px] font-medium text-muted-foreground">
            <tr>
              <th className="px-3 py-2" scope="col">Owner</th>
              <th className="px-3 py-2" scope="col">Property</th>
              {selectedView !== "statements" ? <>
              <th className="px-3 py-2 text-right" scope="col">{data.accounts.some(a => a.ownerBalance) ? "Owner balance" : "Available"}</th>
              <th className="px-3 py-2" scope="col">Status</th>
              <th className="px-3 py-2" scope="col">Issues</th>
              <th className="px-3 py-2" scope="col">Activity</th>
              </> : null}
              <th className="px-3 py-2 text-right" scope="col">Next action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {data.accounts.map((account) => (
              <OwnerAccountRegisterRow
                account={account}
                canResolveOwnership={canResolveOwnership}
                key={`${account.propertyId}:${account.ownerPersonId}`}
                selectedMonth={selectedMonth}
                selectedView={selectedView}
              />
            ))}
          </tbody>
        </table>
      </div>

      {data.accountPageCount > 1 ? (
        <nav
          aria-label="Owner account pages"
          className="flex items-center justify-between gap-3 text-sm"
        >
          <span className="text-muted-foreground">
            Page {data.accountPage} of {data.accountPageCount}
          </span>
          <div className="flex gap-2">
            {data.accountPage > 1 ? (
              <Link
                className="inline-flex h-8 items-center rounded-md border border-border px-3 font-medium hover:bg-muted"
                href={registerHref(data.accountPage - 1)}
              >
                Previous
              </Link>
            ) : null}
            {data.accountPage < data.accountPageCount ? (
              <Link
                className="inline-flex h-8 items-center rounded-md border border-border px-3 font-medium hover:bg-muted"
                href={registerHref(data.accountPage + 1)}
              >
                Next
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </section>
  );
}

function OwnerAccountRegisterRow({
  account,
  canResolveOwnership,
  selectedMonth,
  selectedView,
}: {
  account: OwnerAccountRegisterRecord;
  canResolveOwnership: boolean;
  selectedMonth: string;
  selectedView: OwnerAccountView;
}) {
  const status = registerStatus(account);
  const detailParams = new URLSearchParams({
    month: selectedMonth,
    ownerPersonId: account.ownerPersonId,
    propertyId: account.propertyId,
  });
  if (selectedView !== "summary") detailParams.set("view", selectedView);
  const detailHref = `/balances?${detailParams.toString()}`;
  const nextAction = selectedView === "statements"
    ? { href: detailHref, label: "View statements" }
    : registerNextAction(account, detailHref, canResolveOwnership);

  return (
    <tr>
      <th className="px-3 py-3 font-medium" scope="row">{account.ownerLabel}</th>
      <td className="px-3 py-3">{account.propertyLabel}</td>
      {selectedView !== "statements" ? <>
      <td className="whitespace-normal px-3 py-3 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
        {account.ownerBalance ? (
          <span className={account.ownerBalance.amount.startsWith("-") ? "text-destructive" : undefined}>
            {formatExactMoney(account.ownerBalance.amount)}
            {account.ownerBalance.pendingCount > 0 || account.issueCount > 0 || ["blocked", "stale"].includes(account.withdrawalStatus)
              ? <span className="block text-xs font-normal text-muted-foreground">Provisional</span> : null}
          </span>
        ) : account.availableAmount === null ? "Unavailable" : formatExactMoney(account.availableAmount)}
      </td>
      <td className="px-3 py-3">
        <p className="font-medium">{status.label}</p>
        <AuditDetails
          className="mt-1"
          entries={[
            { label: "Period status", value: account.periodStatus },
            { label: "Withdrawal status", value: account.withdrawalStatus },
            { label: "Issue codes", value: account.issueCodes.join(", ") },
            { label: "Activity watermark", value: account.lastActivityDetail },
          ]}
        />
      </td>
      <td className="px-3 py-3">
        <p className="font-semibold tabular-nums">{account.issueCount}</p>
        <p className={status.priorityClassName}>{status.priority}</p>
      </td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">
        {account.lastActivityDate === "unknown"
          ? account.lastActivityDate
          : formatCalendarDate(account.lastActivityDate)}
      </td>
      </> : null}
      <td className="px-3 py-3 text-right">
        <Link
          className="inline-flex min-h-8 items-center whitespace-nowrap rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          href={nextAction.href}
        >
          {nextAction.label}
        </Link>
      </td>
    </tr>
  );
}

function registerStatus(account: OwnerAccountRegisterRecord) {
  if (account.ownerBalance && (account.ownerBalance.amount.startsWith("-") || account.ownerBalance.amount === "0.00")) {
    return {
      label: account.ownerBalance.amount === "0.00" ? "No payout due" : "Owner owes IPS",
      priority: account.issueCount ? "Review items" : "No payout due",
      priorityClassName: "mt-0.5 text-xs text-muted-foreground",
    };
  }
  if (account.ownerBalance && account.withdrawalStatus === "historical" && !account.issueCount && !account.ownerBalance.pendingCount) {
    return { label: "Past month", priority: "Review balance", priorityClassName: "mt-0.5 text-xs text-muted-foreground" };
  }
  if (account.issueCount > 0 || account.periodStatus === "blocked" || account.ownerBalance?.pendingCount) {
    return {
      label: "Action required",
      priority: "High priority",
      priorityClassName: "mt-0.5 text-xs font-medium text-danger",
    };
  }
  if (account.periodStatus === "stale") {
    return {
      label: "Needs recalculation",
      priority: "High priority",
      priorityClassName: "mt-0.5 text-xs font-medium text-warning",
    };
  }
  if (account.periodStatus === null) {
    return {
      label: "Not calculated",
      priority: "Next step",
      priorityClassName: "mt-0.5 text-xs text-muted-foreground",
    };
  }
  if (account.periodStatus === "closed") {
    return {
      label: "Month closed",
      priority: "Complete",
      priorityClassName: "mt-0.5 text-xs text-muted-foreground",
    };
  }
  if (account.ownerBalance && (account.withdrawalStatus !== "available" || account.availableAmount === null)) {
    return { label: "Review balance", priority: "Check transactions", priorityClassName: "mt-0.5 text-xs text-muted-foreground" };
  }
  if (account.withdrawalStatus !== "available" || account.availableAmount === null) {
    return {
      label: "Distribution unavailable",
      priority: "Review availability",
      priorityClassName: "mt-0.5 text-xs text-muted-foreground",
    };
  }
  return {
    label: "Ready to distribute",
    priority: "On track",
    priorityClassName: "mt-0.5 text-xs text-success",
  };
}

function registerNextAction(
  account: OwnerAccountRegisterRecord,
  detailHref: string,
  canResolveOwnership: boolean,
) {
  if (canResolveOwnership && account.issueCount > 0 && account.remediationPath) {
    return { href: withReportReturn(account.remediationPath, detailHref), label: "Resolve ownership" };
  }
  if (account.issueCount > 0 || account.periodStatus === "blocked") {
    return { href: detailHref, label: "Review issues" };
  }
  if (account.periodStatus === "stale") {
    return { href: detailHref, label: "Recalculate month" };
  }
  if (account.periodStatus === null && !account.ownerBalance) {
    return { href: detailHref, label: "Set up account" };
  }
  return { href: detailHref, label: "Review account" };
}

function PropertyAccountLedger({
  returnTo,
  canRecordOwnerCash,
  canAdjustBalance,
  canCorrect,
  activityFilter,
  canViewPropertyRecords,
  data,
  focusAllocationSetId,
  organizationName,
  page,
  propertyId,
  propertyLabel,
  selectedMonth,
  selectedOwnerPersonId,
}: {
  returnTo?: string;
  canRecordOwnerCash: boolean;
  /** Super Admin only. */
  canAdjustBalance: boolean;
  canCorrect: boolean;
  activityFilter: PropertyAccountActivityFilter;
  canViewPropertyRecords: boolean;
  data: OwnerBalanceData;
  focusAllocationSetId?: string;
  organizationName: string;
  page: number;
  propertyId: string;
  propertyLabel: string;
  selectedMonth: string;
  selectedOwnerPersonId?: string;
}) {
  const originHref = workflowReturnHref(returnTo);
  const financeOriginHref = originHref?.split("?", 1)[0] === "/finance" ? originHref : undefined;
  const propertyHref = `/properties/${propertyId}${originHref ? `?${new URLSearchParams({ returnTo: originHref })}` : ""}`;
  const hasExactScope = Boolean(selectedOwnerPersonId);
  const selectedPeriod = data.periods.find(
    (period) => period.monthStart === `${selectedMonth}-01`,
  );
  const ownerDirectTotal = sumExactMoney(
    data.sources
      .filter(
        (source) =>
          source.sourceType === "owner_direct_rent_receipt" ||
          (source.sourceType === "reversal" && source.movements.length === 0),
      )
      .map((source) => source.allocatedGrossSignedAmount),
  );
  const net = data.withdrawalCapacity?.ownerBalance;
  const ownerDueToNestory =
    net?.postedDue ?? selectedPeriod?.components.find(
      (component) => component.component === "owner_due_to_ips",
    )?.closingAmount ?? "0.00";
  const nestoryDueToOwner =
    selectedPeriod?.components.find(
      (component) => component.component === "ips_due_to_owner",
    )?.closingAmount ?? "0.00";
  const unresolvedSourceCount = data.queue.filter(
    (source) => source.allocationState !== "allocated",
  ).length;
  const filteredSources = [...data.sources]
    .filter((source) =>
      propertyAccountSourceMatchesFilter(source, activityFilter),
    )
    .sort((left, right) => right.eventDate.localeCompare(left.eventDate));
  const totalPages = Math.max(
    1,
    Math.ceil(filteredSources.length / PROPERTY_ACCOUNT_PAGE_SIZE),
  );
  const focusedSourceIndex = focusAllocationSetId
    ? filteredSources.findIndex((source) => source.allocationSetId === focusAllocationSetId)
    : -1;
  const currentPage = focusedSourceIndex >= 0
    ? Math.floor(focusedSourceIndex / PROPERTY_ACCOUNT_PAGE_SIZE) + 1
    : Math.min(Math.max(page, 1), totalPages);
  const pageStart = (currentPage - 1) * PROPERTY_ACCOUNT_PAGE_SIZE;
  const pagedSources = filteredSources.slice(
    pageStart,
    pageStart + PROPERTY_ACCOUNT_PAGE_SIZE,
  );
  const activityIds = sourceAnchorIds(pagedSources);
  const fullBalanceParams = new URLSearchParams({
    month: selectedMonth,
    propertyId,
  });
  if (selectedOwnerPersonId) {
    fullBalanceParams.set("ownerPersonId", selectedOwnerPersonId);
  }
  const activityParams = new URLSearchParams({
    activity: activityFilter,
    month: selectedMonth,
  });
  if (originHref) activityParams.set("returnTo", originHref);
  if (selectedOwnerPersonId) {
    activityParams.set("ownerPersonId", selectedOwnerPersonId);
  }
  const activityPageHref = (nextPage: number) => {
    const params = new URLSearchParams(activityParams);
    params.set("page", String(nextPage));
    return `/properties/${propertyId}/account?${params.toString()}`;
  };

  return (
    <main className="min-w-0 pb-12">
      <PageHeader
        actions={
          <Link
            className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium transition-colors hover:bg-muted"
            href={`/balances?${fullBalanceParams.toString()}`}
            prefetch={false}
          >
            Balance operations
          </Link>
        }
        breadcrumb={
          <PageBreadcrumb
            current="Owner account"
            items={
              canViewPropertyRecords
                ? [
                    { href: originHref ?? "/properties", label: financeOriginHref ? "Finance" : "Properties" },
                    { href: propertyHref, label: propertyLabel },
                  ]
                : [{ href: financeOriginHref ?? "/finance", label: "Finance" }]
            }
          />
        }
        className="px-4 sm:px-6 2xl:px-8"
        description={propertyLabel}
        title="Property account"
      />

      <div
        className="workspace-gutter-x space-y-4 px-4 sm:px-6 2xl:px-8"
        data-slot="property-account-workspace"
      >
        {canViewPropertyRecords ? (
          <PropertyRecordNavigation
            returnTo={originHref}
            activeSection="account"
            accountHref={`/properties/${propertyId}/account`}
            propertyId={propertyId}
          />
        ) : null}

        <FinancialForm
          className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-end"
          method="get"
        >
          {originHref ? <input name="returnTo" type="hidden" value={originHref} /> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium sm:max-w-sm">
            Owner
            <SelectControl
              ariaLabel="Owner"
              className="h-9"
              defaultValue={selectedOwnerPersonId ?? ""}
              name="ownerPersonId"
              options={[
                { label: "Select owner", value: "" },
                ...data.ownerOptions.map((option) => ({
                  label: option.label,
                  value: option.id,
                })),
              ]}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Month
            <Input
              className="h-9 sm:w-44"
              defaultValue={selectedMonth}
              name="month"
              type="month"
            />
          </label>
          <Button className="h-9 px-4" type="submit" variant="outline">
            Apply
          </Button>
        </FinancialForm>

        <FinancialReportBoundary expectedGeneration={data.financialGeneration}>
        {!hasExactScope ? (
          <section className="border-y border-border py-10 text-sm">
            <h2 className="font-semibold">Select an owner</h2>
            <p className="mt-1 text-muted-foreground">
              Choose an owner assignment to view this property account.
            </p>
          </section>
        ) : (
          <>
            {selectedOwnerPersonId ? <OwnerContributionControl units={data.unitOptions} selectedMonth={selectedMonth} canRecordOwnerCash={canRecordOwnerCash} propertyId={propertyId} ownerPersonId={selectedOwnerPersonId} ownerLabel={data.ownerOptions.find(option => option.id === selectedOwnerPersonId)?.label ?? "Selected owner"} /> : null}
            {selectedOwnerPersonId && data.withdrawalCapacity && net ? (
              <OwnerBalanceSummary capacity={data.withdrawalCapacity} ownerBalance={net}
                canAdjust={canAdjustBalance} ownerLabel={data.ownerOptions.find(option => option.id === selectedOwnerPersonId)?.label ?? "Selected owner"}
                ownerPersonId={selectedOwnerPersonId} propertyId={propertyId} month={selectedMonth} hasUnmatched={unresolvedSourceCount > 0} />
            ) : selectedOwnerPersonId ? <OwnerBalanceAdjustmentControl canAdjust={canAdjustBalance} selectedMonth={selectedMonth} propertyId={propertyId} ownerPersonId={selectedOwnerPersonId} ownerLabel={data.ownerOptions.find(option => option.id === selectedOwnerPersonId)?.label ?? "Selected owner"} /> : null}
            <section
              aria-label="Owner cash position"
              className={net ? "py-1" : "grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0"}
              role="region"
            >
              {!net ? <>
              <PropertyAccountMetric
                label={ownerComponentLabel("ips_held_owner_cash", organizationName)}
                value={
                  data.withdrawalCapacity
                    ? formatExactMoney(
                        data.withdrawalCapacity.authoritativeHeldCash,
                      )
                    : "Unavailable"
                }
              />
              <PropertyAccountMetric
                label="Available to distribute"
                tone="success"
                value={
                  data.withdrawalCapacity?.status === "available" &&
                  data.withdrawalCapacity.availableWithdrawal !== null
                    ? formatExactMoney(
                        data.withdrawalCapacity.availableWithdrawal,
                      )
                    : "Unavailable"
                }
              />
              </> : null}
              <PropertyAccountMetric
                label="Cash collected by owner"
                value={formatExactMoney(ownerDirectTotal)}
              />
            </section>

            <section aria-label="Owner account activity" role="region">
              <div className="flex flex-col gap-3 border-b border-border pb-3 lg:flex-row lg:items-end">
                <div>
                  <h2 className="text-base font-semibold">Account activity</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {unresolvedSourceCount > 0
                      ? `${unresolvedSourceCount} source issue${unresolvedSourceCount === 1 ? "" : "s"}`
                      : "All recorded sources assigned"}
                  </p>
                </div>
                <div className="ml-auto flex flex-col gap-3 sm:flex-row sm:items-end">
                  {(!net && ownerDueToNestory !== "0.00") ||
                  nestoryDueToOwner !== "0.00" ? (
                    <dl className="flex flex-wrap gap-x-5 gap-y-1 pb-1 text-sm">
                      {!net && ownerDueToNestory !== "0.00" ? (
                        <PropertyAccountObligation
                          label={ownerComponentLabel("owner_due_to_ips", organizationName)}
                          tone="danger"
                          value={ownerDueToNestory}
                        />
                      ) : null}
                      {nestoryDueToOwner !== "0.00" ? (
                        <PropertyAccountObligation
                          label={ownerComponentLabel("ips_due_to_owner", organizationName)}
                          tone="warning"
                          value={nestoryDueToOwner}
                        />
                      ) : null}
                    </dl>
                  ) : null}
                  <FinancialForm className="flex items-end gap-2" method="get">
                    <input name="month" type="hidden" value={selectedMonth} />
                    {selectedOwnerPersonId ? (
                      <input
                        name="ownerPersonId"
                        type="hidden"
                        value={selectedOwnerPersonId}
                      />
                    ) : null}
                    <div className="min-w-44">
                      <SelectControl
                        ariaLabel="Activity filter"
                        className="h-8"
                        defaultValue={activityFilter}
                        name="activity"
                        options={[
                          { label: "All activity", value: "all" },
                          { label: "Rent", value: "rent" },
                          { label: "Owner cash", value: "owner_cash" },
                          { label: "Costs", value: "costs" },
                          { label: "Deposits", value: "deposits" },
                          { label: "Corrections", value: "corrections" },
                        ]}
                      />
                    </div>
                    <Button
                      className="h-8 px-3"
                      type="submit"
                      variant="outline"
                    >
                      Filter
                    </Button>
                  </FinancialForm>
                </div>
              </div>
              {filteredSources.length === 0 ? (
                <p className="py-8 text-sm text-muted-foreground">
                  No matching account activity for this month.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[44rem] text-left text-sm">
                      <thead className="bg-[var(--table-header-bg)] text-[11px] font-medium text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2" scope="col">
                            Date
                          </th>
                          <th className="px-3 py-2" scope="col">
                            Activity
                          </th>
                          <th className="px-3 py-2" scope="col">
                            Details
                          </th>
                          <th className="px-3 py-2 text-right" scope="col">
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {pagedSources.map((source) => (
                          <tr
                            aria-current={source.allocationSetId === focusAllocationSetId ? "true" : undefined}
                            className={source.allocationSetId === focusAllocationSetId
                              ? "scroll-mt-24 bg-accent/55 outline outline-1 outline-primary/40"
                              : "transition-colors hover:bg-muted/35"}
                            id={activityIds.get(source)}
                            key={`${source.allocationSetId}:${source.eventDate}`}
                          >
                            <td className="px-3 py-2 text-muted-foreground">
                              {source.eventDate}
                            </td>
                            <td className="px-3 py-2 font-medium">
                              {propertyAccountSourceLabel(source.sourceType)}
                              {source.unitLabel ? <p className="text-xs font-normal text-muted-foreground">{source.unitLabel}</p> : null}
                              {source.sourceType === "owner_distribution" && !data.sources.some(item => item.reversalOfAllocationSetId === source.allocationSetId) ? <OwnerDistributionDateControl canCorrectFinance={canCorrect} propertyId={propertyId} withdrawalId={source.sourceLineId} originalDate={source.eventDate} amount={source.allocatedGrossSignedAmount.replace(/^-/, "")} /> : null}
                              {source.adjustment ? <p className="text-xs font-normal text-muted-foreground break-words">{source.adjustment.reason}</p> : null}
                              {source.adjustment && !source.adjustment.removesAdjustment && !source.adjustment.removed ? <OwnerBalanceAdjustmentRowActions canAdjust={canAdjustBalance} propertyId={propertyId} existing={{ adjustmentId: source.sourceLineId, date: source.eventDate, amount: source.allocatedGrossSignedAmount, reason: source.adjustment.reason }} /> : null}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {propertyAccountImpactLabel(source, organizationName)}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-semibold tabular-nums ${propertyAccountAmountTone(source)}`}
                            >
                              {formatSignedExactMoney(
                                datedActivityAmount(source),
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <nav
                    aria-label="Account activity pagination"
                    className="flex items-center justify-between border-t border-border pt-3 text-sm"
                  >
                    <p className="text-xs text-muted-foreground">
                      {pageStart + 1}
                      {"\u2013"}
                      {Math.min(
                        pageStart + PROPERTY_ACCOUNT_PAGE_SIZE,
                        filteredSources.length,
                      )}{" "}
                      of {filteredSources.length}
                    </p>
                    <div className="flex items-center gap-2">
                      {currentPage > 1 ? (
                        <Link
                          className="inline-flex h-8 items-center rounded-md border border-border px-3 font-medium hover:bg-muted"
                          href={activityPageHref(currentPage - 1)}
                          prefetch={false}
                        >
                          Previous
                        </Link>
                      ) : (
                        <span className="inline-flex h-8 items-center rounded-md border border-border px-3 text-muted-foreground opacity-50">
                          Previous
                        </span>
                      )}
                      {currentPage < totalPages ? (
                        <Link
                          className="inline-flex h-8 items-center rounded-md border border-border px-3 font-medium hover:bg-muted"
                          href={activityPageHref(currentPage + 1)}
                          prefetch={false}
                        >
                          Next
                        </Link>
                      ) : (
                        <span className="inline-flex h-8 items-center rounded-md border border-border px-3 text-muted-foreground opacity-50">
                          Next
                        </span>
                      )}
                    </div>
                  </nav>
                </>
              )}
            </section>
          </>
        )}
        </FinancialReportBoundary>
      </div>
    </main>
  );
}

function PropertyAccountMetric({
  label,
  tone = "default",
  value,
}: {
  label: string;
  tone?: "default" | "success";
  value: string;
}) {
  return (
    <div className="min-w-0 py-2.5 sm:px-5 sm:first:pl-0 sm:last:pr-0">
      <p
        className={`text-xl font-semibold tabular-nums tracking-tight ${tone === "success" ? "text-success" : "text-foreground"}`}
      >
        {value}
      </p>
      <h2 className="mt-0.5 text-xs font-medium text-muted-foreground">
        {label}
      </h2>
    </div>
  );
}

function PropertyAccountObligation({
  label,
  tone,
  value,
}: {
  label: string;
  tone: "danger" | "warning";
  value: string;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={`font-semibold tabular-nums ${tone === "danger" ? "text-destructive" : "text-warning"}`}
      >
        {formatExactMoney(value)}
      </dd>
    </div>
  );
}

function propertyAccountSourceLabel(sourceType: string) {
  if (sourceType === "tenant_rent_receipt") return "Rent collected by IPS";
  if (sourceType === "owner_direct_rent_receipt")
    return "Rent collected by owner";
  if (sourceType === "management_fee_occurrence") return "Management fee";
  if (sourceType === "owner_paid_cost") return "Owner cost";
  if (sourceType === "owner_distribution") return "Payment to owner";
  if (sourceType === "owner_contribution") return "Money from owner";
  if (sourceType === "owner_balance_adjustment") return "Balance adjustment";
  if (sourceType === "reversal") return "Correction";
  return sourceTypeLabel(sourceType);
}

function sourceAnchorIds(sources: OwnerBalanceData["sources"]) {
  const seen = new Set<string>();
  const ids = new Map<OwnerBalanceData["sources"][number], string>();
  for (const source of sources) {
    const id = source.allocationSetId;
    ids.set(source, `owner-source-${id}${seen.has(id) ? `-${source.eventDate}` : ""}`);
    seen.add(id);
  }
  return ids;
}

function datedActivityAmount(source: OwnerBalanceData["sources"][number]) {
  if (source.sourceType === "reversal") {
    const cash = source.movements.filter(item => item.component === "ips_held_owner_cash");
    if (cash.length === 2 && cash.some(item => cash.some(other => item.reversalOfMovementId === other.id))) {
      return sumExactMoney(cash.map(item => item.signedAmount));
    }
  }
  return source.allocatedGrossSignedAmount;
}

function propertyAccountImpactLabel(
  source: OwnerBalanceData["sources"][number],
  organizationName: string,
) {
  if (source.sourceType === "retained_deposit_owner_credit") return "Applied to owner balance";
  if (source.sourceType === "owner_balance_adjustment") {
    if (source.adjustment?.removesAdjustment) return "Adjustment removed";
    return source.allocatedGrossSignedAmount.startsWith("-") ? "Taken from owner balance" : "Added to owner balance";
  }
  if (source.sourceType === "owner_direct_rent_receipt")
    return "Collected by owner";
  if (source.sourceType === "reversal" && source.movements.length === 0) {
    return "Owner collection correction";
  }
  const movement = source.movements[0];
  if (movement) {
    if (movement.signedAmount.startsWith("-") && movement.component === "ips_held_owner_cash") return `Paid from ${organizationName}`;
    if (movement.signedAmount.startsWith("-") && movement.component === "owner_due_to_ips") return "Paid by owner";
    return ownerComponentLabel(movement.component, organizationName);
  }
  return "Recorded activity";
}

function propertyAccountAmountTone(
  source: OwnerBalanceData["sources"][number],
) {
  if (datedActivityAmount(source) === "0.00") return "text-foreground";
  if (source.sourceType === "owner_balance_adjustment") {
    return source.allocatedGrossSignedAmount.startsWith("-") ? "text-destructive" : "text-success";
  }
  if (source.sourceType === "owner_direct_rent_receipt")
    return "text-foreground";
  const movement = source.movements[0];
  if (movement?.component === "ips_held_owner_cash") {
    return movement.signedAmount.startsWith("-")
      ? "text-destructive"
      : "text-success";
  }
  if (
    movement?.component === "owner_due_to_ips" &&
    !movement.signedAmount.startsWith("-")
  ) {
    return "text-destructive";
  }
  return source.allocatedGrossSignedAmount.startsWith("-")
    ? "text-destructive"
    : "text-foreground";
}

function propertyAccountSourceMatchesFilter(
  source: OwnerBalanceData["sources"][number],
  filter: PropertyAccountActivityFilter,
) {
  if (filter === "all") return true;
  if (filter === "rent") {
    return (
      source.sourceType === "tenant_rent_receipt" ||
      source.sourceType === "owner_direct_rent_receipt"
    );
  }
  if (filter === "owner_cash") {
    return [
      "owner_contribution",
      "owner_distribution",
      "owner_invoice_payment",
      "owner_reimbursement",
      "retained_deposit_owner_credit",
      "owner_balance_adjustment",
    ].includes(source.sourceType);
  }
  if (filter === "costs") {
    return (
      source.sourceType === "management_fee_occurrence" ||
      source.sourceType === "owner_paid_cost"
    );
  }
  if (filter === "deposits")
    return source.sourceType.startsWith("security_deposit_") || source.sourceType === "retained_deposit_owner_credit";
  return source.sourceType === "reversal";
}

function sumExactMoney(values: readonly string[]) {
  const cents = values.reduce(
    (total, value) => total + exactMoneyCents(value),
    BigInt(0),
  );
  const negative = cents < BigInt(0);
  const unsigned = negative ? -cents : cents;
  const whole = unsigned / BigInt(100);
  const fraction = (unsigned % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function exactMoneyCents(value: string) {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = "00"] = unsigned.split(".");
  const cents =
    BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  return negative ? -cents : cents;
}

function OwnerBalanceSummary({ capacity, ownerBalance, canAdjust, ownerLabel, ownerPersonId, propertyId, month, hasUnmatched }: {
  capacity: NonNullable<OwnerBalanceData["withdrawalCapacity"]>;
  ownerBalance: OwnerNetBalance;
  canAdjust: boolean;
  ownerLabel: string;
  ownerPersonId: string;
  propertyId: string;
  month: string;
  hasUnmatched: boolean;
}) {
  const { amount, pendingCharges, pendingCount, postedDue } = ownerBalance;
  const negative = amount.startsWith("-");
  const review = hasUnmatched || pendingCount > 0 || ["blocked", "stale"].includes(capacity.status);
  const payout = capacity.status === "available" && !review ? capacity.availableWithdrawal : null;
  const note = negative ? "The owner owes IPS. No payout is due."
    : amount === "0.00" ? "No payout is due."
    : capacity.status === "historical" ? "Past month. Check the current month before paying the owner."
    : review ? "Review unmatched transactions before paying the owner."
    : payout ? `Available to distribute: ${formatExactMoney(payout)}`
    : "Check this month before paying the owner.";
  return (
    <section aria-label="Owner balance" data-testid="owner-withdrawal-capacity" className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4">
      <div className="min-w-0 space-y-1">
        <h2 className="text-sm font-medium">Owner balance · {formatCalendarDate(capacity.asOfDate)}{review ? " · Provisional" : ""}</h2>
        <p className={`text-2xl font-semibold tabular-nums ${negative ? "text-destructive" : ""}`}>{formatExactMoney(amount)}</p>
        <p className="text-sm">{note}</p>
        <p className="text-xs text-muted-foreground">
          Held by IPS {formatExactMoney(capacity.authoritativeHeldCash)} · Posted charges owed to IPS {formatExactMoney(postedDue)}
          {pendingCount > 0 ? ` · Pending charges included ${formatExactMoney(pendingCharges)}` : null}
        </p>
      </div>
      <OwnerBalanceAdjustmentControl canAdjust={canAdjust} ownerPersonId={ownerPersonId} ownerLabel={ownerLabel}
        propertyId={propertyId} selectedMonth={month} balance={amount} />
    </section>
  );
}

function WithdrawalCapacityCard({
  capacity,
}: {
  capacity: OwnerBalanceData["withdrawalCapacity"];
}) {
  const available =
    capacity?.status === "available" && capacity.availableWithdrawal !== null;

  return (
    <section
      className="border-b border-border py-4"
      data-testid="owner-withdrawal-capacity"
    >
      <h2 className="text-sm font-medium text-muted-foreground">
        {available
          ? "Available to distribute"
          : "Distribution amount unavailable"}
      </h2>
      {available ? (
        <>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {formatExactMoney(capacity.availableWithdrawal!)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            As of {capacity.asOfDate} · Committed or reserved:{" "}
            {formatExactMoney(capacity.committedReserved)}
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">
          This month is not ready for an owner distribution.
        </p>
      )}
    </section>
  );
}

export function OwnerSourceResolution({ data, canAllocate, canResolveOwnership, returnTo }: {
  data: OwnerBalanceData; canAllocate: boolean; canResolveOwnership: boolean; returnTo?: string;
}) {
  const unresolved = data.queue.filter(item => item.allocationState !== "allocated");
  return unresolved.length === 0 ? <p>No unresolved sources were returned. Recheck before closing.</p> : (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-[var(--table-header-bg)]"><tr>{["Date", "Source", "Amount", "Status", "Action"].map(label => <th key={label} scope="col" className="px-4 py-2">{label}</th>)}</tr></thead>
        <tbody>{unresolved.map(item => <RemediationRow rowIdPrefix="owner-close-source" returnTo={returnTo} key={`${item.sourceType}:${item.sourceLineId}`} item={item} canAllocate={canAllocate} canResolveOwnership={canResolveOwnership} />)}</tbody>
      </table>
    </div>
  );
}

function RemediationRow({
  rowIdPrefix = "owner-source",
  returnTo,
  canAllocate,
  canResolveOwnership,
  item,
}: {
  rowIdPrefix?: "owner-source" | "owner-close-source";
  canAllocate: boolean;
  canResolveOwnership: boolean;
  item: OwnerEventAllocationQueueRecord;
  returnTo?: string;
}) {
  const setupPath = remediationSetupPath(item.remediationDetail);
  const originalRequired = item.remediationCode === "original_deposit_allocation_required";
  const originalDeposit = originalRequired ? originalDepositPrerequisite(item.remediationDetail, returnTo) : null;
  return (
    <tr id={`${rowIdPrefix}-${item.sourceType}-${item.sourceLineId}`} data-testid={`owner-remediation-${item.sourceLineId}`}>
      <td className="px-4 py-3">{item.eventDate}</td>
      <td className="px-4 py-3">
        <p className="font-medium">{sourceTypeLabel(item.sourceType)}</p>
      </td>
      <td className="px-4 py-3 text-right tabular-nums">
        {formatExactMoney(item.grossSignedAmount)}
      </td>
      <td className="px-4 py-3">
        <p className="font-semibold">
          {remediationLabel(item.remediationCode)}
        </p>
        <AuditDetails
          className="mt-1"
          entries={[
            { label: "Source line", value: item.sourceLineId },
            {
              label: "Reason code",
              value: item.remediationCode ?? item.allocationState,
            },
            ...auditEntries(item.remediationDetail),
          ]}
          label="Technical details"
        />
      </td>
      <td className="px-4 py-3">
        {originalDeposit ? (
          <Link
            className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
            href={originalDeposit.href}
          >
            {originalDeposit.label}
          </Link>
        ) : null}
        {canResolveOwnership && setupPath ? (
          <Link
            className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
            href={withReportReturn(setupPath, returnTo)}
          >
            Resolve ownership
          </Link>
        ) : null}
        {canAllocate && !setupPath && ["pending", "blocked"].includes(item.allocationState) && !["source_unsupported", "unresolved_transfer"].includes(item.remediationCode ?? "") ? (
          <ReportActionForm action={assignReportSourceAction} className="mt-2">
            <input name="sourceType" type="hidden" value={item.sourceType} />
            <input
              name="sourceLineId"
              type="hidden"
              value={item.sourceLineId}
            />
            <input
              name="idempotencyKey"
              type="hidden"
              value={`owner-allocate-${randomUUID()}`}
            />
            <Button size="sm" type="submit" variant="outline">
              {item.allocationState === "blocked" ? "Recheck and assign source" : "Assign to owner balance"}
            </Button>
          </ReportActionForm>
        ) : null}
        {originalRequired ? <p className="text-xs">{originalDeposit
          ? "Assign the original deposit first, then recheck this reversal."
          : "Finance must locate and allocate the original deposit before rechecking this reversal."}</p> : null}
        {!canAllocate && !setupPath && !originalRequired ? <p className="text-xs">Finance must review this source.</p> : null}
        {canAllocate && !setupPath && !originalRequired && item.allocationState === "blocked" ? <p className="text-xs">Correct the source prerequisite, then recheck its assignment.</p> : null}
        {setupPath && !canResolveOwnership ? <p className="text-xs">A property administrator must resolve ownership.</p> : null}
      </td>
    </tr>
  );
}

function OwnerCashActions({
  scopedHiddenFields,
  selectedMonth,
  ownerInvoicePayments,
  ownerDistributions,
  scopeLabel,
}: {
  ownerInvoicePayments: NonNullable<OwnerBalanceData["ownerInvoicePayments"]>;
  ownerDistributions: NonNullable<OwnerBalanceData["ownerDistributions"]>;
  scopeLabel: string;
  scopedHiddenFields: ReactNode;
  selectedMonth: string;
}) {
  const options = (transactions: NonNullable<OwnerBalanceData["ownerInvoicePayments"]>) => transactions.map(transaction => ({
    id: transaction.id, date: transaction.eventDate, label: `${scopeLabel} · ${transaction.eventDate} · ${formatExactMoney(transaction.amount)} · ${transaction.reference}`,
  }));
  return (
    <section aria-labelledby="owner-cash-actions-heading" className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold" id="owner-cash-actions-heading">
          Owner cash activity
        </h2>
      </div>
      <div className="grid gap-3 xl:grid-cols-3">
        {(["owner_contribution", "owner_reimbursement"] as const).map(
          (eventType) => (
            <ReportActionForm
              action={recordOwnerCashEventFormAction}
              newCommandLabel={eventType === "owner_contribution" ? "Record another contribution" : "Record another reimbursement"}
              className="grid gap-3 rounded-2xl border border-border/80 bg-card p-4"
              key={eventType}
            >
              {scopedHiddenFields}
              <input name="eventType" type="hidden" value={eventType} />
              <input
                name="idempotencyKey"
                type="hidden"
                value={`owner-cash-${randomUUID()}`}
              />
              <h3 className="font-semibold">
                {eventType === "owner_contribution"
                  ? "Owner contribution"
                  : "Owner reimbursement"}
              </h3>
              <MoneyAndDateFields
                dateName="eventDate"
                selectedMonth={selectedMonth}
              />
              <label className="grid gap-1 text-sm">
                Reason
                <Input className="h-9" minLength={3} name="reason" required />
              </label>
              <Button className="h-9 px-3" type="submit">
                {eventType === "owner_contribution"
                  ? "Record owner contribution"
                  : "Record owner reimbursement"}
              </Button>
            </ReportActionForm>
          ),
        )}
        <ReportActionForm
          action={recordOwnerDistributionFormAction}
          newCommandLabel="Record another distribution"
          className="grid gap-3 rounded-2xl border border-border/80 bg-card p-4"
        >
          {scopedHiddenFields}
          <input
            name="idempotencyKey"
            type="hidden"
            value={`owner-distribution-${randomUUID()}`}
          />
          <h3 className="font-semibold">Owner distribution</h3>
          <MoneyAndDateFields
            dateName="distributionDate"
            selectedMonth={selectedMonth}
          />
          <label className="grid gap-1 text-sm">
            Reference
            <Input className="h-9" name="reference" required />
          </label>
          <Button className="h-9 px-3" type="submit">
            Record owner distribution
          </Button>
        </ReportActionForm>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <ReversalForm
          action={reverseOwnerInvoicePaymentFormAction}
          idLabel="Owner invoice payment"
          options={options(ownerInvoicePayments)}
          idName="ownerPaymentId"
          selectedMonth={selectedMonth}
          submitLabel="Reverse owner invoice payment"
        />
        <ReversalForm
          action={reversePropertyWithdrawalFormAction}
          idLabel="Owner distribution"
          options={options(ownerDistributions)}
          idName="withdrawalId"
          selectedMonth={selectedMonth}
          submitLabel="Reverse owner distribution"
        />
      </div>
    </section>
  );
}

function ReversalForm({
  action,
  idLabel,
  options,
  idName,
  selectedMonth,
  submitLabel,
}: {
  action: (formData: FormData) => Promise<import("@/features/reports/report-command-result").ReportCommandResult>;
  idLabel: string;
  options: OwnerTransactionOption[];
  idName: string;
  selectedMonth: string;
  submitLabel: string;
}) {
  return (
    <ReportActionForm
      action={action}
      newCommandLabel="Reverse another transaction"
      className="grid gap-3 rounded-2xl border border-border/80 bg-card p-4"
    >
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-reversal-${randomUUID()}`}
      />
      <h3 className="font-semibold">{submitLabel}</h3>
      <OwnerTransactionPicker name={idName} label={idLabel} options={options} dateName="reversalDate" fallbackDate={defaultEntryDate(selectedMonth)} />
      <label className="grid gap-1 text-sm">
        Reason
        <Input className="h-9" minLength={3} name="reason" required />
      </label>
      <Button className="h-9 px-3" type="submit" variant="outline">
        {submitLabel}
      </Button>
    </ReportActionForm>
  );
}

function TransferAction({
  organizationName,
  ownerOptions,
  scopedHiddenFields,
  selectedMonth,
  selectedOwnerPersonId,
}: {
  organizationName: string;
  ownerOptions: OwnerBalanceData["ownerOptions"];
  scopedHiddenFields: ReactNode;
  selectedMonth: string;
  selectedOwnerPersonId: string;
}) {
  return (
    <section
      aria-labelledby="owner-transfer-heading"
      className="rounded-2xl border border-border/80 bg-card p-4"
    >
      <h2 className="text-lg font-semibold" id="owner-transfer-heading">
        Transfer balance between owners
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Super Admin only. Creates equal and opposite balance changes and keeps
        the evidence.
      </p>
      <ReportActionForm
        action={transferOwnerBalanceComponentFormAction}
        newCommandLabel="Record another balance transfer"
        className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4"
      >
        {scopedHiddenFields}
        <input
          name="fromOwnerPersonId"
          type="hidden"
          value={selectedOwnerPersonId}
        />
        <input
          name="idempotencyKey"
          type="hidden"
          value={`owner-transfer-${randomUUID()}`}
        />
        <label className="grid gap-1 text-sm">
          To owner
          <SelectControl
            ariaLabel="To owner"
            className="h-9"
            name="toOwnerPersonId"
            options={[
              { label: "Select owner", value: "" },
              ...ownerOptions
                .filter((item) => item.id !== selectedOwnerPersonId)
                .map((item) => ({ label: item.label, value: item.id })),
            ]}
            required
          />
        </label>
        <label className="grid gap-1 text-sm">
          Component
          <SelectControl
            ariaLabel="Component"
            className="h-9"
            name="component"
            options={OWNER_BALANCE_COMPONENTS.map((component) => ({
              label: ownerComponentLabel(component, organizationName),
              value: component,
            }))}
            required
          />
        </label>
        <label className="grid gap-1 text-sm">
          Amount
          <Input className="h-9" inputMode="decimal" name="amount" required />
        </label>
        <label className="grid gap-1 text-sm">
          Effective date
          <Input
            className="h-9"
            defaultValue={defaultEntryDate(selectedMonth)}
            name="effectiveDate"
            required
            type="date"
          />
        </label>
        <label className="grid gap-1 text-sm xl:col-span-2">
          Reason
          <Input className="h-9" minLength={3} name="reason" required />
        </label>
        <details className="md:col-span-2 xl:col-span-4">
          <summary className="w-fit cursor-pointer text-sm font-medium">
            Audit evidence
          </summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Evidence reference
              <Input
                className="h-9"
                minLength={3}
                name="evidenceReference"
                required
              />
            </label>
            <EvidenceFileField />
          </div>
        </details>
        <Button className="h-9 px-3 md:col-span-2 xl:col-span-4" type="submit">
          Transfer balance
        </Button>
      </ReportActionForm>
    </section>
  );
}

function MoneyAndDateFields({
  dateName,
  selectedMonth,
}: {
  dateName: string;
  selectedMonth: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-sm">
        Amount
        <Input className="h-9" inputMode="decimal" name="amount" required />
      </label>
      <label className="grid gap-1 text-sm">
        Date
        <Input
          className="h-9"
          defaultValue={defaultEntryDate(selectedMonth)}
          name={dateName}
          required
          type="date"
        />
      </label>
    </div>
  );
}

function originalDepositPrerequisite(value: unknown, returnTo?: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const detail = value as Record<string, unknown>;
  const sourceType = detail.original_source_type;
  const sourceLineId = detail.original_source_line_id;
  const eventDate = detail.original_event_date;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ((sourceType !== "security_deposit_receipt" && sourceType !== "security_deposit_refund")
    || typeof sourceLineId !== "string" || !uuid.test(sourceLineId)
    || typeof eventDate !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(eventDate)
    || new Date(`${eventDate}T00:00:00Z`).toISOString().slice(0, 10) !== eventDate) return null;
  const safeReturn = reportReturnHref(returnTo);
  if (!safeReturn) return null;
  const current = new URL(safeReturn, "https://nestory.invalid");
  const propertyId = current.searchParams.get("propertyId");
  const ownerPersonId = current.searchParams.get("ownerPersonId");
  if (current.pathname !== "/balances" || !propertyId || !uuid.test(propertyId)
    || !ownerPersonId || !uuid.test(ownerPersonId)) return null;
  const query = new URLSearchParams({ month: eventDate.slice(0, 7), view: "summary", propertyId, ownerPersonId, sourceLineId });
  const fragment = encodeURIComponent(`owner-source-${sourceType}-${sourceLineId}`);
  return {
    href: `/balances?${query}#${fragment}`,
    label: `Review original ${sourceType === "security_deposit_receipt" ? "receipt" : "refund"} · ${formatCalendarDate(eventDate).slice(3)}`,
  };
}

function remediationSetupPath(value: unknown) {
  if (!value || typeof value !== "object" || !("setup_path" in value))
    return null;
  const setupPath = (value as { setup_path?: unknown }).setup_path;
  return typeof setupPath === "string" && setupPath.startsWith("/properties/")
    ? setupPath
    : null;
}

function remediationLabel(code: string | null) {
  if (code === "original_deposit_allocation_required") return "Original deposit needs allocation";
  if (
    code?.startsWith("owner_roster_") ||
    code === "ambiguous_event_ownership"
  ) {
    return "Ownership needs resolution";
  }
  if (code === "source_fingerprint_drift")
    return "Source changed after allocation";
  if (code === "unresolved_transfer") return "Transfer instruction required";
  if (code === "source_unsupported") return "Unsupported owner source";
  return code ? "Needs review" : "Ready";
}

function periodStatusLabel(status: OwnerAccountRegisterRecord["periodStatus"]) {
  if (status === "blocked") return "Action required";
  if (status === "stale") return "Needs recalculation";
  if (status === "closed") return "Month closed";
  if (status === "ready") return "Calculated";
  return "Not calculated";
}

function auditEntries(
  value: unknown,
  prefix = "",
): Array<{ label: string; value: string }> {
  if (!value || typeof value !== "object") return [];

  return Object.entries(value).flatMap(([key, item]) => {
    const label = [prefix, key]
      .filter(Boolean)
      .join(" ")
      .replaceAll("_", " ")
      .replace(/^./, (character) => character.toUpperCase());

    if (item && typeof item === "object") {
      return auditEntries(item, label);
    }

    return [{ label, value: item === null ? "None" : String(item) }];
  });
}

function sourceTypeLabel(value: string) {
  return ownerSourceTypeLabel(value);
}

function formatMonth(value: string) {
  return `${value.slice(0, 4)}-${value.slice(5, 7)}`;
}

function formatSignedExactMoney(value: string) {
  return value.startsWith("-")
    ? formatExactMoney(value)
    : `+${formatExactMoney(value)}`;
}

function formatExactMoney(value: string) {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}USD ${grouped}.${fraction}`;
}
