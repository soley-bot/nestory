import { EvidenceFileField } from "@/features/owner-balances/components/owner-operation-inputs";
import { NotClearList } from "@/features/finance-operations/components/not-clear-list";
import type { NotClearEntry } from "@/features/finance-operations/data/not-clear-entries";
import { FinancialReportBoundary, FinancialReportLink } from "@/lib/finance/financial-write-provider";
import { buildLeaseRecordHref } from "@/features/leases/lease-detail-route";
import { withReportReturn } from "@/features/reports/report-return";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { calculateReportMonthAction } from "@/features/reports/remediation-actions";
import { LockReportMonth, RecheckReport, ReportActionForm, ReportRemediation } from "@/features/reports/components/report-remediation-controls";
import type { ReactNode } from "react";
import { AuditDetails } from "@/components/ui/audit-details";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/select-control";
import { formatDate } from "@/lib/dates/format";
import { PrepareStatementDraft } from "./prepare-statement-draft";
import { PaymentTimingReview } from "@/features/owner-balances/components/payment-timing-review";
import { isCalculationCheck, isEarlierMonthCheck, isEarlierMonthUnsettled, isRentCheck, ownerStatementStep, preparationTask, statementStepTitle, type StatementStep } from "@/features/owner-close/owner-close-preparation";
import {
  closeReportMonthAction,
  publishReportStatementAction,
  correctReportMonthAction,
  reopenReportMonthAction,
  resumeReportStatementAction,
} from "@/features/reports/remediation-actions";
import {
  ownerComponentLabel,
  OWNER_BALANCE_COMPONENTS,
} from "@/features/owner-balances/owner-balance.types";
import type {
  OwnerCloseBlocker,
  OwnerCloseData,
  OwnerCloseLine,
} from "@/features/owner-close/owner-close.types";

type OwnerCloseScreenProps = {
  organizationName?: string;
  unitOptions?: { id: string; label: string }[];
  returnTo?: string;
  periodIsStale?: boolean;
  hasPendingDeductions?: boolean;
  draftPreparation?: boolean;
  canClose: boolean;
  canApplyRetainedDeposit?: boolean;
  canCorrectMoveOut?: boolean;
  canPublish?: boolean;
  canReopen: boolean;
  data: OwnerCloseData;
  /** "Not clear" entries of this property and month, to check before publishing. */
  notClearEntries?: NotClearEntry[];
  monthStart: string;
  ownerPersonId?: string;
  propertyId?: string;
  presentation?: "close" | "statements" | "embedded";
  canLockMonth?: boolean;
  startingBalancesApproved?: boolean;
  openingAuthority?: ReactNode;
  sourceAuthority?: ReactNode;
};

