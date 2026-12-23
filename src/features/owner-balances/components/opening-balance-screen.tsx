"use client";

import { FinancialForm, FinancialReportBoundary, useFinancialFormData } from "@/lib/finance/financial-write-provider";
import { UploadFileInput } from "@/components/ui/upload-file-input";
import Link from "next/link";
import { recordDisplayLabel } from "@/lib/presentation/record-label";
import { useRouter } from "next/navigation";
import {
  useActionState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AuditDetails } from "@/components/ui/audit-details";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { sha256Hex } from "@/features/documents/content-fingerprint";
import {
  reviewOwnerOpeningBalanceAction,
  submitOwnerOpeningBalanceAction,
  submitOwnerOpeningBalanceCorrectionAction,
} from "@/features/owner-balances/actions";
import {
  OWNER_BALANCE_COMPONENTS,
  ownerComponentLabel,
  type OpeningBalanceAuthorityData,
  type OwnerBalanceActionState,
  type OwnerBalanceComponent,
  type OwnerOpeningAuthorityGroup,
  type OwnerOpeningComponentRecord,
  type OwnerOpeningEvidence,
  type OwnerOpeningRequestRecord,
} from "@/features/owner-balances/owner-balance.types";
import { cn } from "@/lib/utils";
import { withReportReturn } from "@/features/reports/report-return";
import { formatExactCents, parseExactMoneyToCents } from "@/features/finance/data/property-cash-events.money";

type Option = { id: string; label: string };
type Carryover = { id: string; label: string; amount: string; fingerprint: string };
const contributionPrefix = "urn:nestory:owner-contribution:";

type OpeningBalanceScreenProps = {
  organizationName?: string;
  actorUserId: string;
  /** Pilot only: a first starting balance of 0.00 needs no second person. */
  canApproveOwnZero?: boolean;
  canReview: boolean;
  canSubmitCorrection: boolean;
  canSubmitInitial: boolean;
  carryovers?: Carryover[];
  data: OpeningBalanceAuthorityData;
  isSuperAdmin: boolean;
  ownerOptions: Option[];
  propertyOptions: Option[];
  selectedMonth: string;
  selectedOwnerPersonId?: string;
  selectedPropertyId?: string;
  returnTo?: string;
};

type OpeningIntent = {
  component: OwnerOpeningComponentRecord;
  group: OwnerOpeningAuthorityGroup;
  mode: "initial" | "correction";
  predecessor: OwnerOpeningRequestRecord | null;
};

type ReviewIntent = {
  decision: "approve" | "reject";
  request: OwnerOpeningRequestRecord;
};

type DetailsIntent = {
  component: OwnerOpeningComponentRecord;
  group: OwnerOpeningAuthorityGroup;
};

type SetupIntent = {
  group: OwnerOpeningAuthorityGroup;
  key: string;
  mode: "existing" | "zero";
};

const actionInitialState: OwnerBalanceActionState | Record<string, never> = {};

function hasCorrectableOpening(group: OwnerOpeningAuthorityGroup, component: OwnerOpeningComponentRecord) {
  const status = component.requests[0]?.status;
  return group.rosterState === "ready" && component.authority.state === "known" &&
    Boolean(component.currentAuthorityEntryId) && status !== "submitted" && status !== "rejected";
}

