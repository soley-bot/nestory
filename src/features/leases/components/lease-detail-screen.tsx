"use client";

import { LeasePriceModal } from "@/features/leases/components/lease-price-form";
import { blockedControl, reportActionFailure, useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { FinancialDraftBoundary, FinancialForm, FinancialReportBoundary } from "@/lib/finance/financial-write-provider";

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Archive, MoreHorizontal, Pencil, RotateCcw } from "lucide-react";
import { MoneyDisplay } from "@/components/data/money-display";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useOverlayCloseRequest, useOverlayFormDraftGuard } from "@/components/ui/overlay-dismissal-context";
import { RecordForm } from "@/components/ui/record-form";
import { NumberInput } from "@/components/ui/number-input";
import { SelectControl } from "@/components/ui/select-control";
import { SideDrawer, useDrawerDraftGuard, useDrawerCloseRequest } from "@/components/ui/side-drawer";
import {
  ArchiveLeasePanel,
  RestoreLeasePanel,
} from "@/features/leases/components/lease-drawer-panels";
import { LeaseDetailView } from "@/features/leases/components/lease-detail-view";
import { closedMonthMessage, DepositEntryHistory } from "@/features/leases/components/deposit-entry-history";
import { LeasePaymentResolutionView } from "@/features/leases/components/lease-payment-resolution-view";
import { LeaseBillingRuleFields } from "@/features/leases/components/lease-billing-rule-fields";
import { findConfiguredAccountId } from "@/features/finance-accounts/finance-account-selection";
import {
  cancelLeaseActivationAction,
  recordLeaseDepositEventAction,
  recordCompletedDraftLeaseAction,
  renewAndActivateDraftLeaseAction,
  scheduleLeaseActivationAction,
  scheduleFutureRentTermAction,
  saveLeaseBillingRulesAction,
  transitionLeaseLifecycleAction,
  type LeaseActionState,
} from "@/features/leases/actions";
import {
  applyHistoricalRentCorrectionAction,
  previewHistoricalRentCorrectionAction,
  type HistoricalRentCorrectionPreview,
} from "@/features/leases/historical-rent-correction-actions";
import { retryTenantReceiptPdfAction } from "@/features/finance-operations/actions";
import type { TenantPaymentReceiptResult } from "@/features/finance-operations/components/tenant-invoice-payment-form";
import type {
  FinanceOperationsData,
  FinanceOperationsActionState,
  LeasePaymentResolutionData,
} from "@/features/finance-operations/finance-operations.types";
import {
  buildLeaseRecordHref,
  buildLeaseRentChargesHref,
  canCorrectIssuedCharge,
  type IssuedChargeEdit,
  type LeaseRecordSection,
} from "@/features/leases/lease-detail-route";
import type {
  LeasePropertyOption,
  LeaseBillingFormConfig,
  LeaseMonthlyExtras,
  LeaseDepositContext,
  HistoricalRentCorrectionCandidate,
  LeaseSummary,
  LeaseTenantOption,
  LeaseTermContext,
  LeaseUnitOption,
} from "@/features/leases/lease.types";
import { getCalendarDateInTimeZone } from "@/features/leases/lease-billing-rule-state";
import { workflowReturnHref } from "@/features/leases/workflow-return";
import { DayOrMonthField, NotClearField } from "@/features/finance-operations/components/not-clear-fields";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate, formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";

const DocumentForm = dynamic(
  () => import("@/features/documents/components/document-screen").then((module) => module.DocumentForm),
  { loading: () => <p className="p-4" role="status">Loading upload form...</p> },
);
const FeePaymentDateModal = dynamic(
  () => import("@/features/leases/components/fee-payment-date-modal").then((module) => module.FeePaymentDateModal),
  { loading: () => <p className="p-4" role="status">Loading payment dates...</p> },
);
const LeaseForm = dynamic(
  () => import("@/features/leases/components/lease-form").then((module) => module.LeaseForm),
  { loading: () => <p className="p-4" role="status">Loading lease form...</p> },
);
const DepositRequirementForm = dynamic(
  () => import("@/features/leases/components/deposit-requirement-form").then((module) => module.DepositRequirementForm),
  { loading: () => <p className="p-4" role="status">Loading deposit requirement...</p> },
);
const DepositRentModal = dynamic(
  () => import("@/features/leases/local-deposit-rent/shared-journal-modal").then((module) => module.DepositRentModal),
  { loading: () => <p className="p-4" role="status">Loading deposit form...</p> },
);
const DepositCustodyModal = dynamic(
  () => import("@/features/leases/local-deposit-rent/custody-modal").then((module) => module.DepositCustodyModal),
  { loading: () => <p className="p-4" role="status">Loading deposit custody...</p> },
);

type LeaseTransition =
  | "activate"
  | "cancel"
  | "end"
  | "give_notice"
  | "terminate";
type LeaseTermChange = "renewal" | "rent_change";
/** "price" is the short form for rent and parking together. */
type LeaseTermDialog = LeaseTermChange | "price";

type DrawerState =
  | { mode: "archive" }
  | { mode: "billing" }
  | { mode: "deposit" }
  | { mode: "deposit_requirement" }
  | { mode: "edit" }
  | { mode: "restore" };

export type LeaseActionPermissions = {
  canActivate: boolean;
  canArchive: boolean;
  canChangeTerms: boolean;
  canClose: boolean;
  canPrepare: boolean;
  canEditCurrentRent?: boolean;
  canCorrectHistoricalRent?: boolean;
  canCorrectFinance?: boolean;
  /** Fix or remove deposit entries. The database allows this for super admins only. */
  canCorrectDeposits?: boolean;
};

type LeaseRouteNotice = {
  href?: string;
  linkLabel?: string;
  message: string;
};

type LeasePaymentFocusProps = {
  canRecordPayments: boolean;
  canViewFinance: boolean;
  paymentResolution?: LeasePaymentResolutionData;
  routeNotice?: LeaseRouteNotice;
};

const initialActionState: LeaseActionState = {};
const initialFinanceActionState: FinanceOperationsActionState = {};

