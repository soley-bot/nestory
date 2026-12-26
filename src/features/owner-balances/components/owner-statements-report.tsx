"use client";
import { FinancialReportLink } from "@/lib/finance/financial-write-provider";


import { Fragment, useEffect, useEffectEvent, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, ChevronRight, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MonthPickerField } from "@/components/ui/month-picker-field";
import { SearchableSelectControl } from "@/components/ui/searchable-select-control";
import { SelectControl } from "@/components/ui/select-control";

import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import type { OwnerBalanceData } from "../owner-balance.types";
import { readStatementReport, readStatementReports } from "../statement-report-action";
import { PrepareStatementDraft } from "@/features/owner-close/components/prepare-statement-draft";
import { PaymentTimingReview } from "./payment-timing-review";
import { WaitingCostsNotice } from "./waiting-costs-notice";

// The server reads each group's accounts in parallel and reports failures per
// account. Server Actions from the client run one at a time, so groups load in
// order; small groups keep each call well inside the request time limit.
const STATEMENT_LOAD_GROUP_SIZE = 3;

type Statement = Awaited<ReturnType<typeof readStatementReport>>;
type Account = { ownerPersonId: string; propertyId: string; ownerLabel: string; propertyLabel: string };
const keyOf = (account: Account) => `${account.ownerPersonId}:${account.propertyId}`;
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

type ReportProps = {
  workflow?: ReactNode;
  returnHref?: string;
  data: OwnerBalanceData; month: string; selectedOwnerPersonId?: string; selectedPropertyId?: string;
  enableUnitFilter?: boolean; selectedUnitId?: string; reportType?: string;
  initialStatements?: Record<string, Statement>; invalidationKey?: string; canPrepareDraft?: boolean;
};

function statementDownloads(statement: Statement | undefined, account: Account, month: string, unitId?: string) {
  if (!statement || (statement.stale && (!statement.published || statement.unit)) || statement.unit?.id !== unitId) return [];
  if (statement.unit || (!statement.published && statement.property?.id === account.propertyId)) {
    const scope = { month, ownerPersonId: account.ownerPersonId, propertyId: account.propertyId };
    const path = statement.unit ? "owner-statement-unit" : "owner-statement-property";
    return ["pdf", "xlsx"].map(format => ({ label: format === "pdf" ? "PDF" : "Excel",
      href: `/api/reports/${path}?${new URLSearchParams({ ...scope, ...(statement.unit ? { unitId: statement.unit.id } : {}), format })}` }));
  }
  return statement.artifacts.map(file => ({ label: file.format === "pdf" ? "PDF" : "Excel",
    href: `/api/reports/${file.format === "pdf" ? "pdf" : "excel"}?artifactId=${file.id}` }));
}

