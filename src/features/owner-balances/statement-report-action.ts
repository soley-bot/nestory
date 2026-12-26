"use server";

import { isWaitingCost, nameWaitingCosts, type WaitingCost } from "./waiting-costs";
import { requireOwnerBalanceReadContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { getFinancialWriteContext, withFinancialReadContext } from "@/lib/finance/financial-write-context.server";
import { isEarlierMonthUnsettled, ownerStatementStep, preparationTask, startingBalancesApproved, statementStepTitle } from "@/features/owner-close/owner-close-preparation";
import type { OwnerCloseData } from "@/features/owner-close/owner-close.types";
import { readReportSourceById } from "@/features/reports/data/report-source-completeness";
import { getOwnerCloseData } from "@/features/owner-close/data/owner-close";
import { loadOwnerStatementPublication } from "@/features/reports/data/owner-statement-report";
import { ownerSourceTypeLabel, ownerStatementCash, type StatementCashView } from "@/features/reports/data/owner-statement-cash";
import { loadStatementCorrectionSources } from "@/features/reports/data/owner-statement-corrections";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { getOpeningBalanceAuthorityData } from "./data/opening-balances";
import { getOwnerBalanceData } from "./data/owner-balances";
import { isStatementReportEnabled } from "./statement-report-enabled";
import { OWNER_BALANCE_COMPONENTS, type OwnerBalancePeriodRecord, type OwnerBalanceSourceRecord } from "./owner-balance.types";
import type { OwnerStatementLine } from "@/features/reports/data/owner-statement-report";
import { readStatementUnitDetails, type StatementUnit } from "./data/statement-unit-cash";

type StatementScope = { month: string; ownerPersonId: string; propertyId: string; unitId?: string; expectedGeneration?: number };
type StatementReport = {
  cash: StatementCashView;
  unit?: StatementUnit;
  property?: Omit<StatementUnit, "label">;
  unitLabels?: Record<number, string | undefined>;
  statementNumber: string;
  artifacts: { id: string; format: "pdf" | "xlsx" }[];
  stale: boolean;
  published: boolean;
  frozen?: boolean;
};

type Task = { title: string; description?: string; changed: boolean; hasPendingDeductions?: boolean; earlierMonthPending?: boolean; waitingCosts?: WaitingCost[] };
type AccountReport = { statement: StatementReport | null; task?: Task };

export async function readStatementReports(scopes: StatementScope[]) {
  if (!Array.isArray(scopes) || scopes.length > 12) throw new Error("Select at most twelve owner accounts.");
  const context = await requireOwnerBalanceReadContext();
  return withFinancialReadContext(context.organizationId, async () => {
    const results: (AccountReport & { scope: StatementScope; failed: boolean })[] = [];
    // Bound database concurrency while keeping the whole batch in one checked
    // reporting generation, including accounts loaded after the first group.
    for (let index = 0; index < scopes.length; index += 3) {
      results.push(...await Promise.all(scopes.slice(index, index + 3).map(async scope => {
        try { return { scope, ...await readAccountReport(scope, true), failed: false }; }
        catch { return { scope, statement: null, failed: true }; }
      })));
    }
    return results;
  });
}

export async function readStatementReport(input: StatementScope): Promise<StatementReport | null> {
  return (await readAccountReport(input, false)).statement;
}

async function readAccountReport(input: StatementScope, includeTask: boolean): Promise<AccountReport> {
  const context = await requireOwnerBalanceReadContext();
  if (!isStatementReportEnabled(context)) throw new Error("Statement report is not enabled for this workspace.");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) || !uuid.test(input.ownerPersonId) || !uuid.test(input.propertyId)) throw new Error("Invalid statement scope.");
  if (input.unitId !== undefined && (context.organizationId !== PILOT_ORGANIZATION_ID || !uuid.test(input.unitId))) {
    throw new Error("Invalid statement unit.");
  }
  return withFinancialReadContext(context.organizationId, async () => {
    const current = await getFinancialWriteContext(context.organizationId);
    if (current.enforced || input.expectedGeneration !== undefined) {
      if (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration === undefined || input.expectedGeneration < 0 || input.expectedGeneration > 2147483647) throw new Error("Invalid financial session. Reload the page before viewing statements.");
      if (current.generation !== input.expectedGeneration) throw new Error("The financial session changed. Reload the page before viewing statements.");
    }
    const monthStart = input.month + "-01";
    const scope = { currency: "USD" as const, monthStart, ownerPersonId: input.ownerPersonId, propertyId: input.propertyId };
    const close = await getOwnerCloseData(scope);
    const publication = close.publications.filter(item => !item.supersededByPublicationId).sort((a, b) => b.revisionNumber - a.revisionNumber)[0];
    const balance = publication || close.series?.currentClosedRevisionId || close.series?.state === "closed" ? null
      : await getOwnerBalanceData({ ...scope, periodStart: monthStart, periodEnd: monthStart,
          ...(context.organizationId === PILOT_ORGANIZATION_ID ? { completeStatementSources: true } : {}) });
    const statement = await readStatementSnapshot(input, context.organizationId, close, publication, balance);
    if (!includeTask || !close.readiness) return { statement };
    const changed = statement?.stale === true || !!balance?.periods.some(item => item.monthStart === monthStart && item.status === "stale");
    const pilot = context.organizationId === PILOT_ORGANIZATION_ID;
    let step = ownerStatementStep(close, changed, pilot);
    if (step.kind === "check" && step.blocker.code === "opening_component_unknown") {
      const opening = await getOpeningBalanceAuthorityData({ ...scope, effectiveDate: monthStart });
      step = ownerStatementStep(close, changed, pilot, startingBalancesApproved(opening.groups, monthStart, scope.propertyId, scope.ownerPersonId));
    }
    // The names only help staff. A failed read must not hide the statement.
    const waitingCosts = pilot && balance?.queue.some(isWaitingCost)
      ? await nameWaitingCosts(await createSupabaseServerClient(), context.organizationId, input.propertyId, balance.queue).catch(() => [])
      : [];
    return { statement, task: { ...(waitingCosts.length ? { waitingCosts } : {}), title: statementStepTitle(step, monthStart), changed,
      ...(pilot && balance?.queue.some(row => row.sourceType === "owner_invoice_payment" && row.allocationState !== "allocated")
        ? { hasPendingDeductions: true, earlierMonthPending: close.readiness.blockers.some(item => isEarlierMonthUnsettled(item.code)) } : {}),
      description: step.kind === "check" ? preparationTask(step.blocker.code, monthStart).description : undefined } };
  }, `${input.month}-01`);
}

