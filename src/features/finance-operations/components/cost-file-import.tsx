"use client";

import { ReasonButton } from "@/components/ui/reason-button";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { Input } from "@/components/ui/input";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { SelectControl } from "@/components/ui/select-control";
import { UploadFileInput } from "@/components/ui/upload-file-input";
import { findConfiguredAccountId } from "@/features/finance-accounts/finance-account-selection";
import { formatDate } from "@/lib/dates/format";
import { useFinancialFormData, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { previewCostFileAction, submitExpenseAction } from "../actions";
import type { FinanceOperationsData } from "../finance-operations.types";
import {
  costLinesTotal, groupCostExpenses, planCostImport, readCostSheet,
  type CostExpenseGroup, type CostSheetLine, type ExistingCostLine,
} from "../monthly-file/cost-sheet";
import { maxWorkbookFileBytes, readWorkbook } from "../monthly-file/read-xlsx";

type CostFileImportProps = Pick<FinanceOperationsData,
  "expenseAccounts" | "payFromAccounts" | "peopleOptions" | "propertyOptions" | "unitOptions"> & {
  canPostExpense: boolean;
  retryDelayMs?: number;
};

type GroupResult = { group: CostExpenseGroup; message: string; ok: boolean };

export function CostFileImport({
  canPostExpense, expenseAccounts, payFromAccounts, peopleOptions, propertyOptions, retryDelayMs = 4000, unitOptions,
}: CostFileImportProps) {
  const router = useRouter();
  const session = useFinancialWriteContext();
  const makeIntent = useFinancialFormData();
  const available = !!session && !session.invalid && session.context.status === "open";
  const sharedAccounts = payFromAccounts.filter((account) => account.propertyId == null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"choose" | "posting" | "results">("choose");
  const [fileName, setFileName] = useState("");
  const [sheetLines, setSheetLines] = useState<CostSheetLine[]>([]);
  const [date, setDate] = useState("");
  const [payFromAccountId, setPayFromAccountId] = useState(
    () => findConfiguredAccountId(sharedAccounts, "operating_bank", null) ?? sharedAccounts[0]?.id ?? "",
  );
  const [confirmedAccount, setConfirmedAccount] = useState(false);
  const [reference, setReference] = useState("");
  const [choices, setChoices] = useState<Map<number, boolean>>(new Map());
  const [categories, setCategories] = useState<Map<number, string>>(new Map());
  const [results, setResults] = useState<GroupResult[]>([]);
  const [error, setError] = useState("");
  const posting = useRef(false);

  const vendors = useMemo(() => peopleOptions.filter((person) => person.roles?.includes("vendor")), [peopleOptions]);
  const [inBooks, setInBooks] = useState<{ date: string; lines: ExistingCostLine[]; revision: number } | null>(null);

  useEffect(() => {
    if (!open || !date || !sheetLines.length) return;
    let current = true;
    void previewCostFileAction(date).then((response) => {
      if (!current) return;
      if ("error" in response) setError(response.error); else setInBooks({ date, lines: response.data, revision: response.revision });
    }).catch(() => { if (current) setError("The costs in Nestory could not be loaded. Try again."); });
    return () => { current = false; };
  }, [date, open, sheetLines]);

  const existing = inBooks?.date === date ? inBooks.lines : null;
  const planned = useMemo(() => date && existing
    ? planCostImport(sheetLines, { categories: expenseAccounts, existing, properties: propertyOptions, units: unitOptions, vendors }, date)
      .map((line) => ({ ...line, categoryAccountId: categories.get(line.rowNumber) ?? line.categoryAccountId }))
    : [],
  [categories, date, existing, expenseAccounts, propertyOptions, sheetLines, unitOptions, vendors]);
  const ready = planned.filter((line) => line.status === "ready");
  // A line that is maybe already in Nestory is only added when staff tick it.
  const isPicked = (line: (typeof planned)[number]) => choices.get(line.rowNumber) ?? !line.possibleRepeat;
  const picked = ready.filter(isPicked);
  const repeats = ready.filter((line) => line.possibleRepeat);
  const already = planned.filter((line) => line.status === "already");
  const notCosts = planned.filter((line) => line.status === "not_cost");
  const toCheck = planned.filter((line) => line.status === "review");
  const loaded = !!date && !!existing;
  const account = sharedAccounts.find((option) => option.id === payFromAccountId);
  const canSend = available && loaded && picked.length > 0 && !!account && (!canPostExpense || confirmedAccount);

  async function chooseFile(file: File | undefined) {
    setError("");
    setSheetLines([]);
    setInBooks(null);
    setChoices(new Map());
    setCategories(new Map());
    setFileName("");
    if (!file) return;
    if (file.size > maxWorkbookFileBytes) return setError("This file is too large. Choose the monthly Excel file.");
    try {
      const lines = readCostSheet(readWorkbook(new Uint8Array(await file.arrayBuffer())));
      if (!lines) return setError("No cost sheet was found. The sheet needs the columns Code, Type of expense and Amount.");
      if (!lines.length) return setError("The cost sheet has no lines with a code and an amount.");
      setSheetLines(lines);
      setFileName(file.name);
      setReference(`From Excel file ${file.name}`.slice(0, 160));
    } catch {
      setError("This file could not be read. Save it as an Excel workbook (.xlsx) and try again.");
    }
  }

  function chooseDate(value: string) {
    setChoices(new Map());
    setDate(value);
    setConfirmedAccount(false);
    setError("");
  }

  async function send() {
    if (!canSend || posting.current) return;
    posting.current = true;
    setPhase("posting");
    setResults([]);
    setError("");
    try {
      for (const group of groupCostExpenses(picked, date, inBooks?.revision ?? 0)) {
        const buildForm = () => {
          const form = makeIntent();
          form.set("expenseIntent", canPostExpense ? "post" : "review");
          form.set("expenseDate", date);
          form.set("externalPayeeLabel", group.payee.mode === "external" ? group.payee.label : "");
          form.set("idempotencyKey", group.idempotencyKey);
          form.set("lines", JSON.stringify(group.lines.map((line) => ({
            amount: line.amount, categoryAccountId: line.categoryAccountId, description: line.description, internalMarkupAmount: "0",
            ownerCashAmount: null, propertyId: line.propertyId, tenantInvoiceId: null, unitId: line.unitId,
          }))));
          form.set("payeeMode", group.payee.mode);
          form.set("payeePersonId", group.payee.mode === "person" ? group.payee.personId : "");
          form.set("payFromAccountId", payFromAccountId);
          if (canPostExpense) form.set("confirmedPayFromAccountId", payFromAccountId);
          form.set("reference", reference.trim());
          form.set("responsibility", "owner");
          form.set("costsAlreadyChecked", "1");
          return form;
        };
        let state = await submitExpenseAction({}, buildForm());
        // A busy database can stop one group. Nothing is saved then, and the same key makes a second try safe.
        if (state.status !== "success" && state.message?.includes("Try again")) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          state = await submitExpenseAction({}, buildForm());
        }
        const ok = state.status === "success";
        setResults((previous) => [...previous, {
          group, ok, message: ok ? canPostExpense ? "Posted" : "Sent for review" : state.message ?? "Not saved. Check these lines.",
        }]);
      }
    } catch {
      setError("The connection was interrupted. Close this window and open the file again to see what was saved.");
    } finally {
      posting.current = false;
      setInBooks(null);
      setPhase("results");
      router.refresh();
    }
  }

  function close() {
    if (posting.current) return;
    setOpen(false);
    setPhase("choose");
    setSheetLines([]);
    setFileName("");
    setResults([]);
    setError("");
    setConfirmedAccount(false);
  }

  const saved = results.filter((result) => result.ok);
  const failed = results.filter((result) => !result.ok);

  return <>
    <ReasonButton type="button" variant="outline" reason={!available && "Money entry is paused. Reload the page."} onClick={() => setOpen(true)}>Add expenses from Excel</ReasonButton>
    <Modal open={open} size="wide" title={phase === "results" ? "Costs from Excel: result" : "Add expenses from Excel"} onClose={close}>
      <div className="space-y-4 p-4 text-sm">
        {phase === "choose" && <>
          <label className="block space-y-1 font-medium">1. Choose the monthly Excel file
            <UploadFileInput accept=".xlsx" aria-label="Monthly Excel file" onChange={(event) => void chooseFile(event.target.files?.[0])} />
          </label>
          {fileName && <p role="status">{fileName} · {sheetLines.length} lines · {formatMoney(Number(costLinesTotal(sheetLines)))}</p>}
          {sheetLines.length > 0 && <>
            <label className="block max-w-56 space-y-1 font-medium">2. Paid date for all lines
              <DatePickerField name="costFilePaidDate" ariaLabel="Paid date for all lines" defaultValue={date} onValueChange={chooseDate} required />
            </label>
            {date && !loaded && !error && <p role="status">Checking what is already in Nestory…</p>}
          </>}
          {loaded && <>
            <p role="status">
              {ready.length} ready · {already.length} already in Nestory · {notCosts.length} not costs · {toCheck.length} to check
            </p>
            {repeats.length > 0 && <p role="alert">{repeats.length} {repeats.length === 1 ? "line is" : "lines are"} maybe already in Nestory on another day. {repeats.length === 1 ? "It is" : "They are"} not ticked.</p>}
            {ready.length > 0 && <div className="divide-y rounded-md border" aria-label="Lines ready to add">
              {ready.map((line) => <div key={line.rowNumber} className="grid gap-2 p-3 sm:grid-cols-[auto_1fr_15rem_auto] sm:items-start">
                <input type="checkbox" className="mt-1" checked={isPicked(line)}
                  aria-label={`Add row ${line.rowNumber}: ${line.code} ${line.description}`}
                  onChange={(event) => setChoices((current) => new Map(current).set(line.rowNumber, event.target.checked))} />
                <div className="min-w-0">
                  <strong>{line.code}{line.unitLabel && ` · ${line.unitLabel}`}</strong>
                  <p className="break-words">{line.description}</p>
                  <p className="text-xs text-muted-foreground">Paid to {line.payee.label}{line.note && ` · ${line.note}`}</p>
                </div>
                <SelectControl ariaLabel={`Category for row ${line.rowNumber}`} value={line.categoryAccountId}
                  options={expenseAccounts.filter((option) => option.propertyId == null || option.propertyId === line.propertyId)
                    .map((option) => ({ label: option.displayName, value: option.id }))}
                  onValueChange={(value) => setCategories((current) => new Map(current).set(line.rowNumber, value))} />
                <strong className="sm:text-right">{formatMoney(Number(line.amount))}</strong>
              </div>)}
            </div>}
            <LineList title="Already in Nestory" lines={already} />
            <LineList title="Not costs, left out" lines={notCosts} />
            <LineList title="To check, left out" lines={toCheck} />
            {ready.length > 0 && <>
              <label className="block max-w-80 space-y-1 font-medium">3. Paid from
                <SelectControl ariaLabel="Paid from" value={payFromAccountId}
                  options={sharedAccounts.map((option) => ({ label: option.displayName, value: option.id }))}
                  onValueChange={(value) => { setPayFromAccountId(value); setConfirmedAccount(false); }} />
              </label>
              <label className="block space-y-1 font-medium">Note on every expense
                <Input aria-label="Note on every expense" maxLength={160} value={reference} onChange={(event) => setReference(event.target.value)} />
              </label>
              {canPostExpense && account && <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={confirmedAccount} onChange={(event) => setConfirmedAccount(event.target.checked)} />
                <span>These costs were paid from {account.displayName} on {formatDate(date)}.</span>
              </label>}
              <ModalFooter className="-mx-4 -mb-4">
                <strong aria-live="polite">{picked.length} selected · {formatMoney(Number(costLinesTotal(picked)))}</strong>
                <ReasonButton type="button" reason={canSend ? null : !available ? "Money entry is paused. Reload the page." : !loaded ? "Checking the file…" : !picked.length ? "Choose at least one row." : !account ? "Choose the account that paid." : "Tick the box to confirm the account."} onClick={() => void send()}>
                  {canPostExpense ? `Post ${picked.length} ${picked.length === 1 ? "cost" : "costs"}` : `Send ${picked.length} for review`}
                </ReasonButton>
              </ModalFooter>
            </>}
          </>}
        </>}
        {phase === "posting" && <p role="status">Saving… {results.reduce((sum, result) => sum + result.group.lines.length, 0)} of {picked.length} lines done. Keep this window open.</p>}
        {phase === "results" && <>
          <p role="status">
            {countLines(saved)} saved · {formatMoney(saved.reduce((sum, result) => sum + Number(result.group.total), 0))}
            {failed.length > 0 && ` · ${countLines(failed)} not saved`}
          </p>
          <ul className="divide-y rounded-md border">{results.map((result) => <li key={result.group.idempotencyKey} className="p-3">
            <strong>{result.ok ? "Saved" : "Not saved"} · {result.group.payee.label} · {result.group.lines.length} {result.group.lines.length === 1 ? "line" : "lines"} · {formatMoney(Number(result.group.total))}</strong>
            {!result.ok && <p role="alert">{result.message} Rows {result.group.lines.map((line) => line.rowNumber).join(", ")}.</p>}
          </li>)}</ul>
          <Button type="button" onClick={close}>Done</Button>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  </>;
}

function countLines(results: GroupResult[]) {
  const count = results.reduce((sum, result) => sum + result.group.lines.length, 0);
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

function LineList({ lines, title }: { lines: ReturnType<typeof planCostImport>; title: string }) {
  if (!lines.length) return null;
  return <details>
    <summary className="cursor-pointer font-medium">{title} ({lines.length} · {formatMoney(Number(costLinesTotal(lines)))})</summary>
    <ul className="space-y-2 pt-2">{lines.map((line) => <li key={line.rowNumber}>
      Row {line.rowNumber} · {line.code}{line.unitName && ` · ${line.unitName}`} · {formatMoney(Number(line.amount))} · {line.detail || line.type}
      <span className="block text-xs text-muted-foreground">{line.note}</span>
    </li>)}</ul>
  </details>;
}