export function OwnerStatementsReport({ workflow, returnHref, data, month, selectedOwnerPersonId, selectedPropertyId, selectedUnitId,
  enableUnitFilter = false, initialStatements = {}, reportType = "all", invalidationKey, canPrepareDraft = false }: ReportProps) {
  const router = useRouter();
  const [workflowPending, refreshWorkflow] = useTransition();
  const financialSession = useFinancialWriteContext();
  const [expectedGeneration] = useState(financialSession?.context.generation);
  const sessionBlocked = Boolean(financialSession?.invalid || financialSession?.context.status === "frozen" || financialSession?.context.generation !== expectedGeneration);
  const [propertyId, setPropertyId] = useState(selectedPropertyId ?? "");
  const [filterMonth, setFilterMonth] = useState(month);
  const [unitId, setUnitId] = useState(selectedUnitId ?? "");
  const [ownerId, setOwnerId] = useState(selectedOwnerPersonId ?? "");
  const [view, setView] = useState(reportType);
  const [expanded, setExpanded] = useState(() => new Set<string>(
    selectedOwnerPersonId && selectedPropertyId ? [`${selectedOwnerPersonId}:${selectedPropertyId}`]
      : selectedUnitId ? data.accounts.map(keyOf) : []));
  const [statements, setStatements] = useState<Record<string, Statement>>(initialStatements);
  const [tasks, setTasks] = useState<Record<string, NonNullable<Awaited<ReturnType<typeof readStatementReports>>[number]["task"]>>>({});
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const owners = data.ownerOptions.filter(owner => !propertyId || !owner.propertyIds || owner.propertyIds.includes(propertyId));
  const accounts: Account[] = selectedOwnerPersonId && selectedPropertyId && data.accountTotal > 0 && data.ownerOptions.some(item => item.id === selectedOwnerPersonId) && data.propertyOptions.some(item => item.id === selectedPropertyId) ? [{ ownerPersonId: selectedOwnerPersonId, propertyId: selectedPropertyId, ownerLabel: data.ownerOptions.find(item => item.id === selectedOwnerPersonId)?.label ?? "Owner", propertyLabel: data.propertyOptions.find(item => item.id === selectedPropertyId)?.label ?? "Property" }] : data.accounts;
  const inFlight = useRef(new Set<string>());
  const requestGeneration = useRef(0);
  const source = useRef({ data, month, selectedUnitId, invalidationKey, sessionBlocked });
  async function loadMany(requested: Account[], force = false) {
    if (sessionBlocked) return;
    const pending = requested.filter(account => (force || !(keyOf(account) in statements)) && !inFlight.current.has(keyOf(account)));
    if (!pending.length) return;
    const generation = requestGeneration.current;
    const keys = pending.map(keyOf);
    keys.forEach(key => inFlight.current.add(key));
    setLoading(current => new Set([...current, ...keys]));
    setErrors(current => new Set([...current].filter(key => !keys.includes(key))));
    // "Expand all" opens up to a page of accounts. One server call for all of
    // them could run past the request time limit and fail every account, so
    // load small groups and show each statement as soon as it is ready.
    const groups: Account[][] = [];
    for (let index = 0; index < pending.length; index += STATEMENT_LOAD_GROUP_SIZE) groups.push(pending.slice(index, index + STATEMENT_LOAD_GROUP_SIZE));
    async function loadGroup(group: Account[]) {
      const groupKeys = group.map(keyOf);
      try {
        const results = await readStatementReports(group.map(account => ({ month, ownerPersonId: account.ownerPersonId,
          propertyId: account.propertyId, ...(selectedUnitId ? { unitId: selectedUnitId } : {}),
          ...(expectedGeneration !== undefined ? { expectedGeneration } : {}) })));
        if (generation !== requestGeneration.current) return;
        for (const result of results) {
          const key = `${result.scope.ownerPersonId}:${result.scope.propertyId}`;
          if (result.failed || (result.statement && result.statement.unit?.id !== selectedUnitId)) setErrors(current => new Set(current).add(key));
          else {
            setStatements(current => ({ ...current, [key]: result.statement }));
            if (result.task) setTasks(current => ({ ...current, [key]: result.task! }));
          }
        }
      } catch {
        if (generation === requestGeneration.current) setErrors(current => new Set([...current, ...groupKeys]));
      } finally {
        if (generation === requestGeneration.current) {
          groupKeys.forEach(key => inFlight.current.delete(key));
          setLoading(current => new Set([...current].filter(key => !groupKeys.includes(key))));
        }
      }
    }
    for (const group of groups) {
      if (generation !== requestGeneration.current) break;
      await loadGroup(group);
    }
  }
  const refreshStatements = useEffectEvent(() => {
    // A refreshed server payload or another session can invalidate even an
    // empty result. Hide old totals/exports while checking the open accounts.
    requestGeneration.current += 1;
    inFlight.current.clear();
    setStatements({});
    setTasks({});
    setLoading(new Set());
    setErrors(new Set());
    void loadMany(accounts.filter(account => expanded.has(keyOf(account))), true);
  });
  const loadSelectedAccount = useEffectEvent(() => {
    void loadMany(accounts.filter(account => expanded.has(keyOf(account))));
  });
  useEffect(() => { loadSelectedAccount(); }, []);
  useEffect(() => {
    const previous = source.current;
    source.current = { data, month, selectedUnitId, invalidationKey, sessionBlocked };
    if (previous.data !== data || previous.month !== month || previous.selectedUnitId !== selectedUnitId || previous.invalidationKey !== invalidationKey || previous.sessionBlocked !== sessionBlocked) refreshStatements();
  }, [data, month, selectedUnitId, invalidationKey, sessionBlocked]);
  const refreshOnFocus = useEffectEvent(() => {
    refreshStatements();
    if (workflow) refreshWorkflow(() => router.refresh());
  });
  useEffect(() => {
    const pendingRequests = inFlight.current;
    const recheck = () => {
      if (document.visibilityState === "visible") refreshOnFocus();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      requestGeneration.current += 1;
      pendingRequests.clear();
    };
  }, []);
  async function load(account: Account) {
    await loadMany([account]);
  }
  function toggle(account: Account) {
    const key = keyOf(account);
    setExpanded(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
    void load(account);
  }
  const pageHref = (page: number) => `/balances?${new URLSearchParams({ view: "statements", month, propertyId: selectedPropertyId ?? "", ownerPersonId: selectedOwnerPersonId ?? "", ...(selectedUnitId ? { unitId: selectedUnitId } : {}), reportType: view, page: String(page) })}`;
  const units = (data.unitOptions ?? []).filter(unit => !propertyId || unit.propertyId === propertyId);
  const pendingFilters = filterMonth !== month || unitId !== (selectedUnitId ?? "") ||
    propertyId !== (selectedPropertyId ?? "") || ownerId !== (selectedOwnerPersonId ?? "");
  function accountChanged(account: Account) {
    return tasks[keyOf(account)]?.changed || data.accounts.find(item => keyOf(item) === keyOf(account))?.periodStatus === "stale" ||
      (selectedPropertyId === account.propertyId && selectedOwnerPersonId === account.ownerPersonId &&
        data.periods.some(period => period.monthStart === month + "-01" && period.status === "stale"));
  }
  function accountDownloads(account: Account) {
    const statement = statements[keyOf(account)];
    if (pendingFilters || (accountChanged(account) && (!statement?.published || statement.unit))) return [];
    return statementDownloads(statement, account, month, selectedUnitId);
  }
  const downloads = accounts.length < 2 || pendingFilters ? [] : accounts.filter(account => expanded.has(keyOf(account))).flatMap(account =>
    accountDownloads(account).map(file => ({ ...file,
      name: [account.ownerLabel, statements[keyOf(account)]?.unit?.label ?? account.propertyLabel, file.label].join(" · ") })));
  const reconnecting = financialSession?.temporarilyUnavailable && expectedGeneration !== undefined &&
    financialSession.context.generation === expectedGeneration && financialSession.context.status === "open";
  if (sessionBlocked && !reconnecting) return <section aria-label="Owner statements report" className="workspace-gutter-x py-6"><p role="alert">Reload the page to verify the current financial session before viewing statements or saved files.</p><Button variant="outline" onClick={() => window.location.reload()}>Reload page</Button></section>;
  return <section className="w-full pb-6" aria-label="Owner statements report" hidden={reconnecting} inert={reconnecting}>
    <header className="workspace-gutter-x flex min-h-12 items-center gap-3 border-b py-2">
      <Link href="/reports" className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowLeft className="size-4" />All reports</Link>
      <h1 className="text-sm font-semibold">Owner statement</h1>
      <div className="ml-auto flex items-center gap-2">{downloads.length > 0 && <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Download className="size-4" />Export</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-[440px]">{downloads.map(file =>
          <DropdownMenuItem asChild key={file.href}><FinancialReportLink href={file.href}>{file.name}</FinancialReportLink></DropdownMenuItem>)}
        </DropdownMenuContent></DropdownMenu>}<Button size="sm" variant="outline" onClick={()=>window.location.reload()}>Refresh</Button></div>
    </header>
    <form method="get" className={`workspace-gutter-x flex flex-wrap items-center gap-2 border-b bg-blue-50/20 py-2 ${enableUnitFilter
      ? "lg:grid lg:grid-cols-[minmax(116px,.9fr)_minmax(100px,1.2fr)_minmax(90px,1.2fr)_minmax(90px,1fr)_minmax(66px,.6fr)_auto_auto] lg:[&>button[aria-label]]:w-full" : ""}`}>
      <input type="hidden" name="view" value="statements" />
      <MonthPickerField ariaLabel="Statement month" name="month" defaultValue={month} onValueChange={setFilterMonth} className="h-8 w-[180px] rounded-full text-sm" />
      <SearchableSelectControl ariaLabel="Statement property" name="propertyId" value={propertyId} onValueChange={value => { setPropertyId(value); setOwnerId(""); setUnitId(""); }} options={[{value:"",label:"All properties"}, ...data.propertyOptions.map(item=>({value:item.id,label:item.label}))]} contentClassName="w-[440px]" wrapOptions className="h-8 min-h-8 w-[210px] max-w-full rounded-full" />
      {enableUnitFilter && <SearchableSelectControl ariaLabel="Statement unit" name="unitId" value={unitId}
        onValueChange={id => {
          setUnitId(id);
          const unit = units.find(item => item.id === id);
          if (unit && unit.propertyId !== propertyId) { setPropertyId(unit.propertyId); setOwnerId(""); }
        }}
        options={[{ value: "", label: "All units" }, ...units.map(unit => ({ value: unit.id, label: unit.label,
          description: propertyId ? undefined : data.propertyOptions.find(item => item.id === unit.propertyId)?.label }))]}
        contentClassName="w-[380px]" wrapOptions className="h-8 min-h-8 w-[198px] max-w-full rounded-full" />}
      <SearchableSelectControl ariaLabel="Statement owner" name="ownerPersonId" value={ownerId} onValueChange={setOwnerId} options={[{value:"",label:"All owners"}, ...owners.map(item=>({value:item.id,label:item.label}))]} contentClassName="w-[440px]" wrapOptions className="h-8 min-h-8 w-[220px] max-w-full rounded-full" />
      <SelectControl ariaLabel="Report type" name="reportType" value={view} onValueChange={setView} options={[{value:"all",label:"All"},{value:"summary",label:"Summary"},{value:"detail",label:"Detailed"}]} className="h-8 w-28 rounded-full" />
      <Button type="submit" size="sm" className="h-8 rounded-full">Apply</Button><span className="ml-auto rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs text-blue-700">Cash</span>
    </form>
    <div className="workspace-gutter-x">
      <div className="flex items-center gap-3 py-3 text-xs text-muted-foreground"><span>{data.accountTotal} owner {data.accountTotal === 1 ? "account" : "accounts"}</span>{accounts.length > 1 && <div className="ml-auto flex gap-2"><Button variant="ghost" size="sm" className="h-7 text-xs" onClick={async()=>{setExpanded(new Set(accounts.map(keyOf))); await loadMany(accounts);}}>Expand all</Button><Button variant="ghost" size="sm" className="h-7 text-xs" onClick={()=>setExpanded(new Set())}>Collapse all</Button></div>}</div>
      <div className="space-y-3">{accounts.map(account=>{
        const key=keyOf(account); const statement=statements[key]; const open=expanded.has(key);
        const files = accountDownloads(account);
        const periodIsStale = accountChanged(account);
        const loaded = key in statements && !loading.has(key) && !errors.has(key) && !pendingFilters;
        const offerDraft = loaded && !statement && canPrepareDraft && !periodIsStale && !workflow && (!tasks[key] || tasks[key].title === "Prepare draft");
        const back = returnHref ?? pageHref(data.accountPage);
        const manageHref = `/balances?${new URLSearchParams({ view: "statements", manage: "1", month,
          ownerPersonId: account.ownerPersonId, propertyId: account.propertyId, ...(selectedUnitId ? { unitId: selectedUnitId } : {}), returnTo: back })}`;
        const needsTask = loaded && (!statement || statement.stale);
        const showReason = needsTask && !statement && (periodIsStale || !!tasks[key] || !!workflow);
        const actionText = needsTask && tasks[key] ? tasks[key].title : periodIsStale ? "Calculate month again" : "Manage statement";
        return <section key={key} className="overflow-hidden rounded-md border border-border" aria-label={`${account.ownerLabel} statement`}>
          <button type="button" aria-expanded={open} aria-controls={`statement-${key}`} onClick={()=>toggle(account)} className="flex w-full items-center gap-2 bg-muted/40 px-3 py-3 text-left text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{open?<ChevronDown className="size-3"/>:<ChevronRight className="size-3"/>}<span>{account.propertyLabel} | {account.ownerLabel}</span><span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">{formatLeaseMonth(`${month}-01`, "long")}</span></button>
          <div id={`statement-${key}`} hidden={!open} className="space-y-3 p-3">
            {loaded && tasks[key]?.waitingCosts ? <WaitingCostsNotice costs={tasks[key].waitingCosts}>
              {canPrepareDraft && tasks[key].title === "Prepare draft"
                ? <p>Click Prepare draft below to add {tasks[key].waitingCosts.length === 1 ? "it" : "them"}.</p> : null}
            </WaitingCostsNotice> : null}
            {showReason && <div><h3 className="font-semibold">This month is not ready yet</h3>
              {periodIsStale ? <p>New transactions were added after this month was calculated.</p>
                : !workflow && tasks[key]?.description ? <p>{tasks[key].description}</p> : null}</div>}
            {workflow && <div hidden={pendingFilters || errors.has(key)} aria-busy={workflowPending || loading.has(key)}>{workflow}</div>}
            {(loading.has(key) || (!(key in statements) && !errors.has(key)))?<p role="status" className="text-sm text-muted-foreground">Loading statement…</p>:errors.has(key)?<div role="alert" className="text-sm">{selectedUnitId ? "The unit statement could not be verified." : "Unable to load this statement."} <Button variant="link" onClick={()=>void load(account)}>Retry</Button></div>:statement?<>
              <div className="flex flex-wrap items-center gap-3 text-xs"><span className="text-muted-foreground">{statement.unit ? `Unit view · ${statement.unit.label}` : statement.published ? "Published" : "Draft preview"} · {statement.statementNumber}{statement.stale?" · Account has newer activity":""}</span>
                {files.length === 1 ? (
                  <FinancialReportLink className="ml-auto font-medium underline underline-offset-4" href={files[0].href} title={statement.statementNumber}>
                    {files[0].label}
                  </FinancialReportLink>
                ) : files.length > 1 ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button className="ml-auto" size="sm" variant="outline" aria-label={`Export ${statement.statementNumber}`}>Export</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">{files.map(file =>
                      <DropdownMenuItem asChild key={file.href}><FinancialReportLink href={file.href}>{file.label}</FinancialReportLink></DropdownMenuItem>
                    )}</DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
              {!statement.published && (statement.stale || periodIsStale) && <p role="status" className="rounded-md border p-3">This month changed. The numbers below are old. Update the month to see new numbers.</p>}
              {statement.published && (statement.stale || periodIsStale) ? <p role="status" className="text-sm text-muted-foreground">The saved files show this month before it changed.</p> : null}
              <StatementTables statement={statement} property={account.propertyLabel} view={view} month={month}/>
            </>:offerDraft && selectedUnitId ? (
              <PrepareStatementDraft propertyId={account.propertyId} ownerPersonId={account.ownerPersonId} monthStart={`${month}-01`} />
            ):loaded && !showReason && !workflow ? <p className="py-3 text-sm text-muted-foreground">No draft is available for this month.</p> : null}
            {/* Keep an unsaved correction mounted while focus refreshes the statement. */}
            {!workflow && canPrepareDraft && !statement?.published && !selectedUnitId &&
              <div hidden={!loaded}>
                <PaymentTimingReview available={!!tasks[key]?.hasPendingDeductions} offerDraft={offerDraft}
                  earlierMonthPending={tasks[key]?.earlierMonthPending}
                  propertyId={account.propertyId} ownerPersonId={account.ownerPersonId} monthStart={`${month}-01`} />
              </div>}
            {loaded && !offerDraft && !workflow ? <div className="flex justify-end"><Link href={manageHref} className="text-sm font-medium underline underline-offset-4">{actionText}</Link></div> : null}
          </div>
        </section>;
      })}</div>
      {!accounts.length?<p className="py-8 text-sm text-muted-foreground">No owner accounts match these filters.</p>:null}
      {data.accountPageCount>1?<nav aria-label="Statement pages" className="flex justify-end gap-4 py-4 text-sm">{data.accountPage>1?<Link href={pageHref(data.accountPage-1)}>Previous</Link>:null}<span>Page {data.accountPage} of {data.accountPageCount}</span>{data.accountPage<data.accountPageCount?<Link href={pageHref(data.accountPage+1)}>Next</Link>:null}</nav>:null}
    </div>
  </section>;
}