export function LeaseDetailScreen({
  activeSection,
  billingFormConfig,
  canRecordPayments,
  canViewFinance,
  canViewPropertyRecords = false,
  closedMonths = [],
  currentRentEditInvoiceId,
  issuedChargeEdit,
  historicalRentCorrectionCandidates = [],
  lease,
  leaseDepositAccounts,
  monthlyExtras,
  paymentResolution,
  permissions,
  propertyOptions,
  routeNotice,
  returnTo,
  tenantOptions,
  unitOptions,
}: {
  activeSection: LeaseRecordSection;
  returnTo?: string;
  billingFormConfig?: LeaseBillingFormConfig;
  canViewPropertyRecords?: boolean;
  /** Closed financial months as "YYYY-MM". */
  closedMonths?: readonly string[];
  currentRentEditInvoiceId?: string;
  issuedChargeEdit?: IssuedChargeEdit;
  historicalRentCorrectionCandidates?: HistoricalRentCorrectionCandidate[];
  lease: LeaseSummary;
  leaseDepositAccounts: FinanceOperationsData["leaseDepositAccounts"];
  monthlyExtras?: LeaseMonthlyExtras;
  permissions: LeaseActionPermissions;
  propertyOptions: LeasePropertyOption[];
  tenantOptions: LeaseTenantOption[];
  unitOptions: LeaseUnitOption[];
} & LeasePaymentFocusProps) {
  const { getBusinessDateValue } = useBusinessDate();
  const router = useRouter();
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [depositDialog, setDepositDialog] = useState<"rent" | "custody" | null>(null);
  const [transition, setTransition] = useState<LeaseTransition | null>(null);
  const [termChange, setTermChange] = useState<LeaseTermDialog | null>(null);
  const [historicalRentCorrectionOpen, setHistoricalRentCorrectionOpen] =
    useState(Boolean(currentRentEditInvoiceId || issuedChargeEdit));
  const [correctionMode, setCorrectionMode] = useState<"rent" | "management_fee">(issuedChargeEdit?.mode ?? "rent");
  const focusedInvoiceId = issuedChargeEdit?.invoiceId ?? currentRentEditInvoiceId;
  const focusedInvoice = historicalRentCorrectionCandidates.find(candidate => candidate.invoiceId === focusedInvoiceId);
  const rentBusinessDate = billingFormConfig?.rentBusinessDate ?? getBusinessDateValue();
  const currentMonthEdit = !permissions.canCorrectHistoricalRent || (correctionMode === "rent" && Boolean(focusedInvoice
    && focusedInvoice.billingPeriodStart <= rentBusinessDate && rentBusinessDate <= focusedInvoice.billingPeriodEnd));
  const [feePaymentDateOpen, setFeePaymentDateOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const pendingPaymentReceiptRef = useRef<TenantPaymentReceiptResult | null>(
    null,
  );
  const originHref = workflowReturnHref(returnTo);
  const returnHref = buildLeaseRecordHref({ leaseId: lease.id, returnTo: originHref });
  const statusScope = paymentResolution
    ? `${lease.id}:payment:${paymentResolution.invoice.id}`
    : `${lease.id}:record:${activeSection}:${routeNotice?.message ?? ""}:${routeNotice?.href ?? ""}`;
  const returnStatusScope = `${lease.id}:record:overview::`;
  const [localStatus, setLocalStatus] = useState<{
    hasBeenShown: boolean;
    message: string;
    receiptResult?: TenantPaymentReceiptResult;
    scope: string;
  } | null>(null);
  const [previousStatusScope, setPreviousStatusScope] = useState(statusScope);
  if (previousStatusScope !== statusScope) {
    setPreviousStatusScope(statusScope);
    setLocalStatus((currentStatus) => {
      if (!currentStatus) return null;
      if (currentStatus.scope === statusScope) {
        return { ...currentStatus, hasBeenShown: true };
      }
      if (currentStatus.hasBeenShown || !paymentResolution) return null;
      return currentStatus;
    });
  }
  const localStatusMessage =
    localStatus?.scope === statusScope ? localStatus.message : null;
  const localReceiptResult =
    localStatus?.scope === statusScope
      ? (localStatus.receiptResult ?? null)
      : null;
  const statusMessage = localStatusMessage ?? routeNotice?.message ?? null;
  const currentOccupancy =
    lease.occupancies.find(
      (occupancy) => occupancy.evidenceState === "accepted",
    ) ??
    lease.occupancies[0] ??
    null;
  const activeTerm =
    lease.terms.find((term) => term.status === "active") ?? lease.terms.filter(term => term.status === "expired").sort((a, b) => b.endDate.localeCompare(a.endDate))[0] ?? null;

  const rentChangeMode = monthlyExtras
    && lease.statusValue === "active"
    && activeTerm?.status === "active"
    && activeTerm.paymentFrequency === "monthly"
    ? "price" as const
    : "rent_change" as const;

  const setStatusMessage = (message: string | null) => {
    setLocalStatus(
      message ? { hasBeenShown: true, message, scope: statusScope } : null,
    );
  };

  const openDrawer = (nextDrawer: DrawerState) => {
    setStatusMessage(null);
    setDrawer(nextDrawer);
  };

  const handlePaymentSuccess = (message: string) => {
    const receiptResult = pendingPaymentReceiptRef.current;
    pendingPaymentReceiptRef.current = null;
    setLocalStatus({
      hasBeenShown: false,
      message,
      ...(receiptResult ? { receiptResult } : {}),
      scope: returnStatusScope,
    });
    router.replace(returnHref);
    router.refresh();
  };

  return (
    <div className="lg:flex lg:flex-col">
      <PageHeader
        actions={
          <LeaseHeaderActions
            lease={lease}
            onArchive={() => openDrawer({ mode: "archive" })}
            onEditDraft={() => openDrawer({ mode: "edit" })}
            onLifecycleChange={setTransition}
            onCorrectHistoricalRent={() => {
              setCorrectionMode("rent");
              setStatusMessage(null);
              setHistoricalRentCorrectionOpen(true);
            }}
            onCorrectManagementFee={() => {
              setCorrectionMode("management_fee");
              setStatusMessage(null);
              setHistoricalRentCorrectionOpen(true);
            }}
            onCorrectFeePaymentDate={() => { setStatusMessage(null); setFeePaymentDateOpen(true); }}
            onRestore={() => openDrawer({ mode: "restore" })}
            onScheduleTerm={setTermChange}
            rentChangeMode={rentChangeMode}
            permissions={permissions}
            focused={Boolean(paymentResolution)}
            returnHref={returnHref}
          />
        }
        breadcrumb={
          <PageBreadcrumb
            current={lease.tenantName}
            items={canViewPropertyRecords ? [
              { href: originHref ?? "/properties", label: originHref ? "Back to previous view" : "Properties" },
              {
                href: lease.hrefs.property,
                label: `${lease.propertyCode} — ${lease.propertyName}`,
              },
              ...(lease.unitId && lease.hrefs.unit
                ? [
                    {
                      href: lease.hrefs.unit,
                      label: lease.unitLabel.split(" / ")[0] ?? lease.unitLabel,
                    },
                  ]
                : []),
            ] : [{ href: originHref ?? "/leases", label: originHref ? "Back to previous view" : "Leases" }]}
          />
        }
        className="pb-3"
        context={
          <div className="flex items-center gap-2">
            <Badge tone={lease.statusTone}>{lease.statusLabel}</Badge>
            {lease.isArchived ? <Badge tone="warning">Archived</Badge> : null}
          </div>
        }
        description={
          paymentResolution
            ? `${lease.propertyName} · ${lease.startDateLabel}–${lease.endDateLabel}`
            : `${lease.propertyName} / ${lease.unitLabel}`
        }
        title={
          paymentResolution
            ? `${lease.tenantName} — ${lease.unitLabel.split(" / ")[0] ?? lease.unitLabel}`
            : lease.tenantName
        }
      />

      {statusMessage ? (
        <div className="workspace-gutter-x pb-3">
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-border py-2 text-sm"
            role="status"
          >
            <span>{statusMessage}</span>
            {routeNotice?.href &&
            routeNotice.linkLabel &&
            !localStatusMessage ? (
              <Link
                className="ml-2 font-medium text-primary underline-offset-2 hover:underline"
                href={routeNotice.href}
              >
                {routeNotice.linkLabel}
              </Link>
            ) : null}
            {localReceiptResult ? (
              <LeasePaymentReceiptAction
                canRetry={canRecordPayments}
                result={localReceiptResult}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {!paymentResolution && lease.activationSchedule ? (
        <ScheduledActivationNotice
          canCancel={permissions.canActivate}
          lease={lease}
          onSuccess={setStatusMessage}
        />
      ) : null}

      {paymentResolution ? (
        <FinancialDraftBoundary expectedGeneration={lease.financialGeneration}>
        <LeasePaymentResolutionView
          canRecordPayments={canRecordPayments}
          canViewFinance={canViewFinance}
          lease={lease}
          onPaymentSuccess={handlePaymentSuccess}
          onReceiptResult={(result) => {
            pendingPaymentReceiptRef.current = result;
          }}
          resolution={paymentResolution}
          cancelHref={originHref}
          returnHref={returnHref}
        />
        </FinancialDraftBoundary>
      ) : (
        <LeaseDetailView
          returnTo={originHref}
          rentChargesHref={canViewFinance ? buildLeaseRentChargesHref({
            canViewPropertyRecords,
            leaseId: lease.id,
            propertyId: lease.formValues.propertyId,
            unitId: lease.formValues.unitId,
            returnTo: originHref,
          }) : undefined}
          activeSection={activeSection}
          permissions={permissions}
          lease={lease}
          onAttachFile={() => {
            setStatusMessage(null);
            setUploadOpen(true);
          }}
          monthlyExtras={monthlyExtras}
          onChangeBillingRules={() => openDrawer({ mode: "billing" })}
          onLifecycleChange={(nextTransition) => {
            setStatusMessage(null);
            if (!currentOccupancy) {
              setStatusMessage(
                "Confirm the current resident and move-in before changing the lease.",
              );
              return;
            }
            setTransition(nextTransition);
          }}
          onManageDeposit={() => openDrawer({ mode: "deposit" })}
          onEditDepositRequirement={() => openDrawer({ mode: "deposit_requirement" })}
          rentChangeMode={rentChangeMode}
          onScheduleTerm={(mode) => {
            setStatusMessage(null);
            if (!activeTerm) {
              setStatusMessage(
                "Add a current rent schedule before changing rent or renewing the lease.",
              );
              return;
            }
            setTermChange(mode);
          }}
        />
      )}

      <FinancialReportBoundary expectedGeneration={lease.financialGeneration}>
      {drawer ? (
        <SideDrawer
          description={getDrawerDescription(drawer)}
          onClose={() => setDrawer(null)}
          open
          title={getDrawerTitle(drawer)}
        >
          {drawer.mode === "archive" ? (
            <ArchiveLeasePanel
              lease={lease}
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
            />
          ) : drawer.mode === "restore" ? (
            <RestoreLeasePanel
              lease={lease}
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
            />
          ) : drawer.mode === "billing" ? (
            <LeaseBillingRulesForm
              billingFormConfig={billingFormConfig}
              lease={lease}
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
            />
          ) : drawer.mode === "deposit_requirement" ? (
            <DepositRequirementForm lease={lease} onClose={() => setDrawer(null)} onSuccess={setStatusMessage} />
          ) : drawer.mode === "deposit" ? (
            <LeaseDepositPanel
              canReadSettlements={canViewFinance}
              canUseForRent={canViewFinance && permissions.canChangeTerms && (canRecordPayments || Boolean(permissions.canCorrectFinance))}
              canConfirmCustody={canViewFinance && permissions.canChangeTerms && Boolean(permissions.canCorrectFinance)}
              onUseForRent={() => { setDrawer(null); setDepositDialog("rent"); }}
              onConfirmCustody={() => { setDrawer(null); setDepositDialog("custody"); }}
              canManage={permissions.canChangeTerms && (
                !lease.isArchived || ["ended", "terminated", "cancelled"].includes(lease.statusValue)
              )}
              canCorrectDeposits={Boolean(permissions.canCorrectDeposits)}
              closedMonths={closedMonths}
              lease={lease}
              leaseDepositAccounts={leaseDepositAccounts}
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
            />
          ) : (
            <LeaseForm
              billingFormConfig={billingFormConfig}
              key={`edit-${lease.id}`}
              lease={lease}
              mode="edit"
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
              properties={propertyOptions}
              tenants={tenantOptions}
              units={unitOptions}
            />
          )}
        </SideDrawer>
      ) : null}

      {depositDialog === "rent" ? <DepositRentModal leaseId={lease.id} onClose={() => setDepositDialog(null)} onSuccess={message => {
        setDepositDialog(null); setStatusMessage(message); router.refresh();
      }}/> : null}
      {depositDialog === "custody" ? <DepositCustodyModal leaseId={lease.id} accounts={leaseDepositAccounts} onClose={() => setDepositDialog(null)} onSuccess={message => {
        setDepositDialog(null); setStatusMessage(message); router.refresh();
      }}/> : null}

      {transition && currentOccupancy ? (
        transition === "activate" ? (
          <LeaseActivationModal
            businessDate={billingFormConfig?.rentBusinessDate ?? getBusinessDateValue()}
            canClose={permissions.canClose}
            canRenew={permissions.canChangeTerms}
            lease={lease}
            occupancyId={currentOccupancy.id}
            onClose={() => setTransition(null)}
            onSuccess={(message) => {
              setStatusMessage(message);
              setTransition(null);
            }}
          />
        ) : (
          <LeaseTransitionModal
          lease={lease}
          occupancyId={currentOccupancy.id}
          onClose={() => setTransition(null)}
          onSuccess={(message) => {
            setStatusMessage(message);
            setTransition(null);
          }}
          transition={transition}
          />
        )
      ) : null}

      {termChange === "price" && monthlyExtras ? (
        <LeasePriceModal
          businessDate={rentBusinessDate}
          closedMonths={closedMonths}
          extras={monthlyExtras}
          lease={lease}
          onClose={() => setTermChange(null)}
          onOtherChange={() => setTermChange("rent_change")}
          onSuccess={(message) => {
            setStatusMessage(message);
            setTermChange(null);
          }}
        />
      ) : null}

      {termChange && termChange !== "price" && activeTerm ? (
        <LeaseTermModal
          businessDate={billingFormConfig?.rentBusinessDate ?? getCalendarDateInTimeZone(new Date(), billingFormConfig?.operationalTimezone ?? "UTC")}
          lease={lease}
          mode={termChange}
          onClose={() => setTermChange(null)}
          onSuccess={(message) => {
            setStatusMessage(message);
            setTermChange(null);
          }}
          term={activeTerm}
        />
      ) : null}

      {historicalRentCorrectionOpen ? (
        <HistoricalRentCorrectionModal
          mode={correctionMode}
          candidates={historicalRentCorrectionCandidates.filter((candidate) => {
            if (focusedInvoiceId && candidate.invoiceId !== focusedInvoiceId) return false;
            return canCorrectIssuedCharge(candidate, correctionMode)
              && (correctionMode === "management_fee" || currentMonthEdit || candidate.billingPeriodEnd < rentBusinessDate);
          })}
          currentMonthOnly={currentMonthEdit}
          onReviewMoveOut={permissions.canClose && currentOccupancy && ["active", "notice_given"].includes(lease.statusValue) ? () => {
            setHistoricalRentCorrectionOpen(false);
            setTransition("end");
          } : undefined}
          lease={lease}
          onClose={() => setHistoricalRentCorrectionOpen(false)}
          onSuccess={(message) => {
            setStatusMessage(message);
            setHistoricalRentCorrectionOpen(false);
          }}
        />
      ) : null}

      {feePaymentDateOpen ? <FeePaymentDateModal leaseId={lease.id} onClose={() => setFeePaymentDateOpen(false)} onSuccess={(message) => { setStatusMessage(message); setFeePaymentDateOpen(false); }} /> : null}

      </FinancialReportBoundary>
      {uploadOpen ? (
        <Modal
          onClose={() => setUploadOpen(false)}
          open
          title="Upload lease file"
        >
          <DocumentForm
            fixedPropertyId={lease.formValues.propertyId}
            fixedUnitId={lease.formValues.unitId ?? undefined}
            initialValues={{
              category: "Lease",
              leaseId: lease.id,
              propertyId: lease.formValues.propertyId,
              unitId: lease.formValues.unitId,
            }}
            mode="create"
            onClose={() => setUploadOpen(false)}
            onSuccess={(message) => {
              setStatusMessage(message);
              router.refresh();
            }}
            properties={propertyOptions}
            units={unitOptions}
          />
        </Modal>
      ) : null}
    </div>
  );
}

function preserveDepositSubmission(form: HTMLFormElement | null) {
  if (!form) return;
  const preserveSubmission = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  form.addEventListener("reset", preserveSubmission, true);
  return () => form.removeEventListener("reset", preserveSubmission, true);
}

function LeaseDepositPanel({
  canReadSettlements,
  canUseForRent,
  canConfirmCustody,
  onUseForRent,
  onConfirmCustody,
  canManage,
  canCorrectDeposits,
  closedMonths,
  lease,
  leaseDepositAccounts,
  onClose,
  onSuccess,
}: {
  canCorrectDeposits: boolean;
  closedMonths: readonly string[];
  canReadSettlements: boolean;
  canUseForRent: boolean;
  canConfirmCustody: boolean;
  onUseForRent: () => void;
  onConfirmCustody: () => void;
  canManage: boolean;
  lease: LeaseSummary;
  leaseDepositAccounts: FinanceOperationsData["leaseDepositAccounts"];
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const { getBusinessDateValue } = useBusinessDate();
  const router = useRouter();
  const [idempotencyKey] = useState(() => `deposit:${crypto.randomUUID()}`);
  const [depositDirty, setDepositDirty] = useState(false);
  const requestClose = useDrawerCloseRequest(onClose);
  const [depositState, recordDepositEvent, depositPending] = useActionState(
    recordLeaseDepositEventAction,
    initialActionState,
  );
  useBlockedAction("deposit", depositState);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionPending, setCorrectionPending] = useState(false);
  const [newEventDate, setNewEventDate] = useState(() => getBusinessDateValue());
  const pending = depositPending || correctionPending;
  const depositDraftActive = depositDirty || correctionOpen || depositState.status === "error";
  useDrawerDraftGuard(useMemo(() => ({
    status: pending ? "saving" as const
      : depositState.status === "error" ? "error" as const
      : depositDirty || correctionOpen ? "dirty" as const : "clean" as const,
    onDiscard: () => { if (!pending) onClose(); },
  }), [pending, depositDirty, correctionOpen, depositState.status, onClose]));

  useEffect(() => {
    if (depositState.status !== "success") return;
    onSuccess(depositState.message ?? "Security deposit updated.");
    onClose();
    router.refresh();
  }, [depositState, onClose, onSuccess, router]);

  const handleCorrectionSaved = useCallback((message: string) => {
    onSuccess(message);
    onClose();
    router.refresh();
  }, [onClose, onSuccess, router]);
  const defaultDepositAccountId = findConfiguredAccountId(
    leaseDepositAccounts,
    "security_deposits",
    lease.propertyId,
  ) ?? leaseDepositAccounts[0]?.id;
  const newEventMonthClosed = closedMonths.includes(newEventDate.slice(0, 7));

  if (!lease.deposits.length) {
    return (
      <p className="p-5 text-sm text-muted-foreground">
        No security deposit is recorded for this lease.
      </p>
    );
  }

  return (
    <div className="space-y-7 p-5">
      <div className="border-l-2 border-foreground pl-3">
        <p className="font-medium text-foreground">{lease.tenantName}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {lease.propertyName} / {lease.unitLabel}
        </p>
      </div>

      {lease.deposits.map((deposit) => {
        const activityOptions = getDepositActivityOptions(deposit, lease.isArchived);

        return (
          <section className="space-y-4" key={deposit.id}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <h3 className="font-semibold">{deposit.typeLabel}</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Required <MoneyDisplay value={deposit.amountDisplay} /> · Held{" "}
                  <MoneyDisplay value={deposit.heldBalanceDisplay} />
                </p>
              </div>
              <Badge tone="neutral">{deposit.statusLabel}</Badge>
            </div>

            <div>
              <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
                History
              </p>
              <DepositEntryHistory
                accounts={leaseDepositAccounts}
                canCorrect={canManage && canCorrectDeposits}
                closedMonths={closedMonths}
                defaultAccountId={defaultDepositAccountId}
                deposit={deposit}
                isArchived={lease.isArchived}
                onDraftChange={setCorrectionOpen}
                onSaved={handleCorrectionSaved}
                onSavingChange={setCorrectionPending}
              />
              {canManage && !canCorrectDeposits && deposit.events.some((event) => event.reversible) ? (
                <p className="mt-2 text-xs text-muted-foreground">To fix or remove a deposit entry, ask a super admin.</p>
              ) : null}
            </div>

            {canManage && activityOptions.length ? (
              // Hidden, not removed, while a fix is open so a half-typed activity is kept.
              <FinancialForm
                action={recordDepositEvent}
                className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2"
                hidden={correctionOpen}
                ref={preserveDepositSubmission}
                onChangeCapture={() => setDepositDirty(true)}
              >
                <input
                  name="leaseDepositId"
                  type="hidden"
                  value={deposit.id}
                />
                <input name="idempotencyKey" type="hidden" value={`${idempotencyKey}:${deposit.id}`} />
                <DepositField label="Activity">
                  <SelectControl
                    ariaLabel="Deposit activity"
                    defaultValue={activityOptions[0]?.value}
                    name="eventType"
                    onValueChange={() => setDepositDirty(true)}
                    options={activityOptions}
                  />
                </DepositField>
                {leaseDepositAccounts.length > 1 ? (
                  <DepositField label="Deposit account">
                    <SelectControl
                      ariaLabel="Deposit liability account"
                      defaultValue={defaultDepositAccountId}
                      name="liabilityAccountId"
                      onValueChange={() => setDepositDirty(true)}
                      options={leaseDepositAccounts.map((account) => ({
                        label: account.displayName,
                        value: account.id,
                      }))}
                      required
                    />
                  </DepositField>
                ) : (
                  <input name="liabilityAccountId" type="hidden" value={defaultDepositAccountId ?? ""} />
                )}
                <DepositDateField
                  defaultValue={getBusinessDateValue()}
                  onValueChange={(value) => { setDepositDirty(true); setNewEventDate(value); }}
                />
                <DepositField label="Amount">
                  <NumberInput name="amount" required />
                </DepositField>
                <DepositField label="Receipt or note">
                  <Input name="reference" />
                </DepositField>
                <NotClearField />
                {newEventMonthClosed ? (
                  <p className="text-sm text-muted-foreground sm:col-span-2" role="note">{closedMonthMessage(newEventDate)}</p>
                ) : !defaultDepositAccountId ? (
                  <p className="text-sm text-muted-foreground sm:col-span-2" role="note">Ask a finance admin to set up the deposit account first.</p>
                ) : null}
                <div className="flex justify-end sm:col-span-2">
                  <Button disabled={pending || correctionOpen || newEventMonthClosed || !defaultDepositAccountId} type="submit">
                    {depositPending ? "Saving..." : "Save deposit activity"}
                  </Button>
                </div>
              </FinancialForm>
            ) : null}
          </section>
        );
      })}

      {canUseForRent || canConfirmCustody ? <section aria-label="Deposit rent settlement" className="space-y-3 border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">Use confirmed deposit money to settle issued rent. The deposit balance and rent due change together; no new bank payment is recorded.</p>
        <div className="flex flex-wrap gap-2">
          {canUseForRent ? <Button disabled={pending || depositDraftActive} type="button" onClick={onUseForRent}>Use deposit for rent</Button> : null}
          {canConfirmCustody ? <Button disabled={pending || depositDraftActive} type="button" variant="outline" onClick={onConfirmCustody}>Confirm deposit custody</Button> : null}
        </div>
        {depositDraftActive ? <p className="text-sm text-muted-foreground">Save this deposit activity or cancel the draft before opening another deposit action.</p> : null}
      </section> : null}

      <DepositActionMessage state={depositState} />
      {canReadSettlements ? pending || depositDraftActive
        ? <span aria-disabled="true" className="text-sm text-muted-foreground">Deposit settlement report — save or cancel this draft first.</span>
        : <Link className="text-sm font-medium underline underline-offset-4" href={`/reports/deposit-rent?propertyId=${lease.propertyId}&month=${getBusinessDateValue().slice(0, 7)}`}>Deposit settlement report</Link> : null}
      <div className="flex justify-end">
        <Button onClick={requestClose} type="button" variant="ghost">Cancel</Button>
      </div>
    </div>
  );
}

/** Deposit date, with "I don't know the day" for deposits copied from old files. */
function DepositDateField({ defaultValue, onValueChange }: { defaultValue: string; onValueChange: (value: string) => void }) {
  const [value, setValue] = useState(defaultValue);
  const change = (next: string) => { setValue(next); onValueChange(next); };
  return (
    <DayOrMonthField dateName="eventDate" label="Date" onValueChange={change} value={value}>
      <DatePickerField
        ariaLabel="Deposit activity date"
        defaultValue={value}
        name="eventDate"
        onValueChange={change}
      />
    </DayOrMonthField>
  );
}

function DepositField({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function DepositActionMessage({ state }: { state: LeaseActionState }) {
  return state.message ? (
    <p
      className={
        state.status === "error"
          ? "text-sm text-danger"
          : "text-sm text-muted-foreground"
      }
      role="status"
    >
      {state.message}
    </p>
  ) : null;
}

function getDepositActivityOptions(deposit: LeaseDepositContext, isArchived: boolean) {
  if (isArchived) {
    return deposit.heldBalanceCents > 0
      ? [{ label: "Deposit refunded", value: "refunded" }]
      : [];
  }
  return [
    ...(deposit.amountCents > 0 && deposit.heldBalanceCents < deposit.amountCents
      ? [{ label: "Deposit received", value: "received" }]
      : []),
    ...(deposit.heldBalanceCents > 0
      ? [
          { label: "Deposit retained", value: "retained" },
          { label: "Deposit refunded", value: "refunded" },
        ]
      : []),
  ];
}

function LeaseHeaderActions({
  focused,
  lease,
  onArchive,
  onCorrectHistoricalRent,
  onCorrectManagementFee,
  onCorrectFeePaymentDate,
  onEditDraft,
  onLifecycleChange,
  onRestore,
  onScheduleTerm,
  permissions,
  rentChangeMode,
  returnHref,
}: {
  focused: boolean;
  lease: LeaseSummary;
  onArchive: () => void;
  onCorrectHistoricalRent: () => void;
  onCorrectManagementFee: () => void;
  onCorrectFeePaymentDate: () => void;
  onEditDraft: () => void;
  onLifecycleChange: (transition: LeaseTransition) => void;
  onRestore: () => void;
  onScheduleTerm: (mode: LeaseTermDialog) => void;
  permissions: LeaseActionPermissions;
  rentChangeMode: "price" | "rent_change";
  returnHref: string;
}) {
  const canEditIssuedRent =
    permissions.canEditCurrentRent || permissions.canCorrectHistoricalRent;
  const rentCorrectionLabel = permissions.canCorrectHistoricalRent
    ? "Correct historical rent"
    : "Edit this month's rent";
  const canManageActive =
    lease.statusValue === "active" &&
    (permissions.canChangeTerms || permissions.canClose);
  const canManageNotice =
    lease.statusValue === "notice_given" && permissions.canClose;
  if (focused) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            More
            <MoreHorizontal aria-hidden size={15} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem asChild>
            <Link href={returnHref}>Open full lease record</Link>
          </DropdownMenuItem>
          {lease.isArchived && permissions.canArchive ? (
            <DropdownMenuItem onSelect={onRestore}>Restore</DropdownMenuItem>
          ) : null}
          {lease.statusValue === "draft" && permissions.canPrepare ? (
            <DropdownMenuItem onSelect={onEditDraft}>Edit draft</DropdownMenuItem>
          ) : null}
          {permissions.canChangeTerms && lease.statusValue === "active" ? (
            <DropdownMenuItem onSelect={() => onScheduleTerm(rentChangeMode)}>
              {rentChangeMode === "price" ? "Change rent or parking" : "Change rent"}
            </DropdownMenuItem>
          ) : null}
          {canEditIssuedRent ? (
            <>
              <DropdownMenuItem onSelect={onCorrectHistoricalRent}>{rentCorrectionLabel}</DropdownMenuItem>
              {permissions.canCorrectHistoricalRent ? <>
                <DropdownMenuItem onSelect={onCorrectManagementFee}>Correct management fee</DropdownMenuItem>
                <DropdownMenuItem onSelect={onCorrectFeePaymentDate}>Correct fee payment date</DropdownMenuItem>
              </> : null}
            </>
          ) : null}
          {permissions.canClose && lease.statusValue === "active" ? (
            <DropdownMenuItem onSelect={() => onLifecycleChange("give_notice")}>
              Record notice
            </DropdownMenuItem>
          ) : null}
          {permissions.canClose &&
          ["active", "notice_given"].includes(lease.statusValue) ? (
            <>
              <DropdownMenuItem onSelect={() => onLifecycleChange("end")}>
                Complete move-out
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => onLifecycleChange("terminate")}
                variant="destructive"
              >
                Terminate lease
              </DropdownMenuItem>
            </>
          ) : null}
          {!lease.isArchived && permissions.canArchive ? (
            <DropdownMenuItem onSelect={onArchive} variant="destructive">
              Archive
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  if (lease.isArchived) {
    return permissions.canArchive || canEditIssuedRent ? (
      <>
        {canEditIssuedRent ? (
          <>
            <Button onClick={onCorrectHistoricalRent} variant="outline">{rentCorrectionLabel}</Button>
            {permissions.canCorrectHistoricalRent ? <>
              <Button onClick={onCorrectManagementFee} variant="outline">Correct management fee</Button>
              <Button onClick={onCorrectFeePaymentDate} variant="outline">Correct fee payment date</Button>
            </> : null}
          </>
        ) : null}
        {permissions.canArchive ? (
          <Button onClick={onRestore} variant="default">
            <RotateCcw aria-hidden size={15} /> Restore
          </Button>
        ) : null}
      </>
    ) : null;
  }

  if (lease.statusValue === "draft") {
    return (
      <>
        {permissions.canPrepare ? (
          <Button onClick={onEditDraft} variant="default">
            <Pencil aria-hidden size={15} /> Edit draft
          </Button>
        ) : null}
        {permissions.canArchive ? (
          <Button onClick={onArchive} variant="outline">
            <Archive aria-hidden size={15} /> Archive
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <>
      {canManageActive || canManageNotice || canEditIssuedRent ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="default">
              Manage lease
              <MoreHorizontal aria-hidden size={15} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {permissions.canChangeTerms && lease.statusValue === "active" ? (
              <DropdownMenuItem onSelect={() => onScheduleTerm(rentChangeMode)}>
                {rentChangeMode === "price" ? "Change rent or parking" : "Change rent"}
              </DropdownMenuItem>
            ) : null}
            {canEditIssuedRent ? (
              <>
                <DropdownMenuItem onSelect={onCorrectHistoricalRent}>{rentCorrectionLabel}</DropdownMenuItem>
                {permissions.canCorrectHistoricalRent ? <>
                  <DropdownMenuItem onSelect={onCorrectManagementFee}>Correct management fee</DropdownMenuItem>
                  <DropdownMenuItem onSelect={onCorrectFeePaymentDate}>Correct fee payment date</DropdownMenuItem>
                </> : null}
              </>
            ) : null}
            {permissions.canClose && lease.statusValue === "active" ? (
              <DropdownMenuItem onSelect={() => onLifecycleChange("give_notice")}>
                Record notice
              </DropdownMenuItem>
            ) : null}
            {permissions.canClose &&
            ["active", "notice_given"].includes(lease.statusValue) ? (
              <>
                <DropdownMenuItem onSelect={() => onLifecycleChange("end")}>
                  Complete move-out
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => onLifecycleChange("terminate")}
                  variant="destructive"
                >
                  Terminate lease
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {permissions.canArchive ? (
        <Button onClick={onArchive} variant="outline">
          <Archive aria-hidden size={15} /> Archive
        </Button>
      ) : null}
    </>
  );
}

function LeaseBillingRulesForm({
  billingFormConfig,
  lease,
  onClose,
  onSuccess,
}: {
  billingFormConfig?: LeaseBillingFormConfig;
  lease: LeaseSummary;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    saveLeaseBillingRulesAction,
    initialActionState,
  );
  useBlockedAction("lease_billing", state);
  const [idempotencyKey] = useState(
    () => `lease-billing:${lease.id}:${crypto.randomUUID()}`,
  );
  const predecessorRule =
    lease.billingRules.find((rule) => rule.state === "current") ??
    lease.billingRules.find((rule) => rule.state === "scheduled") ??
    null;
  const editableRule =
    lease.billingRules.find((rule) => rule.state === "scheduled") ??
    predecessorRule;
  const billingPreviewTerms = lease.terms.filter(
    (term) => term.status !== "superseded",
  );
  const firstLeaseTerm = billingPreviewTerms.reduce<LeaseTermContext | null>(
    (first, term) =>
      first === null || term.startDate < first.startDate ? term : first,
    null,
  );
  const finalLeaseTerm = billingPreviewTerms.reduce<LeaseTermContext | null>(
    (final, term) =>
      final === null || term.endDate > final.endDate ? term : final,
    null,
  );
  const finalMonthOpeningTerm = getOpeningTermForMonth(
    billingPreviewTerms,
    finalLeaseTerm?.endDate ?? lease.formValues.leaseEndDate,
  );

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? "Billing rules saved.");
    onClose();
    router.refresh();
  }, [onClose, onSuccess, router, state.message, state.status]);

  return (
    <RecordForm action={action} ariaLabel="Lease billing rules" contentClassName="space-y-4 p-4" onCancel={onClose} pending={pending} saveLabel="Save billing rules" savingLabel="Saving..." state={state}>
      <input name="leaseId" type="hidden" value={lease.id} />
      <input
        name="expectedCurrentBillingRuleId"
        type="hidden"
        value={predecessorRule?.id ?? ""}
      />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

      <div className="border-l-2 border-foreground pl-3">
        <p className="font-medium text-foreground">{lease.tenantName}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {lease.propertyName} / {lease.unitLabel}
        </p>
      </div>
      {predecessorRule ? (
        <p className="text-sm text-muted-foreground">
          Current billing rules: {predecessorRule.effectiveFrom}–{predecessorRule.effectiveTo}.
          {" "}Management fee: {predecessorRule.chargeManagementFeeWhenActive
            ? `${predecessorRule.managementFeeValue}${predecessorRule.managementFeeMode === "percentage" ? "%" : " flat"}`
            : "not charged"}.
        </p>
      ) : null}
      <LeaseBillingRuleFields
        effectiveContext={editableRule?.state === "scheduled"
          ? `Editing scheduled billing rules: ${editableRule.effectiveFrom}–${editableRule.effectiveTo}. These rules apply from ${editableRule.effectiveFrom}; saving is allowed only while the scheduled rule remains unused.`
          : lease.statusValue === "draft"
            ? "Billing setup applies when this draft Lease is activated."
            : "Starts after this month and any already issued months. The start date is confirmed when saved."}
        companyOptions={billingFormConfig?.companyOptions}
        defaults={editableRule}
        fieldErrors={state.fieldErrors}
        operationalTimezone={
          billingFormConfig?.operationalTimezone ??
          editableRule?.rentCalculationTimezone ??
          "UTC"
        }
        organizationName={billingFormConfig?.organizationName ?? "our company"}
        rentSchedule={{
          currency: lease.formValues.monthlyRentCurrency,
          finalMonthRentAmount:
            finalMonthOpeningTerm?.rentAmount ??
            finalLeaseTerm?.rentAmount ??
            lease.formValues.monthlyRentAmount,
          firstMonthRentAmount:
            firstLeaseTerm?.rentAmount ?? lease.formValues.monthlyRentAmount,
          leaseEndDate: finalLeaseTerm?.endDate ?? lease.formValues.leaseEndDate,
          leaseStartDate:
            firstLeaseTerm?.startDate ?? lease.formValues.leaseStartDate,
          monthlyRentAmount: lease.formValues.monthlyRentAmount,
          rentDueDay: lease.formValues.rentDueDay,
        }}
        tenantRecipient={{
          id: lease.formValues.tenantPersonId,
          label: lease.tenantName,
          partyType: billingFormConfig?.companyOptions.some(
            (option) => option.id === lease.formValues.tenantPersonId,
          )
            ? "company"
            : "individual",
        }}
      />
      <p className="text-sm text-muted-foreground">
        To change an issued fee, use Manage lease → Correct management fee.
      </p>
    </RecordForm>
  );
}

function getOpeningTermForMonth(
  terms: LeaseTermContext[],
  billingPeriodEnd: string,
) {
  const billingPeriodStart = `${billingPeriodEnd.slice(0, 7)}-01`;

  return terms
    .filter(
      (term) =>
        term.startDate <= billingPeriodEnd &&
        term.endDate >= billingPeriodStart,
    )
    .reduce<LeaseTermContext | null>((opening, term) => {
      if (opening === null) return term;

      const openingStartsAfterMonth = opening.startDate > billingPeriodStart;
      const termStartsAfterMonth = term.startDate > billingPeriodStart;
      if (openingStartsAfterMonth !== termStartsAfterMonth) {
        return termStartsAfterMonth ? opening : term;
      }

      return term.startDate < opening.startDate ? term : opening;
    }, null);
}

function HistoricalRentCorrectionModal({
  mode,
  candidates,
  currentMonthOnly,
  lease,
  onReviewMoveOut,
  onClose,
  onSuccess,
}: {
  mode: "rent" | "management_fee";
  candidates: HistoricalRentCorrectionCandidate[];
  currentMonthOnly: boolean;
  lease: LeaseSummary;
  onReviewMoveOut?: () => void;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const feeOnly = mode === "management_fee";
  const feeFormKey = useRef<HTMLInputElement>(null);
  const initialCandidate = candidates[0] ?? null;
  const [correctedManagementFeeAmount, setCorrectedManagementFeeAmount] = useState(initialCandidate?.originalManagementFeeAmount?.toFixed(2) ?? "0.00");
  const [invoiceId, setInvoiceId] = useState(initialCandidate?.invoiceId ?? "");
  const [correctedRentAmount, setCorrectedRentAmount] = useState(
    initialCandidate ? initialCandidate.originalRentAmount.toFixed(2) : "",
  );
  const [correctedDueDay, setCorrectedDueDay] = useState(
    initialCandidate ? String(initialCandidate.originalDueDay) : "",
  );
  const [reason, setReason] = useState("");
  const [idempotencyKey] = useState(
    () => `historical-rent:${lease.id}:${crypto.randomUUID()}`,
  );
  const [previewState, previewAction, previewPending] = useActionState(
    previewHistoricalRentCorrectionAction,
    {},
  );
  const [applyState, applyAction, applyPending] = useActionState(
    applyHistoricalRentCorrectionAction,
    {},
  );
  useBlockedAction(feeOnly ? "management_fee" : "rent_correction", applyState);
  const selectedCandidate =
    candidates.find((candidate) => candidate.invoiceId === invoiceId) ?? null;
  const zeroRent = !feeOnly && correctedRentAmount.trim() !== "" && Number(correctedRentAmount) === 0;
  const preview = previewState.preview;
  const previewMatches = previewMatchesInput(preview, {
    correctedManagementFeeAmount: feeOnly ? correctedManagementFeeAmount : undefined,
    correctedDueDay,
    correctedRentAmount,
    invoiceId,
  });
  const validFee = /^\d+(?:\.\d{1,2})?$/.test(correctedManagementFeeAmount) &&
    Number(correctedManagementFeeAmount) < 1000000000000;
  const checkFee = feeOnly && selectedCandidate !== null && validFee &&
    Number(correctedManagementFeeAmount) !== (selectedCandidate.originalManagementFeeAmount ?? 0);

  // A fee check runs automatically after an edit. Count only the restriction
  // shown for the current draft, never a stale preview or an attempted save.
  const observedPreview = useRef(previewState);
  useEffect(() => {
    if (previewPending || observedPreview.current === previewState) return;
    observedPreview.current = previewState;
    if (feeOnly && !checkFee) return;
    const operation = feeOnly ? "management_fee" : "rent_correction";
    if (previewState.status === "error") {
      reportActionFailure(operation, previewState.message, "preview");
    } else if (previewMatches && preview && (!preview.canApply || preview.blockers.length)) {
      reportActionFailure(operation, historicalRentBlockerLabel(preview.blockers[0]?.code ?? "", feeOnly), "preview");
    }
  }, [checkFee, feeOnly, preview, previewMatches, previewPending, previewState]);

  // Check the exact amount in the background. Only the separate Save form
  // posts changes. Keep the reason editable while the check is running.
  useEffect(() => {
    if (!checkFee) return;
    const timer = window.setTimeout(() => {
      const form = feeFormKey.current?.form;
      if (!form) return;
      const data = new FormData(form);
      if (data.get("correctedManagementFeeAmount") !== correctedManagementFeeAmount ||
          data.get("invoiceId") !== invoiceId) return;
      data.delete("reason");
      startTransition(() => previewAction(data));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [checkFee, correctedManagementFeeAmount, invoiceId, previewAction]);

  useEffect(() => {
    if (applyState.status !== "success") return;
    onSuccess(
      applyState.message ??
        "Historical rent corrected. Issued evidence was retained.",
    );
    router.refresh();
  }, [applyState.message, applyState.status, onSuccess, router]);

  const changeCandidate = (nextInvoiceId: string) => {
    const nextCandidate = candidates.find(
      (candidate) => candidate.invoiceId === nextInvoiceId,
    );
    setInvoiceId(nextInvoiceId);
    if (nextCandidate) {
      setCorrectedManagementFeeAmount((nextCandidate.originalManagementFeeAmount ?? 0).toFixed(2));
      setCorrectedRentAmount(nextCandidate.originalRentAmount.toFixed(2));
      setCorrectedDueDay(String(nextCandidate.originalDueDay));
    }
  };

  return (
    <Modal
      onClose={onClose}
      open
      title={
        feeOnly
          ? "Correct management fee"
          : currentMonthOnly
            ? "Edit this month's rent"
            : "Correct historical rent"
      }
    >
      <div className="space-y-5 p-4">
        <div className="border-l-2 border-foreground pl-3">
          <p className="font-medium text-foreground">{lease.tenantName}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {lease.propertyName} / {lease.unitLabel}
          </p>
        </div>

        <p className="text-sm text-muted-foreground">
          {feeOnly
            ? "Only this month’s fee will change. The lease rate stays the same."
            : currentMonthOnly
              ? "Adjust the rent on this month’s invoice."
              : "Adjust the rent or due day for one issued month."}
        </p>

        {candidates.length === 0 ? (
          <div className="border-y border-border py-3 text-sm" role="status">
            {feeOnly
              ? "No eligible issued period is available for management fee correction."
              : currentMonthOnly
                ? "This Lease has no editable rent invoice for the current month."
                : "No eligible issued historical rent period is available for this Lease."}
          </div>
        ) : (
          <GuardedFinancialForm action={previewAction} className="space-y-4" pending={(!feeOnly && previewPending) || applyPending} saved={applyState.status === "success"}>
            <input name="idempotencyKey" ref={feeFormKey} type="hidden" value={idempotencyKey} />
            <label className="grid gap-1.5 text-sm font-medium">
              Issued rent period
              <SelectControl
                ariaLabel="Issued rent period"
                name="invoiceId"
                onValueChange={changeCandidate}
                options={candidates.map((candidate) => ({
                  label: `${formatLeaseMonth(candidate.billingPeriodStart, "long")} · ${candidate.invoiceNumber} · ${candidate.paymentStatus}`,
                  value: candidate.invoiceId,
                }))}
                required
                value={invoiceId}
              />
            </label>
            {selectedCandidate && !feeOnly ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-y border-border py-3 text-sm">
                <span className="text-muted-foreground">Issued rent</span>
                <span className="text-right tabular-nums">
                  {formatCorrectionMoney(
                    selectedCandidate.originalRentAmount,
                    selectedCandidate.currency,
                  )}
                </span>
                <span className="text-muted-foreground">Issued due date</span>
                <span className="text-right">{formatDate(selectedCandidate.originalDueDate)}</span>
                <span className="text-muted-foreground">Settlement recorded</span>
                <span className="text-right tabular-nums">
                  {formatCorrectionMoney(
                    selectedCandidate.settledAmount,
                    selectedCandidate.currency,
                  )}
                </span>
              </div>
            ) : null}
            {feeOnly ? (<>
              <input type="hidden" name="correctedRentAmount" value={correctedRentAmount} />
              <input type="hidden" name="correctedDueDay" value={correctedDueDay} />
              <p className="text-sm text-muted-foreground">Current fee {formatCorrectionMoney(selectedCandidate?.originalManagementFeeAmount ?? 0, selectedCandidate?.currency ?? "USD")}</p>
              <label className="grid gap-1.5 text-sm font-medium">Corrected management fee amount
                <NumberInput min="0" name="correctedManagementFeeAmount" onChange={(event) => setCorrectedManagementFeeAmount(event.target.value)} required value={correctedManagementFeeAmount} />
              </label>
            </>) : <div className={currentMonthOnly ? "grid gap-4" : "grid gap-4 sm:grid-cols-2"}>
              <label className="grid gap-1.5 text-sm font-medium">
                Corrected rent amount
                <NumberInput
                  min="0"
                  name="correctedRentAmount"
                  onChange={(event) => setCorrectedRentAmount(event.target.value)}
                  required
                  value={correctedRentAmount}
                />
              </label>
              {currentMonthOnly ? (
                <input name="correctedDueDay" type="hidden" value={correctedDueDay} />
              ) : <label className="grid gap-1.5 text-sm font-medium">
                Corrected due day
                <NumberInput
                  max="31"
                  min="1"
                  name="correctedDueDay"
                  onChange={(event) => setCorrectedDueDay(event.target.value)}
                  required
                  value={correctedDueDay}
                />
              </label>}
            </div>}
            {zeroRent && selectedCandidate ? <div className="space-y-2 rounded-md border border-border p-3" role="status">
              <p className="text-sm font-medium">No rent due for {formatLeaseMonth(selectedCandidate.billingPeriodStart, "long")}?</p>
              <p className="text-sm text-muted-foreground">{selectedCandidate.settledAmount > 0
                ? "This invoice has a payment. Review the receipt before changing the charge."
                : "If the tenant left, record the move-out date. Then open each unpaid invoice billed after that date and choose Void invoice."}</p>
              <div className="flex gap-2">
                {onReviewMoveOut && selectedCandidate.settledAmount === 0 ? <Button type="button" onClick={onReviewMoveOut} variant="outline">Review move-out</Button> : null}
                <Button asChild variant="outline"><Link href={`/rent-income?invoiceId=${encodeURIComponent(selectedCandidate.invoiceId)}`}>Open invoice</Link></Button>
              </div>
            </div> : null}
            <label className="grid gap-1.5 text-sm font-medium">
              Reason
              <Input
                maxLength={500}
                minLength={8}
                name="reason"
                onChange={(event) => setReason(event.target.value)}
                placeholder={feeOnly ? "Why is the fee changing? (8 characters minimum)" : "Why is this charge changing?"}
                required
                value={reason}
              />
            </label>
            {previewState.message && (!feeOnly || (checkFee && !previewPending && previewState.status === "error")) ? (
              <p
                className={
                  previewState.status === "error"
                    ? "text-sm text-danger"
                    : "text-sm text-muted-foreground"
                }
                role="status"
              >
                {previewState.message}
              </p>
            ) : null}
            {feeOnly ? (
              <div className="flex items-center justify-end gap-2">
                {correctedManagementFeeAmount && !validFee ? (
                  <p className="mr-auto text-sm text-danger" role="alert">Enter a fee of zero or more with up to two decimal places.</p>
                ) : null}
                {!checkFee && validFee ? <p className="mr-auto text-sm text-muted-foreground">Enter a new amount to change this fee.</p> : null}
                {previewPending ? <p className="mr-auto text-sm text-muted-foreground" role="status">Checking fee…</p> : null}
                {(!checkFee || !previewMatches || !preview?.canApply) ? <GuardedCancelButton onClose={onClose} /> : null}
                {checkFee && !previewPending && (previewState.status === "error" || applyState.status === "error") ? (
                  <Button type="submit" variant="outline">Check again</Button>
                ) : null}
              </div>
            ) : <div className="flex justify-end gap-2">
              <GuardedCancelButton onClose={onClose} />
              <Button disabled={previewPending || zeroRent} type="submit" variant="outline">
                {previewPending ? "Checking..." : "Preview correction"}
              </Button>
            </div>}
          </GuardedFinancialForm>
        )}

        {preview && previewMatches && (!feeOnly || checkFee) ? (
          <HistoricalRentCorrectionPreviewPanel
            correctedManagementFeeAmount={feeOnly ? correctedManagementFeeAmount : undefined}
            applyAction={applyAction}
            applyMessage={applyState.message}
            applyPending={applyPending}
            previewPending={previewPending}
            applySaved={applyState.status === "success"}
            correctedDueDay={correctedDueDay}
            correctedRentAmount={correctedRentAmount}
            currentMonthOnly={currentMonthOnly}
            idempotencyKey={idempotencyKey}
            invoiceId={invoiceId}
            onClose={onClose}
            selectedMonth={selectedCandidate ? formatLeaseMonth(selectedCandidate.billingPeriodStart, "long") : ""}
            currency={selectedCandidate?.currency ?? "USD"}
            preview={preview}
            reason={reason}
          />
        ) : preview && !feeOnly ? (
          <p className="text-sm text-warning" role="status">
            The inputs changed after preview. Preview again before applying.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function HistoricalRentCorrectionPreviewPanel({
  correctedManagementFeeAmount,
  applyAction,
  applyMessage,
  applyPending,
  previewPending,
  applySaved,
  correctedDueDay,
  correctedRentAmount,
  currentMonthOnly,
  idempotencyKey,
  invoiceId,
  onClose,
  selectedMonth,
  currency,
  preview,
  reason,
}: {
  correctedManagementFeeAmount?: string;
  applyAction: (formData: FormData) => void;
  applyMessage?: string;
  applyPending: boolean;
  previewPending: boolean;
  applySaved: boolean;
  correctedDueDay: string;
  correctedRentAmount: string;
  currentMonthOnly: boolean;
  idempotencyKey: string;
  invoiceId: string;
  onClose: () => void;
  selectedMonth: string;
  currency: string;
  preview: HistoricalRentCorrectionPreview;
  reason: string;
}) {
  const settledRent =
    (preview.ipsRentSettledAmount ?? 0) +
    (preview.ownerRentSettledAmount ?? 0);
  const correctedRentBalance = Math.max(
    preview.correctedRentAmount - settledRent,
    0,
  );
  return (
    <section className="space-y-3 border-t border-border pt-4" aria-label="Correction preview">
      <h3 className="text-sm font-semibold">{correctedManagementFeeAmount !== undefined ? `${selectedMonth} only` : "Review correction"}</h3>
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-2 text-sm">
        {correctedManagementFeeAmount === undefined ? <>
          <span className="text-muted-foreground">Rent</span>
          <span className="tabular-nums">{preview.originalRentAmount.toFixed(2)}</span>
          <span className="tabular-nums">→ {preview.correctedRentAmount.toFixed(2)}</span>
          <span className="text-muted-foreground">Due date</span>
          <span>{preview.originalDueDate}</span>
          <span>→ {preview.correctedDueDate}</span>
        </> : null}
        <span className="text-muted-foreground">{correctedManagementFeeAmount !== undefined ? "Management fee" : "Management fee change"}</span>
        <span className="tabular-nums">{correctedManagementFeeAmount !== undefined ? (preview.originalManagementFeeAmount ?? 0).toFixed(2) : ""}</span>
        <span className="tabular-nums">{correctedManagementFeeAmount !== undefined ? `→ ${(preview.correctedManagementFeeAmount ?? 0).toFixed(2)}` : preview.managementFeeDelta.toFixed(2)}</span>
        {correctedManagementFeeAmount === undefined ? <>
          <span className="text-muted-foreground">Payments retained</span>
          <span />
          <span className="tabular-nums">{settledRent.toFixed(2)}</span>
          <span className="text-muted-foreground">Rent balance after edit</span>
          <span />
          <span className="tabular-nums">{correctedRentBalance.toFixed(2)}</span>
          <span className="text-muted-foreground">Received above the new rent</span>
          <span />
          <span className="tabular-nums">
            {preview.projectedTenantCreditAmount.toFixed(2)}
          </span>
        </> : null}
      </div>
      {correctedManagementFeeAmount !== undefined && preview.canApply && preview.heldFeeCorrection ? (
        <div className="space-y-1 rounded-md bg-muted p-3 text-sm" role="status">
          <p className="font-semibold">{preview.heldFeeCorrection.ownerBalanceIncrease < 0
            ? `${formatCorrectionMoney(-preview.heldFeeCorrection.ownerBalanceIncrease, currency)} additional deduction from the owner balance.`
            : `${formatCorrectionMoney(preview.heldFeeCorrection.ownerBalanceIncrease, currency)} goes back to the owner balance.`}</p>
          <p className="text-muted-foreground">This adjusts the deduction from {formatDate(preview.heldFeeCorrection.paymentDate)}. {preview.heldFeeCorrection.leftOwed
              ? "If there is not enough owner money on that day, the fee is taken from the next money received, or the owner owes it."
              : "No separate credit is needed."}</p>
        </div>
      ) : null}
      {correctedManagementFeeAmount !== undefined ? (
        <p className="text-xs text-muted-foreground">Tenant rent and receipt stay unchanged.</p>
      ) : <p className="text-xs text-muted-foreground">
        {preview.blockers.length > 0
          ? "This correction cannot be applied. No refund or tenant credit has been recorded."
          : "Collected cash stays unchanged. This correction adjusts rent and management fees while retaining the original receipts and statements."}
      </p>}
      {!preview.canApply || preview.blockers.length > 0 ? (
        <div className="border-l-2 border-danger pl-3">
          <p className="text-sm font-medium text-danger">Cannot apply yet</p>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
            {preview.blockers.map((blocker, index) => (
              <li key={`${blocker.code}-${index}`}>
                {historicalRentBlockerLabel(blocker.code, correctedManagementFeeAmount !== undefined)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <GuardedFinancialForm action={applyAction} className="space-y-3" pending={previewPending || applyPending} saved={applySaved}>
          {correctedManagementFeeAmount !== undefined ? <input name="correctedManagementFeeAmount" type="hidden" value={correctedManagementFeeAmount} /> : null}
          <input name="invoiceId" type="hidden" value={invoiceId} />
          <input
            name="correctedRentAmount"
            type="hidden"
            value={correctedRentAmount}
          />
          <input name="correctedDueDay" type="hidden" value={correctedDueDay} />
          <input name="reason" type="hidden" value={reason} />
          <input name="previewHash" type="hidden" value={preview.previewHash} />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          {applyMessage ? (
            <p className="text-sm text-danger" role="status">
              {applyMessage}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {correctedManagementFeeAmount !== undefined ? <GuardedCancelButton onClose={onClose} /> : null}
            <span className="inline-flex" {...(!previewPending && !applyPending && reason.trim().length < 8
              ? blockedControl(correctedManagementFeeAmount !== undefined ? "management_fee" : "rent_correction", "required_field")
              : {})}>
            <Button disabled={previewPending || applyPending || reason.trim().length < 8} type="submit" variant={correctedManagementFeeAmount !== undefined ? "default" : "destructive"}>
              {applyPending
                ? "Applying..."
                : correctedManagementFeeAmount !== undefined
                  ? "Save fee"
                  : currentMonthOnly
                    ? "Save this month's rent"
                    : "Apply historical correction"}
            </Button>
            </span>
          </div>
        </GuardedFinancialForm>
      )}
    </section>
  );
}

function previewMatchesInput(
  preview: HistoricalRentCorrectionPreview | undefined,
  input: {
    correctedManagementFeeAmount?: string;
    correctedDueDay: string;
    correctedRentAmount: string;
    invoiceId: string;
  },
) {
  return Boolean(
    preview &&
      preview.invoiceId === input.invoiceId &&
      preview.correctedDueDay === Number(input.correctedDueDay) &&
      preview.correctedRentAmount === Number(input.correctedRentAmount) &&
      (input.correctedManagementFeeAmount === undefined ? preview.correctionMode !== "management_fee" : preview.correctionMode === "management_fee" && preview.correctedManagementFeeAmount === Number(input.correctedManagementFeeAmount)),
  );
}

function historicalRentBlockerLabel(code: string, feeOnly = false) {
  if (code === "management_fee_held_insufficient_cash") {
    return "There is not enough owner money left on the deduction date. Check the owner’s payments and expenses.";
  }
  if (code === "management_fee_held_increase") {
    return "The owner already paid this fee. You can lower it here. Ask a finance admin to review an increase.";
  }
  if (code === "management_fee_held_review") {
    return "This fee payment needs a finance review before it can be corrected. Ask a finance admin to review the owner balance.";
  }
  if (code === "management_fee_held_locked") {
    return "The month is locked. Ask a finance admin to review the closed month or owner statement.";
  }
  if (code === "historical_rent_dependent_owner_cash") {
    return "Collected rent has funded another owner charge or distribution. Reverse that dependent transaction through its correction workflow, then preview again.";
  }
  if (code === "historical_rent_owner_roster_changed") {
    return "Owner shares have changed since collection. Resolve the ownership handoff before replaying this period.";
  }
  if (code === "historical_rent_tenant_credit_unsupported") {
    return "The new rent is lower than the money already received. Correct the payment amount first, then change the rent.";
  }
  if (code === "historical_rent_payment_account_unavailable") {
    return "Restore the original payment account or resolve its missing account history, then preview again.";
  }
  if (code === "financial_month_locked") {
    return "Unlock the current financial month before settlement replay.";
  }
  if (code === "historical_rent_owner_close_reopen_required") {
    return "Reopen the affected Owner Close month; prior statements remain immutable.";
  }
  if (code === "owner_invoice_settlement_active") {
    return feeOnly
      ? "This fee payment needs a finance review before it can be corrected. Ask a finance admin to review the owner balance."
      : "Reverse the management-fee owner settlement first.";
  }
  if (code === "historical_rent_owner_custody_changed") {
    return "The direct-rent owner has changed; preserve custody by resolving that handoff first.";
  }
  if (code === "historical_rent_settlement_owner_effect_missing") {
    return "A rent payment on this bill is not shared to the owner yet. Ask a finance admin.";
  }
  return "Resolve the accounting evidence blocker before applying.";
}

function formatCorrectionMoney(amount: number, currency: string) {
  return `${currency} ${amount.toFixed(2)}`;
}

function LeaseTermModal({
  businessDate,
  lease,
  mode,
  onClose,
  onSuccess,
  term,
}: {
  businessDate: string;
  lease: LeaseSummary;
  mode: LeaseTermChange;
  onClose: () => void;
  onSuccess: (message: string) => void;
  term: LeaseTermContext;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    scheduleFutureRentTermAction,
    initialActionState,
  );
  useBlockedAction("lease_billing", state);
  const [idempotencyKey] = useState(
    () => `lease-term:${lease.id}:${mode}:${crypto.randomUUID()}`,
  );
  const [monthToMonth, setMonthToMonth] = useState(false);
  const continuationRule = lease.billingRules.find(rule => rule.effectiveFrom <= term.endDate && rule.effectiveTo === term.endDate);
  const canContinue = mode === "renewal" && term.endDate !== "infinity" && term.endDate < businessDate && term.paymentFrequency === "monthly";
  const defaults = getTermChangeDefaults(mode, term, businessDate);
  const copy =
    mode === "renewal"
      ? {
          endDateLabel: "Renewal end date",
          startDateLabel: "Renewal start date",
          submitLabel: "Renew lease",
          successMessage: "Lease renewal scheduled.",
          title: "Renew lease",
        }
      : {
          endDateLabel: "Term end date",
          startDateLabel: "Effective date",
          submitLabel: "Change rent",
          successMessage: "Rent change saved.",
          title: "Change rent",
        };

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? copy.successMessage);
    router.refresh();
  }, [copy.successMessage, onSuccess, router, state.message, state.status]);

  return (
    <Modal onClose={onClose} open title={copy.title}>
      <RecordForm action={formAction} ariaLabel={copy.title} contentClassName="space-y-5 p-4" onCancel={onClose} pending={pending} saveLabel={copy.submitLabel} savingLabel="Saving..." state={state}>
        <input name="leaseId" type="hidden" value={lease.id} />
        <input name="supersedesTermId" type="hidden" value={term.id} />
        <input name="termChangeMode" type="hidden" value={mode} />
        {mode === "renewal" && !monthToMonth ? <input name="billingRuleId" type="hidden" value={continuationRule?.id ?? ""} /> : null}
        <input name="idempotencyKey" type="hidden" value={idempotencyKey} />


        <div className="border-l-2 border-foreground pl-3">
          <p className="font-medium text-foreground">{lease.tenantName}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {lease.propertyName} / {lease.unitLabel}
          </p>
        </div>

        {canContinue ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="monthToMonth" checked={monthToMonth} onChange={event => setMonthToMonth(event.target.checked)} />Continue month to month with unchanged rent and fees</label> : null}
        {monthToMonth ? <div className="space-y-3 text-sm">
          <p>Continues from {formatCalendarDate(defaults.startDate)} with no fixed end date. Rent remains {term.rentCurrency} {term.rentAmount.toFixed(2)} per month. The due day, collection route and management-fee setup carry forward. Original contract dates and history are kept.</p>
          {continuationRule ? <p>Management fee: {continuationRule.managementFeeValue}{continuationRule.managementFeeMode === "percentage" ? "%" : " USD"}.</p> : <p role="alert">Review the missing billing rule before continuing.</p>}
          <input type="hidden" name="billingRuleId" value={continuationRule?.id ?? ""} />
          <input type="hidden" name="expectedRent" value={term.rentAmount} />
          <input type="hidden" name="expectedFeeMode" value={continuationRule?.managementFeeMode ?? ""} />
          <input type="hidden" name="expectedFeeValue" value={continuationRule?.managementFeeValue ?? ""} />
          <label className="flex items-center gap-2"><input type="checkbox" name="confirmedContinuation" required />I confirm the tenant has stayed continuously and month-to-month continuation is agreed with unchanged rent and fees.</label>
        </div> : <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.startDateLabel}
            <DatePickerField
              ariaLabel={copy.startDateLabel}
              defaultValue={defaults.startDate}
              name="startDate"
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {copy.endDateLabel}
            {term.endDate === "infinity" ? <><span>Month to month</span><input type="hidden" name="endDate" value="infinity" /></> : <DatePickerField
              ariaLabel={copy.endDateLabel}
              defaultValue={defaults.endDate}
              name="endDate"
              required
            />}
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Rent amount
            <NumberInput
              defaultValue={term.rentAmount}
              min="0"
              name="rentAmount"
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Rent due day
            <NumberInput
              defaultValue={term.rentDueDay ?? undefined}
              max="31"
              min="1"
              name="rentDueDay"
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
            Payment frequency
            <SelectControl
              ariaLabel="Payment frequency"
              defaultValue={term.paymentFrequency ?? "monthly"}
              name="paymentFrequency"
              options={[
                { label: "Monthly", value: "monthly" },
                { label: "Quarterly", value: "quarterly" },
                { label: "Semi-annual", value: "semi_annual" },
                { label: "Annual", value: "annual" },
                { label: "One time", value: "one_time" },
              ]}
              required
            />
          </label>
        </div>}

        {mode === "renewal" && !monthToMonth && term.endDate !== "infinity" ? <p className="text-sm text-muted-foreground">This lease ends {formatCalendarDate(term.endDate)}. Start the renewal on that day or on {formatCalendarDate(defaults.startDate)}. If this month&apos;s rent bill covers only part of the month, it becomes a full month at the current rent.</p> : null}
        {mode === "renewal" && !monthToMonth ? <p className="text-sm text-muted-foreground">{continuationRule ? "The collection route, billing recipient and recurring management fees carry forward. One-time proration amounts stay with the earlier period." : "Review the missing billing rule before renewing this lease."}</p> : null}
        {mode !== "renewal" ? <p className="text-sm text-muted-foreground">Choose the first day of the month to change its rent, including the current or a past month within this active term. For an earlier term, use Correct historical rent. Issued rent and the ongoing schedule update together. Previous amounts remain in history.</p> : null}

      </RecordForm>
    </Modal>
  );
}

function getDrawerTitle(drawer: DrawerState) {
  if (drawer.mode === "archive") return "Archive lease";
  if (drawer.mode === "billing") return "Change billing rules";
  if (drawer.mode === "deposit") return "Manage security deposit";
  if (drawer.mode === "deposit_requirement") return "Edit required deposit";
  if (drawer.mode === "restore") return "Restore lease";
  return "Edit draft";
}

function getDrawerDescription(drawer: DrawerState) {
  if (drawer.mode === "archive")
    return "Archive this record without deleting its history.";
  if (drawer.mode === "billing") return undefined;
  if (drawer.mode === "deposit_requirement") return "Update the deposit agreed in the lease.";
  if (drawer.mode === "deposit")
    return "Review the held balance and record deposit changes for this lease.";
  if (drawer.mode === "restore")
    return "Review whether this lease can return to active views.";
  return "Update the draft period, rent, or deposit before activation.";
}

function LeaseTransitionModal({
  lease,
  occupancyId,
  onClose,
  onSuccess,
  transition,
}: {
  lease: LeaseSummary;
  occupancyId: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  transition: LeaseTransition;
}) {
  const { getBusinessDateValue } = useBusinessDate();
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    transitionLeaseLifecycleAction,
    initialActionState,
  );
  useBlockedAction("lease_lifecycle", state);
  const today = getBusinessDateValue();
  const [idempotencyKey] = useState(
    () => `lease-lifecycle:${lease.id}:${transition}:${crypto.randomUUID()}`,
  );
  const copy = getTransitionCopy(transition);

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? copy.successMessage);
    router.refresh();
  }, [copy.successMessage, onSuccess, router, state.message, state.status]);

  return (
    <Modal onClose={onClose} open title={copy.title}>
      <GuardedFinancialForm action={formAction} className="space-y-4 p-4" pending={pending} saved={state.status === "success"}>
        <input name="leaseId" type="hidden" value={lease.id} />
        <input name="expectedStatus" type="hidden" value={lease.statusValue} />
        <input name="expectedOccupancyId" type="hidden" value={occupancyId} />
        <input name="transition" type="hidden" value={transition} />
        <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

        <div className="grid gap-1.5 text-sm font-medium">
          <span>{copy.effectiveDateLabel}</span>
          <DatePickerField
            ariaLabel={copy.effectiveDateLabel}
            defaultValue={today}
            name="effectiveDate"
            required
          />
          <FieldError errors={state.fieldErrors?.effectiveDate} />
        </div>

        {transition === "give_notice" ? (
          <div className="grid gap-1.5 text-sm font-medium">
            <span>Planned move-out date</span>
            <DatePickerField
              ariaLabel="Planned move-out date"
              name="scheduledMoveOutDate"
              required
            />
            <FieldError errors={state.fieldErrors?.scheduledMoveOutDate} />
          </div>
        ) : (
          <input name="scheduledMoveOutDate" type="hidden" value="" />
        )}

        <label className="grid gap-1.5 text-sm font-medium">
          Reason or note
          <textarea
            aria-label="Reason or note"
            className="min-h-24 resize-y rounded-md border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
            name="reason"
            required
          />
          <FieldError errors={state.fieldErrors?.reason} />
        </label>

        {state.status === "error" && state.message ? (
          <p className="text-sm text-danger" role="alert">
            {state.message}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <GuardedCancelButton onClose={onClose} />
          <Button disabled={pending} type="submit">
            {pending ? "Saving..." : copy.submitLabel}
          </Button>
        </div>
      </GuardedFinancialForm>
    </Modal>
  );
}

function ScheduledActivationNotice({
  canCancel,
  lease,
  onSuccess,
}: {
  canCancel: boolean;
  lease: LeaseSummary;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    cancelLeaseActivationAction,
    initialActionState,
  );
  useBlockedAction("lease_lifecycle", state);
  const schedule = lease.activationSchedule;

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? "Scheduled activation cancelled.");
    router.refresh();
  }, [onSuccess, router, state.message, state.status]);

  if (!schedule) return null;
  return (
    <div className="workspace-gutter-x pb-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3">
        <div>
          <p className="text-sm font-medium">
            {schedule.status === "pending"
              ? `Activation scheduled for ${formatDate(schedule.activationDate)}`
              : "Scheduled activation needs attention"}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {schedule.status === "pending"
              ? "The Lease stays Draft until that date."
              : schedule.failureMessage ?? "Review the Lease and activate it again."}
          </p>
        </div>
        {canCancel && schedule.status === "pending" ? (
          <FinancialForm action={action}>
            <input name="leaseId" type="hidden" value={lease.id} />
            <input name="scheduleId" type="hidden" value={schedule.id} />
            <Button disabled={pending} type="submit" variant="outline">
              {pending ? "Cancelling..." : "Cancel scheduled activation"}
            </Button>
          </FinancialForm>
        ) : null}
      </div>
      {state.status === "error" && state.message ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

function LeaseActivationModal({
  businessDate,
  canClose,
  canRenew,
  lease,
  occupancyId,
  onClose,
  onSuccess,
}: {
  businessDate: string;
  canClose: boolean;
  canRenew: boolean;
  lease: LeaseSummary;
  occupancyId: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const today = businessDate;
  const expiredTerm = lease.formValues.leaseEndDate < today;
  const [renewalRent, setRenewalRent] = useState(String(lease.formValues.monthlyRentAmount));
  const [outcome, setOutcome] = useState("staying");
  const [state, formAction, pending] = useActionState(
    outcome === "completed" ? recordCompletedDraftLeaseAction : expiredTerm ? renewAndActivateDraftLeaseAction : scheduleLeaseActivationAction,
    initialActionState,
  );
  useBlockedAction("lease_lifecycle", state);
  const [activationMode, setActivationMode] = useState("today");
  const [idempotencyKey] = useState(
    () => `lease-activation:${lease.id}:${crypto.randomUUID()}`,
  );

  useEffect(() => {
    if (state.status !== "success") return;
    onSuccess(state.message ?? "Lease activation saved.");
    router.refresh();
  }, [onSuccess, router, state.message, state.status]);

  return (
    <Modal onClose={onClose} open title="Activate lease">
      <GuardedFinancialForm action={formAction} className="space-y-5 p-4" pending={pending} saved={state.status === "success"}>
        <input name="expectedTermId" type="hidden" value={lease.terms.find((term) => term.status === "draft")?.id ?? ""} />
        <input name="leaseId" type="hidden" value={lease.id} />
        <input name="expectedStatus" type="hidden" value="draft" />
        <input name="expectedOccupancyId" type="hidden" value={occupancyId} />
        <input name="idempotencyKey" type="hidden" value={idempotencyKey} />


        <div className="border-l-2 border-foreground pl-3">
          <p className="font-medium text-foreground">{lease.tenantName}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {lease.propertyName} / {lease.unitLabel}
          </p>
        </div>

        <label className="grid gap-1.5 text-sm font-medium">
          Tenant situation
          <SelectControl ariaLabel="Tenant situation" value={outcome}
            onValueChange={setOutcome}
            options={[
              { label: "Still staying", value: "staying" },
              ...(canClose ? [{ label: "Already moved out", value: "completed" }] : []),
            ]} />
        </label>
        {outcome === "staying" && lease.formValues.leaseEndDate < today ? (
          <p className="text-sm text-muted-foreground">The recorded term has ended. A renewal is needed before this tenant can be marked as currently staying.</p>
        ) : null}

        {outcome === "staying" && !expiredTerm ? <label className="grid gap-1.5 text-sm font-medium">
          Activation timing
          <SelectControl
            ariaLabel="Activation timing"
            onValueChange={setActivationMode}
            options={[
              { label: "Activate today", value: "today" },
              { label: "Activate on date", value: "scheduled" },
            ]}
            value={activationMode}
          />
        </label> : null}

        {activationMode === "scheduled" || outcome === "completed" || expiredTerm ? (
          <div className="grid gap-1.5 text-sm font-medium">
            <span>{expiredTerm || outcome === "completed" ? "Actual move-in date" : "Activation date"}</span>
            <DatePickerField
              ariaLabel={expiredTerm || outcome === "completed" ? "Actual move-in date" : "Activation date"}
              defaultValue={outcome === "completed" || expiredTerm ? lease.formValues.leaseStartDate : today}
              name="activationDate"
              required
            />
            <FieldError errors={state.fieldErrors?.activationDate} />
          </div>
        ) : (
          <input name="activationDate" type="hidden" value={today} />
        )}

        {outcome === "staying" && expiredTerm && !canRenew ? <p className="text-sm text-muted-foreground">Ask a colleague with permission to change lease terms to confirm the renewal.</p> : null}
        {outcome === "staying" && expiredTerm ? (
          <>
            <div className="grid gap-1.5 text-sm font-medium">
              <span>Renewal end date</span>
              <DatePickerField ariaLabel="Renewal end date" name="renewalEndDate" required />
            </div>
            <label className="grid gap-1.5 text-sm font-medium">
              Renewal rent amount
              <Input name="renewalRentAmount" type="number" min="0.01" step="0.01" required value={renewalRent} onChange={(event) => setRenewalRent(event.target.value)} />
            </label>
            <div className="rounded border border-border p-3 text-sm">
              <p className="font-medium">Renewal preview</p>
              <p>The renewal continues from the day after {lease.endDateLabel}. Rent becomes {lease.formValues.monthlyRentCurrency} {renewalRent} per {lease.formValues.paymentFrequency ?? "monthly"} billing period. The due day and billing setup carry forward. Original rent history is retained.</p>
              <p>Saving creates the renewal schedule and records no payment. Rent charges follow the company billing setup.</p>
            </div>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" required name="confirmRenewal" />
              I confirm the tenant has stayed continuously and this renewal is agreed.
            </label>
          </>
        ) : null}

        {outcome === "completed" ? (
          <>
            <div className="grid gap-1.5 text-sm font-medium">
              <span>Actual move-out date</span>
              <DatePickerField ariaLabel="Actual move-out date" name="moveOutDate" defaultValue={lease.formValues.leaseEndDate} required />
            </div>
            <label className="grid gap-1.5 text-sm font-medium">
              Note
              <Input name="reason" required minLength={8} placeholder="Explain the historical entry" />
            </label>
            <div className="rounded border border-border p-3 text-sm">
              <p className="font-medium">Rent preview</p>
              <p>This saves an ended lease with the actual occupancy dates. It creates no rent charges or payments. Existing financial records remain available for review.</p>
            </div>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" required name="confirmHistory" />
              I confirm the tenant has moved out and these are the actual dates.
            </label>
          </>
        ) : null}

        {state.status === "error" && state.message ? (
          <p className="text-sm text-danger" role="alert">
            {state.message}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <GuardedCancelButton onClose={onClose} />
          <Button disabled={pending || (outcome === "staying" && expiredTerm && !canRenew)} type="submit">
            {pending ? "Saving..." : outcome === "completed" ? "Record ended lease" : expiredTerm ? "Renew and activate" : "Activate lease"}
          </Button>
        </div>
      </GuardedFinancialForm>
    </Modal>
  );
}

function FieldError({ errors }: { errors?: string[] }) {
  return errors?.length ? (
    <span className="text-xs font-normal text-danger">{errors[0]}</span>
  ) : null;
}

function GuardedFinancialForm({
  action,
  children,
  onSubmit,
  pending,
  saved = false,
  ...props
}: ComponentProps<typeof FinancialForm> & { pending: boolean; saved?: boolean }) {
  const formRef = useRef<HTMLFormElement>(null);
  const submitLockedRef = useRef(false);
  useEffect(() => {
    if (!pending) submitLockedRef.current = false;
  }, [pending]);
  const { onChangeCapture, onInput } = useOverlayFormDraftGuard(formRef, pending, saved);
  return <FinancialForm {...props} action={action} onChangeCapture={onChangeCapture} onInput={onInput} ref={formRef}
    onSubmit={(event) => {
      onSubmit?.(event);
      if (event.defaultPrevented || typeof action !== "function") return;
      event.preventDefault();
      if (pending || submitLockedRef.current) return;
      submitLockedRef.current = true;
      const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
      startTransition(() => action(formData));
    }}>
    <fieldset className="contents" disabled={pending}>{children}</fieldset>
  </FinancialForm>;
}

function GuardedCancelButton({ onClose }: { onClose: () => void }) {
  const requestClose = useOverlayCloseRequest(onClose);
  return <Button onClick={requestClose} type="button" variant="ghost">Cancel</Button>;
}

function LeasePaymentReceiptAction({
  canRetry,
  result,
}: {
  canRetry: boolean;
  result: TenantPaymentReceiptResult;
}) {
  const [state, formAction] = useActionState(
    retryTenantReceiptPdfAction,
    initialFinanceActionState,
  );
  useBlockedAction("document", state);
  const href =
    state.status === "success" && state.artifactHref
      ? state.artifactHref
      : result.href;

  if (href) {
    return (
      <a
        className="font-medium text-primary underline-offset-2 hover:underline"
        href={href}
      >
        Download receipt
      </a>
    );
  }

  if (!result.unavailable) return null;
  if (!result.paymentId || !canRetry || result.requiresReview) {
    return <span className="text-muted-foreground">Receipt unavailable</span>;
  }

  return (
    <FinancialForm action={formAction} className="flex flex-wrap items-center gap-2">
      <input name="paymentId" type="hidden" value={result.paymentId} />
      {!state.receiptRequiresReview ? <LeaseReceiptRetrySubmit /> : null}
      {state.status === "error" && state.message ? (
        <span className="text-danger" role="alert">
          {state.message}
        </span>
      ) : null}
    </FinancialForm>
  );
}

function LeaseReceiptRetrySubmit() {
  const { pending } = useFormStatus();

  return (
    <Button disabled={pending} size="sm" type="submit" variant="outline">
      {pending ? "Creating receipt..." : "Create receipt again"}
    </Button>
  );
}

function getTransitionCopy(transition: LeaseTransition) {
  if (transition === "activate") {
    return {
      effectiveDateLabel: "Activation date",
      submitLabel: "Activate lease",
      successMessage: "Lease activated.",
      title: "Activate lease",
    };
  }

  if (transition === "give_notice") {
    return {
      effectiveDateLabel: "Notice date",
      submitLabel: "Record notice",
      successMessage: "Notice recorded.",
      title: "Record notice",
    };
  }

  if (transition === "cancel") {
    return {
      effectiveDateLabel: "Cancellation date",
      submitLabel: "Cancel draft",
      successMessage: "Draft lease cancelled.",
      title: "Cancel draft",
    };
  }

  if (transition === "end") {
    return {
      effectiveDateLabel: "Move-out date",
      submitLabel: "Complete move-out",
      successMessage: "Move-out completed.",
      title: "Complete move-out",
    };
  }

  return {
    effectiveDateLabel: "Termination date",
    submitLabel: "Terminate lease",
    successMessage: "Lease terminated.",
    title: "Terminate lease",
  };
}

function getTermChangeDefaults(mode: LeaseTermChange, term: LeaseTermContext, businessDate: string) {
  if (mode === "renewal" && term.endDate !== "infinity") {
    const startDate = addDaysIso(term.endDate, 1);
    const nextYear = new Date(`${startDate}T00:00:00.000Z`);
    nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);

    return {
      endDate: addDaysIso(nextYear.toISOString().slice(0, 10), -1),
      startDate,
    };
  }

  return {
    endDate: term.endDate === "infinity" ? "" : term.endDate,
    startDate: [term.startDate, `${businessDate.slice(0, 7)}-01`].sort().at(-1)!,
  };
}

function addDaysIso(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