export function OpeningBalanceScreen(props: OpeningBalanceScreenProps) {
  const organizationName = props.organizationName ?? "the company";
  const [detailsIntent, setDetailsIntent] = useState<DetailsIntent | null>(
    null,
  );
  const [openingIntent, setOpeningIntent] = useState<OpeningIntent | null>(
    null,
  );
  const [reviewIntent, setReviewIntent] = useState<ReviewIntent | null>(null);
  const [setupIntent, setSetupIntent] = useState<SetupIntent | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const statusRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupsForScope(props), [props]);
  const labels = useMemo(
    () => ({
      owners: new Map(
        props.ownerOptions.map((option) => [option.id, option.label]),
      ),
      properties: new Map(
        props.propertyOptions.map((option) => [option.id, option.label]),
      ),
    }),
    [props.ownerOptions, props.propertyOptions],
  );
  const eligibleEvidence = useMemo(
    () => collectEligibleEvidence(props.data, props.selectedPropertyId),
    [props.data, props.selectedPropertyId],
  );
  const blockers = props.data.readiness.filter(
    (row) =>
      !props.selectedPropertyId || row.propertyId === props.selectedPropertyId,
  );
  const carryoverGroup = props.carryovers?.length && groups.length === 1 ? groups[0] : undefined;
  const cashOpening = carryoverGroup?.components.find(component =>
    component.component === "ips_held_owner_cash" && hasCorrectableOpening(carryoverGroup, component));
  const handleSuccess = useCallback((message: string) => {
    setOpeningIntent(null);
    setReviewIntent(null);
    setSetupIntent(null);
    setAnnouncement(message);
  }, []);

  useEffect(() => {
    if (announcement) statusRef.current?.focus();
  }, [announcement]);

  return (
    <section
      aria-labelledby="opening-authority-heading"
      className="bg-background"
    >
      <div className="border-b px-4 py-3 sm:px-6">
        <h2 className="text-base font-semibold" id="opening-authority-heading">
          Owner account starting point
        </h2>
      </div>

      <FinancialReportBoundary expectedGeneration={props.data.financialGeneration}>
      <div
        aria-atomic="true"
        aria-live="polite"
        className={cn(
          "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          announcement
            ? "border-b bg-success-soft px-4 py-3 text-sm font-medium text-success sm:px-6"
            : "sr-only",
        )}
        ref={statusRef}
        role="status"
        tabIndex={-1}
      >
        {announcement}
      </div>

      {blockers.length > 0 ? (
        <div
          aria-live="polite"
          className="border-b bg-warning-soft px-4 py-3 sm:px-6"
        >
          {blockers.map((blocker) => (
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
              key={`${blocker.propertyId}-${blocker.boundaryDate}-${blocker.issueCode}`}
            >
              <strong>Ownership setup required</strong>
              <span className="text-muted-foreground">
                {labels.properties.get(blocker.propertyId) ??
                  "Selected property"}
                : {blocker.ownershipPercentTotal}% assigned.
              </span>
              {props.isSuperAdmin ? (
                <Link
                  className="font-medium text-primary underline-offset-4 hover:underline"
                  href={withReportReturn(`/properties/${blocker.propertyId}#property-ownership`, props.returnTo)}
                >
                  Resolve ownership
                </Link>
              ) : (
                <span className="font-medium [overflow-wrap:anywhere]">
                  Ask a Super Admin to correct the ownership facts.
                </span>
              )}
              <AuditDetails
                entries={[{ label: "Issue code", value: blocker.issueCode }]}
                label="Technical details"
              />
            </div>
          ))}
        </div>
      ) : null}

      {groups.map((group) => (
        <OwnerAccountSetupRow
          canSubmit={props.canSubmitInitial && blockers.length === 0}
          group={group}
          key={`${group.propertyId}-${group.ownerPersonId}`}
          labels={labels}
          onStart={(mode) =>
            setSetupIntent({
              group,
              key: crypto.randomUUID(),
              mode,
            })
          }
        />
      ))}

      {carryoverGroup && cashOpening && props.canSubmitCorrection && blockers.length === 0 ? (
        <div className="border-b px-4 py-3 sm:px-6">
          <Button variant="outline" size="sm" onClick={() => setOpeningIntent({
            group: carryoverGroup, component: cashOpening, mode: "correction", predecessor: null,
          })}>Move a contribution to the starting balance</Button>
        </div>
      ) : null}
      {groups.flatMap(group => group.components.filter(component => component.requests[0]?.status === "submitted").map(component => (
        <div key={`${group.propertyId}:${group.ownerPersonId}:${component.component}`} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 text-sm sm:px-6">
          <div><p className="font-medium [overflow-wrap:anywhere]">{ownerComponentLabel(component.component, organizationName)}</p><p className="text-muted-foreground">Starting balance review pending</p></div>
          <Button size="sm" variant="outline" onClick={() => setDetailsIntent({ group, component })}>Review {ownerComponentLabel(component.component, organizationName)}</Button>
        </div>
      )))}

      <details className="group border-b border-border">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-muted-foreground hover:text-foreground sm:px-6">
          Starting balance history
        </summary>
        <div
          aria-label="Starting balance components"
          className="overflow-x-auto"
          data-slot="opening-authority-components"
          role="region"
          tabIndex={0}
        >
          <table className="w-full min-w-[680px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[34%]" />
              <col className="w-[28%]" />
              <col className="w-[22%]" />
              <col className="w-[16%]" />
            </colgroup>
            <thead className="bg-[var(--table-header-bg)] text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium sm:px-6">
                  Property / owner
                </th>
                <th className="px-3 py-2 font-medium">Component</th>
                <th className="px-3 py-2 font-medium">Balance</th>
                <th className="px-4 py-2 text-right font-medium sm:px-6">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group) =>
                group.components.map((component, index) => (
                  <OpeningRow
                    organizationName={organizationName}
                    component={component}
                    group={group}
                    key={`${group.propertyId}-${group.ownerPersonId}-${component.component}`}
                    labels={labels}
                    onView={(intent) => setDetailsIntent(intent)}
                    showIdentity={index === 0}
                  />
                )),
              )}
            </tbody>
          </table>
          {groups.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-6">
              {blockers.length > 0
                ? "Resolve the ownership details before submitting the starting balance."
                : "No effective property-owner assignments match this month and filter scope."}
            </div>
          ) : null}
        </div>
      </details>

      {detailsIntent ? (
        <OpeningDetailsModal
          organizationName={organizationName}
          actorUserId={props.actorUserId}
          canApproveOwnZero={props.canApproveOwnZero}
          canReview={props.canReview}
          canSubmitCorrection={props.canSubmitCorrection}
          canSubmitInitial={props.canSubmitInitial}
          intent={detailsIntent}
          labels={labels}
          onClose={() => setDetailsIntent(null)}
          onOpen={(intent) => {
            setDetailsIntent(null);
            setOpeningIntent(intent);
          }}
          onReview={(intent) => {
            setDetailsIntent(null);
            setReviewIntent(intent);
          }}
        />
      ) : null}

      {openingIntent ? (
        <OpeningFormModal
          organizationName={organizationName}
          carryovers={openingIntent.mode === "correction" && openingIntent.component.component === "ips_held_owner_cash" ? props.carryovers ?? [] : []}
          eligibleEvidence={eligibleEvidence.filter(
            (evidence) =>
              evidence.propertyId === openingIntent.group.propertyId,
          )}
          intent={openingIntent}
          isSuperAdmin={props.isSuperAdmin}
          onClose={() => setOpeningIntent(null)}
          onSuccess={handleSuccess}
        />
      ) : null}
      {reviewIntent ? (
        <ReviewFormModal
          intent={reviewIntent}
          onClose={() => setReviewIntent(null)}
          onSuccess={handleSuccess}
        />
      ) : null}
      {setupIntent ? (
        <OwnerAccountSetupModal
          canApproveZero={props.canReview && Boolean(props.canApproveOwnZero)}
          organizationName={organizationName}
          intent={setupIntent}
          labels={labels}
          onClose={() => setSetupIntent(null)}
          onSuccess={handleSuccess}
        />
      ) : null}
      </FinancialReportBoundary>
    </section>
  );
}