export function OwnerCloseScreen({
  organizationName = "the company", unitOptions = [], returnTo,
  periodIsStale = false,
  hasPendingDeductions,
  draftPreparation,
  canClose,
  canApplyRetainedDeposit = false,
  canCorrectMoveOut = false,
  canPublish = false,
  canReopen,
  data,
  notClearEntries = [],
  monthStart,
  ownerPersonId,
  propertyId,
  presentation = "close",
  canLockMonth = false,
  startingBalancesApproved,
  openingAuthority,
  sourceAuthority,
}: OwnerCloseScreenProps) {
  const hasExactScope = Boolean(propertyId && ownerPersonId);
  const preparingRevision = data.revisions.find(
    (revision) => revision.status === "preparing",
  );
  const closeRevisionNumber = preparingRevision?.revisionNumber ?? 1;
  const step = data.readiness && ownerStatementStep(
    data, periodIsStale, draftPreparation !== undefined, startingBalancesApproved,
  );
  const canReopenClosed = canReopen && data.series && (data.series.state === "closed" || data.series.state === "stale") && step?.kind !== "resume";
  const reopenForm = canReopenClosed ? (
    <ReportActionForm
      action={reopenReportMonthAction}
      successMessage="Month reopened for correction. Rechecking readiness."
      className="grid gap-3 rounded-lg border border-warning/30 bg-warning-soft/50 p-4 md:grid-cols-[1fr_auto]"
    >
      <input name="seriesId" type="hidden" value={data.series!.id} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-reopen-${randomUUID()}`}
      />
      <label className="grid gap-1 text-sm font-medium">
        Reopen reason
        <Input
          className="h-10"
          minLength={3}
          name="reopenReason"
          required
        />
      </label>
      <Button
        className="h-10 self-end px-4"
        type="submit"
        variant="outline"
      >
        Reopen month
      </Button>
    </ReportActionForm>
  ) : null;

  return (
    <section aria-label={presentation === "embedded" ? "Statement preparation" : undefined} aria-labelledby={presentation === "embedded" ? undefined : "owner-close-heading"} className="space-y-4">
      {presentation !== "embedded" && <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold" id="owner-close-heading">
          {presentation === "statements" ? "Official owner statements" : "Close owner month"}
        </h2>
        {presentation === "close" ? (
          <p className="text-sm text-muted-foreground">
            Close the selected owner month only after every balance and source check passes.
          </p>
        ) : null}
      </header>}

      <FinancialReportBoundary expectedGeneration={data.financialGeneration}
        preserveDraft={!!(draftPreparation && hasPendingDeductions)}>
      {!hasExactScope || !step ? (
        <div className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
          Select an exact property and owner assignment to inspect close readiness.
        </div>
      ) : (
        <>
          {presentation !== "embedded" && <SavedStatements data={data} compact={presentation === "statements"} periodIsStale={periodIsStale || step.kind === "changedClosed"} />}

          <NotClearList
            canApplyRetainedDeposit={canApplyRetainedDeposit}
            canCorrectMoveOut={canCorrectMoveOut}
            description="Check each item before publishing. Mark as clear only closes the question."
            entries={notClearEntries}
            title="Check before publishing"
          />
          <ReadinessCard unitOptions={unitOptions} returnTo={returnTo} data={data} step={step} organizationName={organizationName}
            canClose={canClose} canLockMonth={canLockMonth} canPublish={canPublish} draftPreparation={draftPreparation}
            hasPendingDeductions={hasPendingDeductions}
            openingAuthority={openingAuthority} sourceAuthority={sourceAuthority} reopenForm={reopenForm}
            monthStart={monthStart} propertyId={propertyId!} ownerPersonId={ownerPersonId!}>
            {step.kind === "close" && canClose ? (
              <ReportActionForm
                action={closeReportMonthAction}
                successMessage="Owner month closed. Rechecking statement readiness."
                className="grid gap-3 md:grid-cols-[1fr_auto]"
              >
                <input name="currency" type="hidden" value="USD" />
                <input name="monthStart" type="hidden" value={monthStart} />
                <input name="ownerPersonId" type="hidden" value={ownerPersonId} />
                <input name="propertyId" type="hidden" value={propertyId} />
                <input
                  name="idempotencyKey"
                  type="hidden"
                  value={`owner-close-r${closeRevisionNumber}-${randomUUID()}`}
                />
                <label className="grid gap-1 text-sm font-medium">
                  Close reason
                  <Input
                    className="h-10"
                    minLength={3}
                    name="closeReason"
                    required
                  />
                </label>
                <Button
                  className="h-10 self-end px-4"
                  type="submit"
                >
                  Close month
                </Button>
              </ReportActionForm>
            ) : null}
          </ReadinessCard>

          {reopenForm && step.kind !== "changedClosed" ? (
            <ReportRemediation label="Prepare a corrected statement">{reopenForm}</ReportRemediation>
          ) : null}
          {canReopen && preparingRevision ? (
            <ReportRemediation label="Record a correction">
              <CorrectionForm organizationName={organizationName} monthStart={monthStart} revisionId={preparingRevision.id} />
            </ReportRemediation>
          ) : null}

          {data.revisions.length > 0 ? (
            <StatementDisclosure enabled={presentation !== "close"} label="Past versions and details">
              <RevisionHistory data={data} organizationName={organizationName} />
            </StatementDisclosure>
          ) : null}
        </>
      )}
      </FinancialReportBoundary>
    </section>
  );
}

function StatementDisclosure({ children, enabled, label, open = false }: {
  children: ReactNode;
  enabled: boolean;
  label: string;
  open?: boolean;
}) {
  if (!enabled) return children;
  return (
    <details className="border-y border-border" open={open}>
      <summary className="cursor-pointer py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {label}
      </summary>
      <div className="space-y-4 border-t border-border py-4">{children}</div>
    </details>
  );
}

function SavedStatements({ data, compact, periodIsStale }: {
  data: OwnerCloseData;
  compact: boolean;
  periodIsStale: boolean;
}) {
  const publications = data.publications ?? [];
  if (compact && publications.length === 0) return null;
  return (
    <section aria-label={compact ? "Saved statements" : undefined} aria-labelledby={compact ? undefined : "owner-statement-publication-heading"} className="space-y-3">
      {!compact ? (
      <div>
        <h3 className="font-semibold" id="owner-statement-publication-heading">
          Official owner statements
        </h3>
        <p className="text-sm text-muted-foreground">
          Numbered PDF and Excel statements saved from a closed owner month.
        </p>
      </div>
      ) : null}

      {publications.length === 0 ? (compact ? null : (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          No official Owner Statement has been published for this owner month.
        </p>
      )) : (
        <div className="space-y-2">
          {publications.map((publication) => {
            const filesComplete = publication.artifacts.some((artifact) => artifact.format === "pdf") &&
              publication.artifacts.some((artifact) => artifact.format === "xlsx");
            const needsReview = periodIsStale || data.series?.state !== "closed" ||
              data.series?.currentClosedRevisionId !== publication.revisionId;
            const superseded = Boolean(publication.supersededByPublicationId);
            const status = superseded ? "Superseded" : !filesComplete ? "Files incomplete" : needsReview ? "Needs review" : "Current";
            return (
            <article
              className="rounded-2xl border border-border/80 bg-card p-4"
              key={publication.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-sm font-semibold">{publication.statementNumber}</p>
                  <p className="text-xs text-muted-foreground">
                    Revision {publication.revisionNumber} · <time dateTime={publication.generatedAt}>{formatDate(publication.generatedAt)}</time>
                  </p>
                  <AuditDetails
                    className="mt-1"
                    entries={[
                      { label: "Generated at", value: publication.generatedAt },
                      { label: "Content hash", value: publication.contentHash },
                    ]}
                  />
                </div>
                <Badge tone={superseded ? "neutral" : needsReview || !filesComplete ? "warning" : "success"}>
                  {status}
                </Badge>
              </div>
              {!superseded && needsReview ? (
                <p className="mt-2 text-sm text-warning">This month has changed or is being corrected. Review it before sharing.</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {publication.artifacts.map((artifact) => (
                  <FinancialReportLink
                    className="rounded-lg border border-border px-3 py-2 text-sm font-semibold"
                    href={`/api/reports/${artifact.format === "pdf" ? "pdf" : "excel"}?artifactId=${artifact.id}`}
                    key={artifact.id}
                  >
                    Download {artifact.format === "pdf" ? "PDF" : "Excel"}
                  </FinancialReportLink>
                ))}
              </div>
            </article>
            );
          })}
        </div>
      )}

    </section>
  );
}

function PublicationStep({ step, canPublish }: { step: Extract<StatementStep, { kind: "publish" | "resume" }>; canPublish: boolean }) {
  if (!canPublish) return <p>Ask a finance admin to publish this month.</p>;
  if (step.kind === "resume") return (
    <ReportActionForm
      action={resumeReportStatementAction}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-soft/50 p-4"
    >
      <input name="publicationId" type="hidden" value={step.publicationId} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-statement-resume-${step.publicationId}-${randomUUID()}`}
      />
      <p>Finish saving the missing statement file.</p>
      <Button
        className="h-10 px-4"
        type="submit"
      >
        Resume owner statement
      </Button>
    </ReportActionForm>
  );
  return (
    <ReportActionForm
      action={publishReportStatementAction}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/30 bg-success-soft/50 p-4"
    >
      <input name="revisionId" type="hidden" value={step.revisionId} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-statement-${step.revisionId}-${randomUUID()}`}
      />
      <p>Save the numbered PDF and Excel files.</p>
      <Button
        className="h-10 px-4"
        type="submit"
      >
        Publish
      </Button>
    </ReportActionForm>
  );
}

function ReadinessCard({
  children, unitOptions, returnTo,
  step, organizationName, canPublish, draftPreparation, hasPendingDeductions, reopenForm,
  data,
  canClose, canLockMonth, openingAuthority, sourceAuthority, monthStart, propertyId, ownerPersonId,
}: {
  children?: ReactNode;
  unitOptions: { id: string; label: string }[];
  returnTo?: string;
  step: StatementStep;
  organizationName: string;
  canPublish: boolean;
  draftPreparation?: boolean;
  hasPendingDeductions?: boolean;
  reopenForm?: ReactNode;
  data: OwnerCloseData;
  canClose: boolean;
  canLockMonth: boolean;
  openingAuthority?: ReactNode;
  sourceAuthority?: ReactNode;
  monthStart: string;
  propertyId: string;
  ownerPersonId: string;
}) {
  const readiness = data.readiness!;
  const blocker = step.kind === "check" ? step.blocker : null;
  const task = blocker ? preparationTask(blocker.code, monthStart) : null;
  const rentCheck = blocker && isRentCheck(blocker.code);
  const recordHref = withReportReturn(`/balances?${new URLSearchParams({ view: "summary", month: monthStart.slice(0, 7), propertyId, ownerPersonId })}`, returnTo);
  const previousMonth = blocker ? earlierMonthHref(blocker, monthStart, propertyId, ownerPersonId) : undefined;
  const earlierMonthPending = readiness.blockers.some(item => isEarlierMonthUnsettled(item.code));
  const openMonth = !data.series?.currentClosedRevisionId &&
    ![data.series?.state, readiness.seriesState].some(state => state === "closed" || state === "stale");
  const reviewDeductions = openMonth && (step.kind === "prepare" || (blocker && (rentCheck ||
    blocker.code === "source_allocation_incomplete" || isCalculationCheck(blocker.code) || isEarlierMonthCheck(blocker.code))));
  return (
    <article
      className="space-y-3 overflow-hidden rounded-2xl border border-border/80 bg-card p-5"
      data-testid="owner-close-readiness"
    >
      <div>
        {step.kind !== "closed" ? <p className="mb-1 text-sm text-muted-foreground">Next step</p> : null}
        <h3 className="font-semibold">{statementStepTitle(step, monthStart)}</h3>
      </div>

      <div className="space-y-3 text-sm">
        {step.kind === "prepare" && !(draftPreparation && hasPendingDeductions) && (draftPreparation
          ? <PrepareStatementDraft monthStart={monthStart} propertyId={propertyId} ownerPersonId={ownerPersonId} />
          : <p>Ask a finance admin to prepare this draft.</p>)}
        {draftPreparation && hasPendingDeductions && reviewDeductions &&
          <PaymentTimingReview propertyId={propertyId} ownerPersonId={ownerPersonId} monthStart={monthStart}
            earlierMonthPending={earlierMonthPending} offerDraft={step.kind === "prepare"} />}
        {step.kind === "calculateApprovedBalances" && (canClose
          ? <>
              <p>Starting balances are approved. Calculate the month again.</p>
              <CalculateMonthForm again monthStart={monthStart} propertyId={propertyId} ownerPersonId={ownerPersonId} />
            </>
          : <p>Ask a finance admin to calculate this month.</p>)}
        {step.kind === "close" && <>
          <p>Review the balances before closing this month.</p>
          <BalanceBreakdown data={data} organizationName={organizationName} open />
          {children ?? <p>Ask a finance admin to close this month.</p>}
        </>}
        {(step.kind === "publish" || step.kind === "resume") && <PublicationStep step={step} canPublish={canPublish} />}
        {step.kind === "changedClosed" && (reopenForm
          ? <><p>Reopen this month before calculating it again.</p>{reopenForm}</>
          : <p>Ask a finance admin to reopen this month.</p>)}
        {step.kind === "closed" && !data.publicationReadiness?.existingPublicationId &&
          !data.publications.some(item => item.revisionId === data.series?.currentClosedRevisionId && !item.supersededByPublicationId) &&
          <><p>Recheck this month before publishing.</p><RecheckReport /></>}
        {blocker && <>
          {task && !rentCheck && <p className="max-w-prose text-muted-foreground">{task.description}</p>}
          {rentCheck ? (
            <UnitChecks blockers={[...readiness.blockers, ...(data.publicationReadiness?.blockers ?? [])].filter(item => isRentCheck(item.code))} {...{ unitOptions, monthStart, returnTo, recordHref }} />
          ) : blocker.code === "financial_month_not_locked" ? (
            canLockMonth ? <LockReportMonth month={monthStart.slice(0, 7)} /> : <p>Ask a finance admin to lock this month.</p>
          ) : isCalculationCheck(blocker.code) ? (
            canClose ? <CalculateMonthForm again={blocker.code === "owner_balance_period_stale"} monthStart={monthStart} propertyId={propertyId} ownerPersonId={ownerPersonId} /> : <p>Ask a finance admin to calculate this month.</p>
          ) : ["pending_owner_opening_or_correction", "opening_component_unknown"].includes(blocker.code) && openingAuthority ? (
            <ReportRemediation label="Review starting balances">{openingAuthority}</ReportRemediation>
          ) : blocker.code === "source_allocation_incomplete" && sourceAuthority ? (
            <ReportRemediation label="Review unassigned transactions">{sourceAuthority}</ReportRemediation>
          ) : ["owner_balance_period_already_closed", "owner_statement_revision_not_current"].includes(blocker.code) && data.revisions.length ? (
            <Link className="font-medium underline" href="#owner-close-history-heading">View past versions</Link>
          ) : previousMonth ? (
            <Link className="font-medium underline underline-offset-4" href={withReportReturn(previousMonth, returnTo)}>Review earlier month</Link>
          ) : blocker.code === "owner_close_reopen_required" ? null : (
            <>
              {task?.reviewRecords || typeof blocker.unit_id === "string" || typeof blocker.lease_id === "string"
                ? <UnitChecks blockers={[blocker]} {...{ unitOptions, monthStart, returnTo, recordHref }} /> : null}
              <RecheckReport />
            </>
          )}
        </>}
      </div>
      {step.kind !== "close" && <BalanceBreakdown data={data} organizationName={organizationName} />}
      <AuditDetails
        label="Technical details"
        entries={[
          { label: "Series state", value: data.series?.state ?? readiness.seriesState ?? "not started" },
          ...readiness.blockers.flatMap((item, index) => blockerAuditEntries(item).map(entry => ({ ...entry, label: `Check ${index + 1}: ${entry.label}` }))),
          ...(data.publicationReadiness?.blockers ?? []).flatMap((item, index) => blockerAuditEntries(item).map(entry => ({ ...entry, label: `Publication check ${index + 1}: ${entry.label}` }))),
          { label: "Input watermark", value: readiness.inputWatermark },
          { label: "Input hash", value: readiness.inputHash },
        ]}
      />
    </article>
  );
}

function UnitChecks({ blockers, unitOptions, monthStart, returnTo, recordHref }: {
  blockers: OwnerCloseBlocker[]; unitOptions: { id: string; label: string }[]; monthStart: string;
  returnTo?: string; recordHref: string;
}) {
  const byUnit = new Map<string, OwnerCloseBlocker[]>();
  for (const item of blockers) {
    const key = String(item.unit_id ?? item.lease_id ?? item.code);
    const group = byUnit.get(key) ?? [];
    if (!group.some(other => other.lease_id === item.lease_id && other.code === item.code)) group.push(item);
    byUnit.set(key, group);
  }
  return <ul className="space-y-2">{[...byUnit].map(([key, checks]) => <li key={key}>
    <strong>{unitOptions.find(unit => unit.id === key)?.label ?? (checks[0].unit_id ? `Unit ${key}` : "Owner account")}</strong>
    {checks.map((item, index) => {
      const lease = typeof item.lease_id === "string" ? item.lease_id : undefined;
      const unit = typeof item.unit_id === "string" ? item.unit_id : undefined;
      const href = lease ? buildLeaseRecordHref({ leaseId: lease, section: "rent", returnTo })
        : unit ? withReportReturn(`/units/${encodeURIComponent(unit)}/finance`, returnTo) : recordHref;
      return <div key={index}>{isRentCheck(item.code) && <p>{preparationTask(item.code, monthStart).description}</p>}
        <Link className="font-medium underline" href={href}>{lease ? "Review lease rent" : "Review transactions"}</Link>
      </div>;
    })}
  </li>)}</ul>;
}

function BalanceBreakdown({ data, organizationName, open = false }: { data: OwnerCloseData; organizationName: string; open?: boolean }) {
  const readiness = data.readiness!;
  if (readiness.components.length !== 4) return null;
  return (
    <details className="py-3" open={open}>
      <summary className="w-fit cursor-pointer rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">View balance breakdown</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[42rem] text-left text-sm">
          <thead className="bg-[var(--table-header-bg)] text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2" scope="col">Component</th>
              <th className="px-4 py-2 text-right" scope="col">Starting balance</th>
              <th className="px-4 py-2 text-right" scope="col">Activity</th>
              <th className="px-4 py-2 text-right" scope="col">Closing balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {readiness.components.map((component) => (
              <tr key={component.component}>
                <th className="px-4 py-2.5 font-medium" scope="row">{ownerComponentLabel(component.component, organizationName)}</th>
                <td className="px-4 py-2.5 text-right tabular-nums">{formatExactMoney(component.openingAmount)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{formatExactMoney(component.movementAmount)}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatExactMoney(component.closingAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function CalculateMonthForm({ monthStart, propertyId, ownerPersonId, again }: { monthStart: string; propertyId: string; ownerPersonId: string; again: boolean }) {
  return <ReportActionForm action={calculateReportMonthAction} newCommandLabel="Start a new calculation" successMessage="Calculation finished. Rechecking the next step.">
    <input type="hidden" name="propertyId" value={propertyId} />
    <input type="hidden" name="ownerPersonId" value={ownerPersonId} />
    <input type="hidden" name="monthStart" value={monthStart} />
    <input type="hidden" name="currency" value="USD" />
    <input type="hidden" name="idempotencyKey" value={`owner-period-${randomUUID()}`} />
    <Button size="sm" type="submit">{again ? "Calculate month again" : "Calculate month"}</Button>
  </ReportActionForm>;
}

function earlierMonthHref(blocker: OwnerCloseBlocker, monthStart: string, propertyId: string, ownerPersonId: string) {
  if (!isEarlierMonthCheck(blocker.code)) return;
  const previous = new Date(`${monthStart}T00:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  const month = blocker.expected_month_start ?? blocker.month_start ?? previous.toISOString().slice(0, 10);
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month) || month >= monthStart) return;
  const original = new URLSearchParams({ month: monthStart.slice(0, 7), propertyId, ownerPersonId, view: "statements", manage: "1" });
  const target = new URLSearchParams({ month: month.slice(0, 7), propertyId, ownerPersonId, view: "statements", manage: "1", returnTo: `/balances?${original}` });
  return `/balances?${target}`;
}