async function readStatementSnapshot(input: StatementScope, organizationId: string, data: OwnerCloseData,
  publication: OwnerCloseData["publications"][number] | undefined, balance: Awaited<ReturnType<typeof getOwnerBalanceData>> | null,
): Promise<StatementReport | null> {
  async function display(model: Parameters<typeof ownerStatementCash>[0], version: 1 | 2 = 2, cutoff?: string) {
    if (organizationId !== PILOT_ORGANIZATION_ID) return { cash: ownerStatementCash(model) };
    const corrections = version !== 2 ? undefined : model.lines.some(line => line.sources.some(source => source.sourceType === "reversal"))
      ? await loadStatementCorrectionSources(await createSupabaseServerClient(), organizationId, input.propertyId, model.lines)
      : new Map();
    const cash = ownerStatementCash(model, corrections);
    const scope = { ...input, organizationId, currency: "USD" as const, monthStart: input.month + "-01",
      presentationVersion: version, lines: model.lines };
    if (input.unitId) return readStatementUnitDetails(await createSupabaseServerClient(), scope, cash, input.unitId, cutoff);
    // Older statements may lack descriptive metadata. Keep their verified
    // property totals and saved files available in the all-units view.
    try {
      const details = await readStatementUnitDetails(await createSupabaseServerClient(), scope, cash);
      return "property" in details ? { cash, property: details.property, unitLabels: details.unitLabels } : { cash };
    }
    catch { return { cash }; }
  }
  const hasPendingSources = Boolean(data.readiness?.blockers.some(blocker => blocker.code === "source_allocation_incomplete" || blocker.code === "earlier_dependent_period_stale"));
  if (!publication) {
    if (data.series?.currentClosedRevisionId || data.series?.state === "closed") {
      if (data.series.state !== "closed" || !data.series.currentClosedRevisionId || data.series.activeRevisionId !== data.series.currentClosedRevisionId) return null;
      const revision = data.revisions.find(item => item.id === data.series?.currentClosedRevisionId && item.status === "closed");
      if (!revision) throw new Error("Closed statement revision is unavailable.");
      const components = OWNER_BALANCE_COMPONENTS.map(component => {
        const opening = revision.lines.filter(line => line.component === component && line.lineKind === "opening");
        const closing = revision.lines.filter(line => line.component === component && line.lineKind === "closing");
        if (opening.length !== 1 || closing.length !== 1) throw new Error("Closed statement balances are incomplete.");
        return { component, openingAmount: opening[0].signedAmount, closingAmount: closing[0].signedAmount };
      });
      return { ...await display({ components, lines: revision.lines }, 2, revision.preparedAt), statementNumber: `Closed revision ${revision.revisionNumber}`, artifacts: [], stale: hasPendingSources, published: false, frozen: true };
    }
    const period = balance?.periods.find(item => item.monthStart === input.month + "-01");
    if (!balance || !period || !["ready", "closed", "stale"].includes(period.status)) return null;
    const oldDraft = period.status === "stale";
    let sources = balance.sources;
    let cutoff: string | undefined;
    if (oldDraft) {
      const original = await lastCalculatedSources(input, organizationId, period, sources);
      if (!original) return null;
      sources = original.sources;
      cutoff = original.cutoff;
    } else if (balance.queue?.some(source => source.allocationState !== "allocated")) return null;
    const lines: OwnerStatementLine[] = sources.flatMap(source => source.movements.map(movement => ({ id: movement.id, lineNumber: 0, businessDate: source.eventDate, component: movement.component, description: ownerSourceTypeLabel(source.sourceType), lineKind: "movement" as const, signedAmount: movement.signedAmount, sourceCount: 1, sources: [{ id: source.allocationSetId, sourceFingerprint: source.sourceFingerprint, sourceId: source.sourceId, sourceLineId: source.sourceLineId, sourceType: source.sourceType }] }))).map((line, index) => ({ ...line, lineNumber: index + 1 }));
    const unitLabels = Object.fromEntries(sources.flatMap(source => source.movements.map(() => source.unitLabel)).map((label, index) => [index + 1, label]));
    return { unitLabels, ...await display({ components: period.components, lines }, 2, cutoff), statementNumber: "Draft", artifacts: [], stale: oldDraft, published: false };
  }
  const client = await createSupabaseServerClient();
  const model = await loadOwnerStatementPublication(client, organizationId, publication.id);
  if (model.organizationId !== organizationId || model.ownerPersonId !== input.ownerPersonId || model.propertyId !== input.propertyId || model.monthStart !== `${input.month}-01`) throw new Error("Statement scope mismatch.");
  const preparedAt = data.revisions?.find(item => item.id === model.revisionId)?.preparedAt ?? model.closedAt;
  return { ...await display(model, model.presentationVersion ?? 1, preparedAt), statementNumber: model.statementNumber,
    artifacts: input.unitId ? [] : model.artifacts.map(item => ({ id: item.id, format: item.format })),
    stale: hasPendingSources || Boolean(data.series && (data.series.state !== "closed" || data.series.currentClosedRevisionId !== publication.revisionId)), published: true };
}