export function StatementTables({statement,property,view,month}:{statement:NonNullable<Statement>;property:string;view:string;month:string}) {
  const cash=statement.cash;
  const [closed, setClosed] = useState<Set<string>>(new Set());
  // The real category and description of each row, for one unit or the whole property.
  const rowDetail = (lineNumber: number) => (statement.unit ?? statement.property)?.details?.[lineNumber];
  const groups = [{label:"Cash received", total:cash.cashInCents, field:"cashInCents" as const, sign:1}, {label:"Cash paid", total:-cash.cashOutCents, field:"cashOutCents" as const, sign:-1}].map(group=>{
    const categories=new Map<string,number>();
    for (const row of cash.transactions) {
      if (!row[group.field]) continue;
      const category = rowDetail(row.lineNumber)?.category || row.type;
      categories.set(category, (categories.get(category) ?? 0) + row[group.field] * group.sign);
    }
    return {...group,categories};
  });
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  const amount=(value:number)=> <span className={value<0?"text-danger":""}>{money(value)}</span>;
  const scope = statement.unit?.label ?? property;
  const showUnit = !statement.unit || cash.transactions.some(row =>
    statement.unitLabels?.[row.lineNumber] !== statement.unit?.label
  );
  const detailColumns = ["Date", ...(showUnit ? ["Unit"] : []), "Category", "Description", "Cash in", "Cash out", "Balance"];

  return <>
    {view !== "detail" && (
      <section className="overflow-hidden rounded-md border" aria-label="Statement summary">
        <h2 className="bg-muted/30 px-3 py-2 text-xs font-semibold">Statement summary</h2>
        <table className="w-full text-xs [&_td]:px-3 [&_td]:py-2">
          <caption className="sr-only">Cash summary for {scope}</caption>
          <thead className="bg-[var(--table-header-bg)]"><tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">Account</th>
            <th scope="col" className="px-3 text-right font-medium">Amount</th>
          </tr></thead>
          <tbody>
            <tr className="border-b"><td>Starting balance</td><td className="text-right">{amount(cash.openingCents)}</td></tr>
            {groups.map(group => <Fragment key={group.label}>
              <tr className="border-b bg-muted/30 font-semibold">
                <td><button type="button" aria-expanded={!closed.has(group.label)} className="flex items-center gap-1" onClick={() => setClosed(current => {
                  const next = new Set(current);
                  if (next.has(group.label)) next.delete(group.label);
                  else next.add(group.label);
                  return next;
                })}>
                  {closed.has(group.label) ? <ChevronRight className="size-3"/> : <ChevronDown className="size-3"/>}{group.label}
                </button></td>
                <td className="text-right">{amount(group.total)}</td>
              </tr>
              {!closed.has(group.label) && [...group.categories].map(([name,value]) => (
                <tr className="border-b border-border/50" key={name}><td className="!pl-8">{name}</td><td className="text-right tabular-nums">{amount(value)}</td></tr>
              ))}
            </Fragment>)}
            <tr className="border-t font-semibold"><td>Net cash movement</td><td className="text-right">{amount(cash.cashInCents-cash.cashOutCents)}</td></tr>
            <tr className="border-t border-blue-400 bg-blue-50 font-semibold dark:bg-blue-950/30"><td>Ending balance</td><td className="text-right">{amount(cash.closingCents)}</td></tr>
          </tbody>
        </table>
      </section>
    )}
    {view !== "summary" && (
      <section className="overflow-hidden rounded-md border" aria-label="Transaction detail">
        <h2 className="bg-muted/30 px-3 py-2 text-xs font-semibold">Transaction detail</h2>
        <div className="flex justify-between border-y border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold dark:bg-blue-950/30">
          <span>Starting balance as of {formatCalendarDate(`${month}-01`)}</span>{amount(cash.openingCents)}
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-xs [&_td]:px-3 [&_td]:py-2">
          <caption className="sr-only">Cash transactions for {scope}</caption>
          <thead className="bg-[var(--table-header-bg)]"><tr>{detailColumns.map((name, index) =>
            <th scope="col" key={name} className={`px-3 py-2 font-medium ${index >= detailColumns.length - 3 ? "text-right" : "text-left"}`}>{name}</th>
          )}</tr></thead>
          <tbody>
            {statement.unit && cash.transactions.length === 0 && <tr><td colSpan={detailColumns.length} className="text-muted-foreground">No cash transactions for this unit this month.</td></tr>}
            {cash.transactions.map(row => <tr key={row.lineNumber} className="border-b border-border/50">
              <td className="whitespace-nowrap">{formatCalendarDate(row.date)}</td>
              {showUnit && <td>{statement.unitLabels?.[row.lineNumber] ?? ((statement.published || statement.frozen) ? "Not recorded" : "—")}</td>}
              <td>{rowDetail(row.lineNumber)?.category || row.type}</td>
              <td className="min-w-48">{rowDetail(row.lineNumber)?.description || rowDetail(row.lineNumber)?.name || row.details}</td>
              <td className="text-right tabular-nums">{money(row.cashInCents)}</td>
              <td className="text-right tabular-nums">{money(row.cashOutCents)}</td>
              <td className="text-right tabular-nums">{amount(row.balanceCents)}</td>
            </tr>)}
          </tbody>
        </table></div>
        <div className="flex justify-between border-t border-blue-400 bg-blue-50 px-3 py-2 text-xs font-semibold dark:bg-blue-950/30">
          <span>Ending balance as of {formatCalendarDate(end)}</span>{amount(cash.closingCents)}
        </div>
      </section>
    )}
  </>;
}
