"use client";

import { ReasonButton } from "@/components/ui/reason-button";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { MonthPickerField } from "@/components/ui/month-picker-field";
import { SelectControl } from "@/components/ui/select-control";
import { UploadFileInput } from "@/components/ui/upload-file-input";
import { findConfiguredAccountId, isTenantPaymentReceivingAccount } from "@/features/finance-accounts/finance-account-selection";
import { formatDate } from "@/lib/dates/format";
import { useFinancialFormData, useFinancialWriteContext } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { previewRentFileAction, recordTenantInvoicePaymentAction } from "../actions";
import type { FinanceOperationsData } from "../finance-operations.types";
import { costLinesTotal } from "../monthly-file/cost-sheet";
import { maxWorkbookFileBytes, readWorkbook } from "../monthly-file/read-xlsx";
import {
  guessRentMonth, planRentImport, readRentSheet, rentMonthLabel, rentPaymentKey, rentPaymentReference,
  type PlannedRentLine, type RentFileBill, type RentSheetLine,
} from "../monthly-file/rent-sheet";

type RentFileImportProps = Pick<FinanceOperationsData, "payFromAccounts" | "propertyOptions" | "unitOptions">;
type LineResult = { line: PlannedRentLine; message: string; ok: boolean; receiptMissing: boolean };