async function lastCalculatedSources(input: StatementScope, organizationId: string, period: OwnerBalancePeriodRecord, sources: OwnerBalanceSourceRecord[]) {
  if (!period.components.length || !period.inputHash) return null;
  const count = period.inputWatermark?.match(/(?:^|;)movements=(\d+)(?:;|$)/)?.[1];
  if (!count) return null;
  const emptyCalculation = period.inputWatermark?.startsWith("sources=0;movements=0;") &&
    period.components.every(item => item.openingAmount === "0.00" && item.closingAmount === "0.00");
  if (emptyCalculation) return null;
  // Only immutable movements present at calculation time belong to the old draft.
  const client = await createSupabaseServerClient();
  const saved = await client.from("owner_balance_periods").select("generated_at")
    .eq("organization_id", organizationId).eq("property_id", input.propertyId).eq("owner_person_id", input.ownerPersonId)
    .eq("currency", "USD").eq("month_start", period.monthStart).eq("id", period.id).eq("input_hash", period.inputHash).maybeSingle();
  if (saved.error) throw new Error("Could not load the last calculation.");
  if (!saved.data) return null;
  const cutoff = saved.data.generated_at;
  const rows = await readReportSourceById("calculated owner transactions", (from, to) =>
    client.from("owner_component_movements").select("id", { count: "exact" })
      .eq("organization_id", organizationId).eq("property_id", input.propertyId).eq("owner_person_id", input.ownerPersonId)
      .eq("currency", "USD").eq("month_start", period.monthStart).lte("created_at", cutoff)
      .order("id").range(from, to));
  if (rows.length !== Number(count)) return null;
  const ids = new Set(rows.map(row => row.id));
  const originalSources = sources.map(source => ({ ...source, movements: source.movements.filter(item => ids.delete(item.id)) }));
  return ids.size ? null : { sources: originalSources, cutoff };
}