function OwnerAccountSetupRow({
  canSubmit,
  group,
  labels,
  onStart,
}: {
  canSubmit: boolean;
  group: OwnerOpeningAuthorityGroup;
  labels: { owners: Map<string, string>; properties: Map<string, string> };
  onStart: (mode: SetupIntent["mode"]) => void;
}) {
  const isFresh = group.components.every(
    (component) =>
      component.authority.state === "unknown" &&
      component.requests.length === 0,
  );
  const allKnown = group.components.every(
    (component) => component.authority.state === "known",
  );
  const awaitingReview = group.components.some(
    (component) => component.requests[0]?.status === "submitted",
  );

  return (
    <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="min-w-0">
        <p className="font-medium [overflow-wrap:anywhere]">
          {recordDisplayLabel(labels.properties.get(group.propertyId), "Property unavailable")}
        </p>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {recordDisplayLabel(labels.owners.get(group.ownerPersonId), "Owner unavailable")}
        </p>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {allKnown
            ? "Starting balances recorded"
            : awaitingReview
              ? "Starting balances awaiting review"
              : isFresh
                ? "No starting balance recorded"
                : "Starting balance setup needs attention"}
        </p>
      </div>
      {isFresh && canSubmit ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => onStart("zero")} variant="outline">
            Start at zero
          </Button>
          <Button onClick={() => onStart("existing")}>
            Enter existing balances
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function OwnerAccountSetupModal({
  canApproveZero,
  organizationName,
  intent,
  labels,
  onClose,
  onSuccess,
}: {
  canApproveZero: boolean;
  intent: SetupIntent;
  organizationName: string;
  labels: { owners: Map<string, string>; properties: Map<string, string> };
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const createFinancialFormData = useFinancialFormData();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [sourceReference, setSourceReference] = useState("");
  const [amounts, setAmounts] = useState<Record<OwnerBalanceComponent, string>>(
    {
      ips_due_to_owner: "0.00",
      ips_held_owner_cash: "0.00",
      owner_due_to_ips: "0.00",
      security_deposit_custody: "0.00",
    },
  );
  const isZero = intent.mode === "zero";

  return (
    <Modal
      description={`${recordDisplayLabel(labels.properties.get(intent.group.propertyId), "Property unavailable")} · ${recordDisplayLabel(labels.owners.get(intent.group.ownerPersonId), "Owner unavailable")}`}
      onClose={onClose}
      open
      title={isZero ? "Start owner account at zero" : "Enter existing balances"}
    >
      <FinancialForm
        className="space-y-5 p-4 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          const evidenceReference = isZero
            ? "Owner onboarding zero-balance declaration"
            : sourceReference.trim();
          startTransition(async () => {
            const evidenceSha256 = await sha256Hex(
              new TextEncoder().encode(evidenceReference),
            );
            const requestIds: string[] = [];
            for (const component of OWNER_BALANCE_COMPONENTS) {
              const formData = createFinancialFormData();
              formData.set("amount", isZero ? "0.00" : amounts[component]);
              formData.set("component", component);
              formData.set("currency", intent.group.currency);
              formData.set("effectiveDate", intent.group.effectiveDate);
              formData.set("evidenceSha256", evidenceSha256);
              formData.set(
                "idempotencyKey",
                `owner-opening-bundle:${intent.key}:${component}`,
              );
              formData.set("ownerPersonId", intent.group.ownerPersonId);
              formData.set("propertyId", intent.group.propertyId);
              formData.set(
                "reason",
                isZero
                  ? "New owner account confirmed with no prior balances."
                  : "Existing owner account balances recorded during onboarding.",
              );
              formData.set("resubmissionOfRequestId", "");
              formData.set("sourceReference", evidenceReference);
              formData.set("supportingDocumentId", "");
              const result = await submitOwnerOpeningBalanceAction(
                {},
                formData,
              );
              if (result.status === "error") {
                setError(result.message);
                return;
              }
              requestIds.push(result.requestId);
            }
            if (isZero && canApproveZero) {
              for (const requestId of requestIds) {
                const formData = createFinancialFormData();
                formData.set("decision", "approve");
                formData.set("idempotencyKey", `owner-opening-zero:${requestId}`);
                formData.set("requestId", requestId);
                formData.set("reviewReason", "New owner starts at zero.");
                const result = await reviewOwnerOpeningBalanceAction({}, formData);
                if (result.status === "error") {
                  router.refresh();
                  onSuccess(
                    "Starting balances saved, but not approved yet. Open each one and choose Approve.",
                  );
                  return;
                }
              }
              router.refresh();
              onSuccess("Owner account started at zero.");
              return;
            }
            router.refresh();
            onSuccess("Starting balances submitted for review.");
          });
        }}
      >
        {isZero ? (
          <p className="text-sm leading-6 text-muted-foreground">
            Confirm that this owner account has no prior cash, reimbursements,
            owner debt, or security deposits held. All four starting balances will be
            set to USD 0.00
            {canApproveZero ? "." : " and submitted together for review."}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Enter the balances when {organizationName} began tracking this account.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {OWNER_BALANCE_COMPONENTS.map(component => (
                <Field key={component} label={ownerComponentLabel(component, organizationName)}>
                  <Input
                    inputMode="decimal"
                    onChange={(event) =>
                      setAmounts((current) => ({
                        ...current,
                        [component]: event.target.value,
                      }))
                    }
                    required
                    type="text"
                    value={amounts[component]}
                  />
                </Field>
              ))}
            </div>
            <Field label="Evidence reference">
              <Input
                maxLength={240}
                minLength={3}
                onChange={(event) => setSourceReference(event.target.value)}
                placeholder="For example: migration workbook row 12"
                required
                value={sourceReference}
              />
            </Field>
          </>
        )}

        {error ? (
          <p className="text-sm font-medium text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            disabled={isPending}
            onClick={onClose}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
          <Button disabled={isPending} type="submit">
            {isPending
              ? "Submitting…"
              : isZero
                ? "Confirm zero starting balances"
                : "Submit starting balances"}
          </Button>
        </div>
      </FinancialForm>
    </Modal>
  );
}

function OpeningRow({
  organizationName,
  component,
  group,
  labels,
  onView,
  showIdentity,
}: {
  organizationName: string;
  component: OwnerOpeningComponentRecord;
  group: OwnerOpeningAuthorityGroup;
  labels: { owners: Map<string, string>; properties: Map<string, string> };
  onView: (intent: DetailsIntent) => void;
  showIdentity: boolean;
}) {
  const currentRequest = component.requests[0] ?? null;

  return (
    <tr className="border-b align-middle">
      <td className="px-4 py-3 sm:px-6">
        {showIdentity ? (
          <div>
            <p className="font-medium [overflow-wrap:anywhere]">
              {recordDisplayLabel(labels.properties.get(group.propertyId), "Property unavailable")}
            </p>
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {recordDisplayLabel(labels.owners.get(group.ownerPersonId), "Owner unavailable")}
            </p>
          </div>
        ) : (
          <span className="sr-only">Same property and owner</span>
        )}
      </td>
      <td className="px-3 py-3 font-medium">
        {ownerComponentLabel(component.component, organizationName)}
      </td>
      <td className="px-3 py-3">
        {component.authority.state === "unknown" ? (
          <div className="space-y-1">
            <StatusPill tone="neutral">Unknown</StatusPill>
            {currentRequest ? (
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {capitalize(currentRequest.status)} {currentRequest.requestKind}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-1">
            <p className="font-mono font-semibold tabular-nums">
              {formatUsd(component.authority.amount)}
            </p>
            {component.authority.knownZero ? (
              <StatusPill tone="success">Approved zero</StatusPill>
            ) : (
              <StatusPill tone="success">Approved</StatusPill>
            )}
          </div>
        )}
      </td>
      <td className="px-4 py-3 text-right sm:px-6">
        <Button
          aria-label={`View starting balance details for ${ownerComponentLabel(component.component, organizationName)}`}
          onClick={() => onView({ component, group })}
          size="sm"
          variant="outline"
        >
          View
        </Button>
      </td>
    </tr>
  );
}

function OpeningDetailsModal({
  organizationName,
  actorUserId,
  canApproveOwnZero = false,
  canReview,
  canSubmitCorrection,
  canSubmitInitial,
  intent,
  labels,
  onClose,
  onOpen,
  onReview,
}: {
  organizationName: string;
  actorUserId: string;
  /** Pilot only: a first starting balance of 0.00 needs no second person. */
  canApproveOwnZero?: boolean;
  canReview: boolean;
  canSubmitCorrection: boolean;
  canSubmitInitial: boolean;
  intent: DetailsIntent;
  labels: { owners: Map<string, string>; properties: Map<string, string> };
  onClose: () => void;
  onOpen: (intent: OpeningIntent) => void;
  onReview: (intent: ReviewIntent) => void;
}) {
  const { component, group } = intent;
  const currentRequest = component.requests[0] ?? null;
  const currentRejected =
    currentRequest?.status === "rejected" ? currentRequest : null;
  const currentSubmitted =
    currentRequest?.status === "submitted" ? currentRequest : null;
  const submittedByActor = currentSubmitted?.submittedBy === actorUserId;
  const approvesOwnZero =
    canApproveOwnZero &&
    currentSubmitted?.requestKind === "initial" &&
    Number(currentSubmitted.proposedAmount) === 0;
  const canResubmit =
    group.rosterState === "ready" &&
    currentRejected &&
    ((currentRejected.requestKind === "initial" && canSubmitInitial) ||
      (currentRejected.requestKind === "correction" &&
        canSubmitCorrection &&
        currentRejected.correctionOfEntryId ===
          component.currentAuthorityEntryId));
  const evidence = currentRequest?.evidence ?? null;

  return (
    <Modal
      description={`${recordDisplayLabel(labels.properties.get(group.propertyId), "Property unavailable")} · ${recordDisplayLabel(labels.owners.get(group.ownerPersonId), "Owner unavailable")}`}
      onClose={onClose}
      open
      title="Starting balance details"
    >
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-semibold">
              {ownerComponentLabel(component.component, organizationName)}
            </p>
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {group.effectiveDate} · {group.currency}
            </p>
          </div>
          {currentSubmitted ? (
            <div className="text-right">
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Proposed {currentSubmitted.requestKind === "correction" ? "replacement" : "opening"} balance</p>
              <p className="font-semibold tabular-nums">{formatUsd(currentSubmitted.proposedAmount)}</p>
              <StatusPill tone="neutral">Awaiting review</StatusPill>
              {component.authority.state === "known" ? <p className="mt-1 text-xs text-muted-foreground">Currently approved: {formatUsd(component.authority.amount)}</p> : null}
            </div>
          ) : component.authority.state === "known" ? (
            <div className="text-right">
              <p className="font-mono font-semibold tabular-nums">
                {formatUsd(component.authority.amount)}
              </p>
              <StatusPill tone="success">
                {component.authority.knownZero ? "Approved zero" : "Approved"}
              </StatusPill>
            </div>
          ) : (
            <StatusPill tone="neutral">Unknown</StatusPill>
          )}
        </div>

        <details className="border-y border-border py-3">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
            Request history
          </summary>
          <div className="mt-2 space-y-3 text-sm">
            {component.requests.length === 0 ? (
              <p className="text-muted-foreground">No request</p>
            ) : (
              component.requests.map((request, index) => (
                <div key={request.id}>
                  <p className="font-medium [overflow-wrap:anywhere]">
                    {index === 0 ? "Current — " : "Earlier request — "}
                    {capitalize(request.status)} {request.requestKind}
                  </p>
                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    Submitted {shortDate(request.submittedAt)}
                    {request.reviewedAt
                      ? ` · Reviewed ${shortDate(request.reviewedAt)}`
                      : ""}
                  </p>
                  {request.reviewReason ? (
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {request.reviewReason}
                    </p>
                  ) : null}
                  {request.resubmissionOfRequestId ? (
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      Resubmission of rejected request
                    </p>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </details>

        {currentRequest ? (
          <section className="space-y-2 text-sm">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Evidence
            </h3>
            <p>
              <span className="text-muted-foreground">Ownership:</span>{" "}
              {currentRequest.ownershipPercentSnapshot}%
            </p>
            <p className="font-medium [overflow-wrap:anywhere]">
              {evidence?.fileName ??
                currentRequest.sourceReference ??
                "Document unavailable"}
            </p>
            <AuditDetails
              entries={[
                {
                  label: "Ownership hash",
                  value: currentRequest.ownershipRosterHash,
                },
                {
                  label: "Evidence fingerprint",
                  value: evidence?.contentSha256,
                },
              ]}
            />
          </section>
        ) : null}

        {component.entries.length > 0 ? (
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium">
              Balance entry history ({component.entries.length})
            </summary>
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              {component.entries.map((entry) => (
                <p key={entry.id}>
                  {entry.entryKind === "correction_reversal"
                    ? "Reversal of starting balance"
                    : entry.entryKind === "correction_replacement"
                      ? "Current replacement"
                      : "Starting balance"}{" "}
                  <span className="font-mono tabular-nums">
                    {entry.signedAmount}
                  </span>
                </p>
              ))}
            </div>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Button onClick={onClose} variant="outline">
            Close
          </Button>
          <div className="flex flex-wrap justify-end gap-2">
            {group.rosterState === "ready" &&
            component.authority.state === "unknown" &&
            !currentRequest &&
            canSubmitInitial ? (
              <Button
                onClick={() =>
                  onOpen({
                    component,
                    group,
                    mode: "initial",
                    predecessor: null,
                  })
                }
              >
                Submit starting balance
              </Button>
            ) : null}
            {canSubmitCorrection && hasCorrectableOpening(group, component) ? (
              <Button
                onClick={() =>
                  onOpen({
                    component,
                    group,
                    mode: "correction",
                    predecessor: null,
                  })
                }
                variant="outline"
              >
                Correct starting balance
              </Button>
            ) : null}
            {canResubmit && currentRejected ? (
              <Button
                onClick={() =>
                  onOpen({
                    component,
                    group,
                    mode: currentRejected.requestKind,
                    predecessor: currentRejected,
                  })
                }
                variant="outline"
              >
                Resubmit rejected opening
              </Button>
            ) : null}
            {currentSubmitted ? (
              submittedByActor && !approvesOwnZero ? (
                <span className="self-center text-xs text-muted-foreground">
                  Independent review required
                </span>
              ) : canReview ? (
                <>
                  {submittedByActor ? null : (
                    <Button
                      aria-label="Reject starting balance"
                      onClick={() =>
                        onReview({
                          decision: "reject",
                          request: currentSubmitted,
                        })
                      }
                      variant="outline"
                    >
                      Reject
                    </Button>
                  )}
                  <Button
                    aria-label="Approve starting balance"
                    onClick={() =>
                      onReview({
                        decision: "approve",
                        request: currentSubmitted,
                      })
                    }
                  >
                    Approve
                  </Button>
                </>
              ) : (
                <span className="self-center text-xs text-muted-foreground">
                  Awaiting Super Admin review
                </span>
              )
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function OpeningFormModal({
  organizationName,
  carryovers,
  eligibleEvidence,
  intent,
  isSuperAdmin,
  onClose,
  onSuccess,
}: {
  organizationName: string;
  carryovers: Carryover[];
  eligibleEvidence: Array<OwnerOpeningEvidence & { propertyId: string }>;
  intent: OpeningIntent;
  isSuperAdmin: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const action =
    intent.mode === "initial"
      ? submitOwnerOpeningBalanceAction
      : submitOwnerOpeningBalanceCorrectionAction;
  const [state, formAction, pending] = useActionState(
    action,
    actionInitialState,
  );
  const [evidence, setEvidence] = useState<OwnerOpeningEvidence | null>(
    () => intent.predecessor?.evidence ?? eligibleEvidence[0] ?? null,
  );
  const [localHash, setLocalHash] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [amount, setAmount] = useState(
    intent.predecessor?.proposedAmount ??
      (intent.component.authority.state === "known"
        ? intent.component.authority.amount
        : ""),
  );
  const [reasonValue, setReasonValue] = useState(
    intent.predecessor?.reason ?? "",
  );
  const [sourceReference, setSourceReference] = useState(
    intent.predecessor?.sourceReference ?? "",
  );
  const idempotencyKey = useMemo(
    () => `owner-opening-${intent.mode}-${crypto.randomUUID()}`,
    [intent.mode],
  );

  useEffect(() => {
    if (state.status === "success") {
      router.refresh();
      onSuccess(state.message);
    }
  }, [onSuccess, router, state]);

  const carryover = carryovers.find(item => contributionPrefix + item.id === sourceReference);
  const openingAmount = intent.component.authority.state === "known" ? intent.component.authority.amount : "0.00";
  const evidenceHash = evidence?.contentSha256 ?? (localHash || carryover?.fingerprint);
  return (
    <Modal
      description={`${ownerComponentLabel(intent.component.component, organizationName)} · ${intent.group.effectiveDate}`}
      onClose={onClose}
      open
      title={
        intent.mode === "initial"
          ? "Submit starting balance"
          : "Correct starting balance"
      }
    >
      <div className="space-y-5 p-4 sm:p-6">
        <FinancialForm
          action={(formData) => {
            if (isSuperAdmin && evidenceFile)
              formData.set("evidenceFile", evidenceFile);
            formAction(formData);
          }}
          className="space-y-4"
        >
          {intent.mode === "initial" ? (
            <>
              <Hidden name="component" value={intent.component.component} />
              <Hidden name="currency" value={intent.group.currency} />
              <Hidden name="effectiveDate" value={intent.group.effectiveDate} />
              <Hidden name="ownerPersonId" value={intent.group.ownerPersonId} />
              <Hidden name="propertyId" value={intent.group.propertyId} />
            </>
          ) : (
            <>
              <Hidden
                name="entryId"
                value={
                  intent.component.currentAuthorityEntryId ??
                  intent.predecessor?.correctionOfEntryId ??
                  ""
                }
              />
              <Hidden name="propertyId" value={intent.group.propertyId} />
            </>
          )}
          <Hidden name="evidenceSha256" value={evidenceHash ?? ""} />
          <Hidden name="idempotencyKey" value={idempotencyKey} />
          <Hidden
            name="resubmissionOfRequestId"
            value={intent.predecessor?.id ?? ""}
          />
          <Hidden name="supportingDocumentId" value={evidence?.id ?? ""} />

          {carryovers.length > 0 ? (
            <Field label="Move a contribution to the starting balance">
              <select className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={carryover?.id ?? ""}
                onChange={event => {
                  const selected = carryovers.find(item => item.id === event.target.value);
                  setSourceReference(selected ? contributionPrefix + selected.id : "");
                  setAmount(selected ? formatExactCents(parseExactMoneyToCents(openingAmount) + parseExactMoneyToCents(selected.amount)) : openingAmount);
                  setEvidence(null);
                  setEvidenceFile(null);
                  setLocalHash("");
                }}>
                <option value="">Enter a correction manually</option>
                {carryovers.map(item => <option key={item.id} value={item.id}>{item.label} · USD {item.amount}</option>)}
              </select>
            </Field>
          ) : null}
          <Field
            label={
              intent.mode === "initial"
                ? "Starting balance"
                : "Replacement amount"
            }
          >
            <Input
              inputMode="decimal"
              name={intent.mode === "initial" ? "amount" : "replacementAmount"}
              onChange={(event) => setAmount(event.target.value)}
              readOnly={Boolean(carryover)}
              required
              type="text"
              value={amount}
            />
          </Field>
          <Field label="Reason">
            <Input
              maxLength={500}
              minLength={3}
              name="reason"
              onChange={(event) => setReasonValue(event.target.value)}
              required
              value={reasonValue}
            />
          </Field>
          {!carryover && <><Field label="Existing eligible evidence">
            <select
              aria-label="Existing eligible evidence"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              onChange={(event) => {
                setEvidence(
                  eligibleEvidence.find(
                    (item) => item.id === event.target.value,
                  ) ?? null,
                );
                setEvidenceFile(null);
                setLocalHash("");
              }}
              value={evidence?.id ?? ""}
            >
              <option value="">Use an evidence file or reference</option>
              {eligibleEvidence.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.fileName}
                </option>
              ))}
            </select>
          </Field>
          {isSuperAdmin ? (
            <Field label="Evidence file">
              <UploadFileInput
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={async (event) => {
                  const file = event.target.files?.[0] ?? null;
                  setEvidenceFile(file);
                  if (!file) return;
                  setEvidence(null);
                  setLocalHash(await sha256Hex(await file.arrayBuffer()));
                }}

              />
            </Field>
          ) : null}
          {evidenceFile ? (
            <p className="text-xs font-medium">
              {evidenceFile.name} ready for final submission
            </p>
          ) : null}
          {!evidence ? (
            <details>
              <summary className="w-fit cursor-pointer text-sm font-medium">
                Audit evidence
              </summary>
              <div className="mt-3">
                <Field label="Evidence file fingerprint">
                  <Input
                    maxLength={64}
                    minLength={64}
                    name="sourceSnapshotFingerprint"
                    onChange={(event) => setLocalHash(event.target.value)}
                    readOnly={Boolean(evidenceFile)}
                    value={localHash}
                  />
                </Field>
              </div>
            </details>
          ) : null}
          {evidenceHash ? (
            <AuditDetails
              entries={[{ label: "Evidence fingerprint", value: evidenceHash }]}
            />
          ) : (
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Choose registered evidence, upload a file, or add the audit
              fingerprint.
            </p>
          )}
          </>}
          {carryover ? <><Hidden name="sourceReference" value={sourceReference} />
            <p className="text-sm text-muted-foreground">A second Super Admin will review the selected contribution and your reason. Approval moves USD {carryover.amount} to the starting balance.</p></> : <Field label="Source reference">
            <Input
              maxLength={240}
              minLength={3}
              name="sourceReference"
              onChange={(event) => setSourceReference(event.target.value)}
              value={sourceReference}
            />
          </Field>}

          {state.status === "error" ? (
            <p className="text-sm text-destructive" role="alert">
              {state.message}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button onClick={onClose} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={pending || !evidenceHash} type="submit">
              {pending ? "Submitting…" : "Submit for review"}
            </Button>
          </div>
        </FinancialForm>
      </div>
    </Modal>
  );
}

function ReviewFormModal({
  intent,
  onClose,
  onSuccess,
}: {
  intent: ReviewIntent;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    reviewOwnerOpeningBalanceAction,
    actionInitialState,
  );
  const idempotencyKey = useMemo(
    () => `owner-opening-review-${crypto.randomUUID()}`,
    [],
  );

  useEffect(() => {
    if (state.status === "success") {
      router.refresh();
      onSuccess(state.message);
    }
  }, [onSuccess, router, state]);

  return (
    <Modal
      description="Approval checks the evidence, the owner's share, and that the month is open."
      onClose={onClose}
      open
      title={
        intent.decision === "approve"
          ? "Approve starting balance"
          : "Reject starting balance"
      }
    >
      <FinancialForm action={action} className="space-y-4 p-4 sm:p-6">
        <Hidden name="decision" value={intent.decision} />
        <Hidden name="idempotencyKey" value={idempotencyKey} />
        <Hidden name="requestId" value={intent.request.id} />
        <p className="text-sm">
          {formatUsd(intent.request.proposedAmount)} ·{" "}
          {capitalize(intent.request.requestKind)} request
        </p>
        {intent.request.sourceReference?.startsWith(contributionPrefix) ? <p className="text-sm">Approval moves the linked contribution to opening cash and counts it once.</p> : null}
        <Field label="Review reason">
          <Input
            maxLength={500}
            minLength={3}
            name="reviewReason"
            required={intent.decision === "reject"}
          />
        </Field>
        {state.status === "error" ? (
          <p className="text-sm text-destructive" role="alert">
            {state.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button onClick={onClose} type="button" variant="ghost">
            Cancel
          </Button>
          <Button disabled={pending} type="submit">
            {pending
              ? "Saving…"
              : intent.decision === "approve"
                ? "Approve"
                : "Reject"}
          </Button>
        </div>
      </FinancialForm>
    </Modal>
  );
}

function groupsForScope(props: OpeningBalanceScreenProps) {
  return props.data.groups;
}

function collectEligibleEvidence(
  data: OpeningBalanceAuthorityData,
  selectedPropertyId?: string,
) {
  const byId = new Map<string, OwnerOpeningEvidence & { propertyId: string }>();
  for (const group of data.groups) {
    if (selectedPropertyId && group.propertyId !== selectedPropertyId) continue;
    for (const component of group.components) {
      for (const request of component.requests) {
        const evidence = request.evidence;
        if (
          evidence?.contentSha256 &&
          evidence.archivedAt === null &&
          evidence.hashMatchesRequest &&
          evidence.category === "owner_opening_balance_evidence"
        ) {
          byId.set(evidence.id, { ...evidence, propertyId: group.propertyId });
        }
      }
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.fileName.localeCompare(b.fileName) || a.id.localeCompare(b.id),
  );
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Hidden({ name, value }: { name: string; value: string }) {
  return <input name={name} type="hidden" value={value} />;
}

function StatusPill({
  children,
  tone,
}: {
  children: ReactNode;
  tone: "neutral" | "success";
}) {
  return <Badge tone={tone}>{children}</Badge>;
}

function formatUsd(value: string) {
  return value.startsWith("-") ? `-$${value.slice(1)}` : `$${value}`;
}

function shortDate(value: string) {
  return value.slice(0, 10);
}

function capitalize(value: string) {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