function CorrectionForm({
  organizationName,
  monthStart,
  revisionId,
}: {
  monthStart: string;
  revisionId: string;
  organizationName: string;
}) {
  return (
    <ReportActionForm
      action={correctReportMonthAction}
      newCommandLabel="Record another correction"
      className="grid gap-3 rounded-2xl border border-border/80 bg-card p-4 md:grid-cols-2 xl:grid-cols-4"
    >
      <input name="revisionId" type="hidden" value={revisionId} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={`owner-close-correction-${randomUUID()}`}
      />
      <div className="md:col-span-2 xl:col-span-4">
        <h3 className="font-semibold">Record close correction</h3>
        <p className="text-sm text-muted-foreground">
          Adds an evidence-backed balance change without editing the prior close.
        </p>
      </div>
      <label className="grid gap-1 text-sm font-medium">
        Component
        <SelectControl
          ariaLabel="Component"
          className="h-10"
          name="component"
          options={OWNER_BALANCE_COMPONENTS.map((component) => ({
            label: ownerComponentLabel(component, organizationName),
            value: component,
          }))}
        />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Effective date
        <Input
          className="h-10"
          defaultValue={monthEnd(monthStart)}
          name="effectiveDate"
          required
          type="date"
        />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Signed correction amount
        <Input
          className="h-10"
          inputMode="decimal"
          name="signedAmount"
          placeholder="-25.00"
          required
        />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Source reference
        <Input className="h-10" minLength={3} name="sourceReference" required />
      </label>
      <label className="grid gap-1 text-sm font-medium md:col-span-2">
        Reason
        <Input className="h-10" minLength={3} name="reason" required />
      </label>
      <EvidenceFileField />
      <Button
        className="h-10 px-4 md:col-span-2 xl:col-span-4"
        type="submit"
        variant="outline"
      >
        Record correction
      </Button>
    </ReportActionForm>
  );
}