export function RentFileImport({ payFromAccounts, propertyOptions, unitOptions }: RentFileImportProps) {
  const router = useRouter();
  const session = useFinancialWriteContext();
  const makeIntent = useFinancialFormData();
  const available = !!session && !session.invalid && session.context.status === "open";
  const accounts = payFromAccounts.filter((account) => account.propertyId == null && isTenantPaymentReceivingAccount(account));
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"choose" | "posting" | "results">("choose");
  const [fileName, setFileName] = useState("");
  const [sheetLines, setSheetLines] = useState<RentSheetLine[]>([]);
  const [month, setMonth] = useState("");
  const [bills, setBills] = useState<{ month: string; rows: RentFileBill[] } | null>(null);
  const [accountId, setAccountId] = useState(() => findConfiguredAccountId(accounts, "operating_bank", null) ?? accounts[0]?.id ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [reference, setReference] = useState("");
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [results, setResults] = useState<LineResult[]>([]);
  const [error, setError] = useState("");
  const posting = useRef(false);

  useEffect(() => {
    if (!open || !month || !sheetLines.length) return;
    let current = true;
    void previewRentFileAction(month).then((response) => {
      if (!current) return;
      if ("error" in response) setError(response.error); else setBills({ month, rows: response.data });
    }).catch(() => { if (current) setError("The rent bills could not be loaded. Try again."); });
    return () => { current = false; };
  }, [month, open, sheetLines]);

  const loaded = bills?.month === month ? bills.rows : null;
  const planned = useMemo(() => loaded ? planRentImport(sheetLines, { bills: loaded, properties: propertyOptions, units: unitOptions }, month) : [],
    [loaded, month, propertyOptions, sheetLines, unitOptions]);
  const ready = planned.filter((line) => line.status === "ready");
  const picked = ready.filter((line) => !skipped.has(line.rowNumber));
  const already = planned.filter((line) => line.status === "already");
  const toCheck = planned.filter((line) => line.status === "review");
  const account = accounts.find((option) => option.id === accountId);
  const canSend = available && picked.length > 0 && !!account && confirmed;

  async function chooseFile(file: File | undefined) {
    setError("");
    setSheetLines([]);
    setBills(null);
    setSkipped(new Set());
    setConfirmed(false);
    setFileName("");
    if (!file) return;
    if (file.size > maxWorkbookFileBytes) return setError("This file is too large. Choose the monthly Excel file.");
    try {
      const lines = readRentSheet(readWorkbook(new Uint8Array(await file.arrayBuffer())));
      if (!lines) return setError("No rent sheet was found. The sheet needs the columns Code, Collect Payment and Payment Date.");
      if (!lines.length) return setError("The rent sheet has no lines with a code and a collected amount.");
      const guessed = guessRentMonth(lines);
      if (!guessed) return setError("The rent sheet has no payment dates.");
      setSheetLines(lines);
      setFileName(file.name);
      setMonth(guessed);
      setReference(`Rent collect in ${rentMonthLabel(guessed)} (Excel file)`.slice(0, 120));
    } catch {
      setError("This file could not be read. Save it as an Excel workbook (.xlsx) and try again.");
    }
  }

  async function send() {
    if (!canSend || posting.current) return;
    posting.current = true;
    setPhase("posting");
    setResults([]);
    setError("");
    try {
      for (const line of picked) {
        const form = makeIntent();
        form.set("amount", line.amount);
        form.set("idempotencyKey", rentPaymentKey(line));
        form.set("invoiceId", line.invoiceId ?? "");
        form.set("receivingAccountId", accountId);
        form.set("reference", rentPaymentReference(line, reference));
        form.set("settlementDate", line.settlementDate);
        const state = await recordTenantInvoicePaymentAction({}, form);
        const ok = state.status === "success";
        // A payment can be saved while its receipt could not be made. That is still a saved payment, with a follow-up.
        const receiptMissing = ok && (state.publicationStatus === "failed" || !!state.receiptRequiresReview);
        setResults((previous) => [...previous, {
          line, ok, receiptMissing, message: ok ? receiptMissing ? state.message ?? "Payment recorded. Receipt unavailable." : "Recorded" : state.message ?? "Not recorded.",
        }]);
      }
    } catch {
      setError("The connection was interrupted. Close this window and open the file again to see what was recorded.");
    } finally {
      posting.current = false;
      setPhase("results");
      router.refresh();
    }
  }

  function close() {
    if (posting.current) return;
    setOpen(false);
    setPhase("choose");
    setSheetLines([]);
    setBills(null);
    setFileName("");
    setResults([]);
    setError("");
    setConfirmed(false);
  }

  const saved = results.filter((result) => result.ok);
  const failed = results.filter((result) => !result.ok);
  const withoutReceipt = results.filter((result) => result.receiptMissing);

  return <>
    <ReasonButton type="button" variant="outline" reason={!available && "Money entry is paused. Reload the page."} onClick={() => setOpen(true)}>Add rent from Excel</ReasonButton>
    <Modal open={open} size="wide" title={phase === "results" ? "Rent from Excel: result" : "Add rent from Excel"} onClose={close}>
      <div className="space-y-4 p-4 text-sm">
        {phase === "choose" && <>
          <label className="block space-y-1 font-medium">1. Choose the monthly Excel file
            <UploadFileInput accept=".xlsx" aria-label="Monthly Excel file" onChange={(event) => void chooseFile(event.target.files?.[0])} />
          </label>
          {fileName && <p role="status">{fileName} · {sheetLines.length} lines · {formatMoney(Number(costLinesTotal(sheetLines)))}</p>}
          {sheetLines.length > 0 && <div className="max-w-56 space-y-1">
            <span className="block font-medium">2. Rent month</span>
            <MonthPickerField key={fileName} name="rentFileMonth" ariaLabel="Rent month" defaultValue={month}
              onValueChange={(value) => { setMonth(value); setConfirmed(false); setError(""); setReference(`Rent collect in ${rentMonthLabel(value)} (Excel file)`.slice(0, 120)); }} />
          </div>}
          {sheetLines.length > 0 && !loaded && !error && <p role="status">Checking the rent bills of {rentMonthLabel(month)}…</p>}
          {loaded && <>
            <p role="status">{ready.length} ready · {already.length} already paid in Nestory · {toCheck.length} to check</p>
            {ready.length > 0 && <div className="divide-y rounded-md border" aria-label="Payments ready to record">
              {ready.map((line) => <div key={line.rowNumber} className="grid gap-2 p-3 sm:grid-cols-[auto_1fr_auto] sm:items-start">
                <input type="checkbox" className="mt-1" checked={!skipped.has(line.rowNumber)}
                  aria-label={`Record row ${line.rowNumber}: ${line.code} ${line.unitName}`}
                  onChange={(event) => setSkipped((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.delete(line.rowNumber); else next.add(line.rowNumber);
                    return next;
                  })} />
                <div className="min-w-0">
                  <strong>{line.code} · {line.unitName}</strong>
                  <p className="break-words">{line.invoiceNumber} · received {formatDate(line.settlementDate)}</p>
                  {line.note && <p className="text-xs text-muted-foreground">{line.note}</p>}
                </div>
                <strong className="sm:text-right">{formatMoney(Number(line.amount))}</strong>
              </div>)}
            </div>}
            <RentLineList title="Already paid in Nestory" lines={already} />
            <RentLineList title="To check, left out" lines={toCheck} />
            {ready.length > 0 && <>
              <label className="block max-w-80 space-y-1 font-medium">3. Received into
                <SelectControl ariaLabel="Received into" value={accountId}
                  options={accounts.map((option) => ({ label: option.displayName, value: option.id }))}
                  onValueChange={(value) => { setAccountId(value); setConfirmed(false); }} />
              </label>
              <label className="block space-y-1 font-medium">Note on every payment
                <Input aria-label="Note on every payment" maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} />
              </label>
              {account && <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                <span>This rent was received into {account.displayName}. Each tenant gets a receipt.</span>
              </label>}
              <ModalFooter className="-mx-4 -mb-4">
                <strong aria-live="polite">{picked.length} selected · {formatMoney(Number(costLinesTotal(picked)))}</strong>
                <ReasonButton type="button" reason={canSend ? null : !available ? "Money entry is paused. Reload the page." : !picked.length ? "Choose at least one row." : !account ? "Choose the account that received the money." : "Tick the box to confirm the account."} onClick={() => void send()}>
                  Record {picked.length} {picked.length === 1 ? "payment" : "payments"}
                </ReasonButton>
              </ModalFooter>
            </>}
          </>}
        </>}
        {phase === "posting" && <p role="status">Saving… {results.length} of {picked.length} payments done. Keep this window open.</p>}
        {phase === "results" && <>
          <p role="status">
            {saved.length} {saved.length === 1 ? "payment" : "payments"} recorded · {formatMoney(Number(costLinesTotal(saved.map((result) => result.line))))}
            {failed.length > 0 && ` · ${failed.length} not recorded`}
            {withoutReceipt.length > 0 && ` · ${withoutReceipt.length} without a receipt`}
          </p>
          {withoutReceipt.length > 0 && <div>
            <p className="font-medium">Recorded, but the receipt was not made. Open each bill and make the receipt again.</p>
            <ul className="divide-y rounded-md border">{withoutReceipt.map((result) => <li key={result.line.rowNumber} className="p-3">
              Row {result.line.rowNumber} · {result.line.code} · {result.line.unitName} · {result.line.invoiceNumber}: {result.message}
            </li>)}</ul>
          </div>}
          {failed.length > 0 && <ul className="divide-y rounded-md border">{failed.map((result) => <li key={result.line.rowNumber} className="p-3" role="alert">
            Row {result.line.rowNumber} · {result.line.code} · {result.line.unitName} · {formatMoney(Number(result.line.amount))}: {result.message}
          </li>)}</ul>}
          <Button type="button" onClick={close}>Done</Button>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  </>;
}

function RentLineList({ lines, title }: { lines: PlannedRentLine[]; title: string }) {
  if (!lines.length) return null;
  return <details>
    <summary className="cursor-pointer font-medium">{title} ({lines.length} · {formatMoney(Number(costLinesTotal(lines)))})</summary>
    <ul className="space-y-2 pt-2">{lines.map((line) => <li key={line.rowNumber}>
      Row {line.rowNumber} · {line.code} · {line.unitName} · {formatMoney(Number(line.amount))}{line.detail && ` · ${line.detail}`}
      <span className="block text-xs text-muted-foreground">{line.note}</span>
    </li>)}</ul>
  </details>;
}