function RevisionHistory({ data, organizationName }: { data: OwnerCloseData; organizationName: string }) {
  return (
    <section aria-labelledby="owner-close-history-heading" className="space-y-3">
      <div>
        <h3 className="font-semibold" id="owner-close-history-heading">Past versions</h3>
        <p className="text-sm text-muted-foreground">
          Closed revisions remain unchanged after a reopen or correction.
        </p>
      </div>
      {data.revisions.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
        No close owner month record exists for this scope yet.
        </p>
      ) : data.revisions.map((revision) => (
        <article
          className="overflow-hidden rounded-2xl border border-border/80 bg-card"
          data-testid={`owner-close-revision-${revision.revisionNumber}`}
          key={revision.id}
        >
          <div className="border-b border-border/70 px-4 py-3">
            <h4 className="font-semibold">
              Revision {revision.revisionNumber} - {statusLabel(revision.status)}
            </h4>
            {revision.reopenReason ? (
              <p className="mt-1 text-sm">Reopen reason: {revision.reopenReason}</p>
            ) : null}
            {revision.closeReason ? (
              <p className="mt-1 text-sm">Close reason: {revision.closeReason}</p>
            ) : null}
            <AuditDetails
              className="mt-2"
              entries={[
                { label: "Input hash", value: revision.inputHash ?? "Pending" },
                { label: "Content hash", value: revision.contentHash ?? "Pending" },
              ]}
            />
          </div>
          {revision.lines.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              This preparing revision has not been frozen by close.
            </p>
          ) : (
            <div className="divide-y divide-border/60">
              {revision.lines.map((line) => <FrozenLine organizationName={organizationName} key={line.id} line={line} />)}
            </div>
          )}
        </article>
      ))}
      {data.corrections.length > 0 ? (
        <div className="rounded-2xl border border-border/80 bg-card p-4">
          <h4 className="font-semibold">Recorded corrections</h4>
          <ul className="mt-2 space-y-2 text-sm">
            {data.corrections.map((correction) => (
              <li key={correction.id}>
                <p className="font-medium">
                  {correction.effectiveDate} - {ownerComponentLabel(correction.component, organizationName)} - {formatExactMoney(correction.signedAmount)}
                </p>
                <p>{correction.reason} - {correction.sourceReference}</p>
                <AuditDetails entries={[{ label: "Evidence fingerprint", value: correction.evidenceSha256 }]} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function FrozenLine({ line, organizationName }: { line: OwnerCloseLine; organizationName: string }) {
  return (
    <details className="px-4 py-3">
      <summary className="cursor-pointer list-none">
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span className="font-medium">{line.lineNumber}. {line.description}</span>
          <span className="tabular-nums">{line.businessDate} - {formatExactMoney(line.signedAmount)}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {line.component ? ownerComponentLabel(line.component, organizationName) : "Balance activity"}
        </p>
      </summary>
      <ul className="mt-2 space-y-2 border-l border-border pl-3 text-xs">
        {line.sources.map((source) => (
          <li key={source.id}>
            <p className="font-medium">{sourceTypeLabel(source.sourceType)}</p>
            <AuditDetails
              entries={[
                { label: "Source line", value: source.sourceLineId },
                { label: "Source fingerprint", value: source.sourceFingerprint },
              ]}
            />
          </li>
        ))}
      </ul>
    </details>
  );
}

function blockerAuditEntries(blocker: OwnerCloseBlocker) {
  return Object.entries(blocker).map(([key, value]) => ({
    label: key.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase()),
    value: value && typeof value === "object" ? "Additional structured detail retained" : String(value ?? "None"),
  }));
}

function statusLabel(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function sourceTypeLabel(value: string) {
  const label = value.replaceAll("_", " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function monthEnd(monthStart: string) {
  const date = new Date(`${monthStart}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

function formatExactMoney(value: string) {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction] = unsigned.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}USD ${grouped}.${fraction}`;
}
