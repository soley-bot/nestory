"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { SelectControl } from "@/components/ui/select-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NotClearList } from "@/features/finance-operations/components/not-clear-list";
import {
  TenantInvoicePaymentForm,
  type TenantPaymentReceiptResult,
} from "@/features/finance-operations/components/tenant-invoice-payment-form";
import type { LeasePaymentResolutionData } from "@/features/finance-operations/finance-operations.types";
import { buildLeaseRecordHref } from "@/features/leases/lease-detail-route";
import { loadTodayPaymentAction } from "@/features/today/actions";
import {
  parseTodayView,
  type DepositDueRow,
  type LeaseEndingRow,
  type RentDueRow,
  type TodayData,
  type TodayList,
  type TodayView,
} from "@/features/today/today.types";
import { useBusinessDate } from "@/lib/dates/business-date-provider";
import { formatDate, formatLeaseMonth } from "@/lib/dates/format";
import { FinancialDraftBoundary } from "@/lib/finance/financial-write-provider";
import { formatMoney } from "@/lib/money/format";
import { matchesSearchText } from "@/lib/search/text";

type Saved = { message: string; receipt: TenantPaymentReceiptResult | null; invoiceId: string };

const VIEW_LABELS: Record<TodayView, string> = {
  check: "To check",
  deposits: "Deposits not received",
  leases: "Leases ending",
  rent: "Rent due",
};

export function TodayScreen({ data, initialView }: { data: TodayData; initialView: TodayView }) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const { getBusinessDateValue } = useBusinessDate();
  const today = getBusinessDateValue();
  const retry = () => router.refresh();

  return (
    <main className="min-h-full bg-background">
      <PageHeader className="pb-2 lg:pb-3" context={formatDate(today)} help={false} title="Today" />
      <Tabs
        className="workspace-gutter-x gap-3 pb-6"
        onValueChange={(value) => {
          const next = parseTodayView(value);
          setView(next);
          // Coming back from a lease reopens the same list.
          window.history.replaceState(null, "", next === "rent" ? "/today" : `/today?view=${next}`);
        }}
        value={view}
      >
        <div className="overflow-x-auto">
          <TabsList aria-label="Today lists" className="h-10!">
            {(["rent", "check", "leases", "deposits"] as const).map((item) => (
              <TabsTrigger className="px-3" key={item} value={item}>
                {VIEW_LABELS[item]}
                <TabCount list={data[item]} />
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="rent">
          <ListState empty="No rent is due." list={data.rent} onRetry={retry}>
            {(rows) => <RentDueList rows={rows} today={today} />}
          </ListState>
        </TabsContent>
        <TabsContent value="check">
          <ListState empty="Nothing to check." list={data.check} onRetry={retry}>
            {(rows) => (
              <div className="overflow-hidden rounded-lg border border-border">
                <NotClearList entries={rows} />
              </div>
            )}
          </ListState>
        </TabsContent>
        <TabsContent value="leases">
          <ListState empty="No lease ends in the next 30 days." list={data.leases} onRetry={retry}>
            {(rows) => <LeasesEndingList rows={rows} today={today} />}
          </ListState>
        </TabsContent>
        <TabsContent value="deposits">
          <ListState empty="All deposits are received." list={data.deposits} onRetry={retry}>
            {(rows) => <DepositsDueList rows={rows} />}
          </ListState>
        </TabsContent>
      </Tabs>
    </main>
  );
}

function TabCount({ list }: { list: TodayList<unknown> }) {
  if (list.status === "failed") return <span className="text-warning"> not loaded</span>;
  return <span className="tabular-nums text-muted-foreground"> {list.rows.length}</span>;
}

function ListState<T>({ children, empty, list, onRetry }: {
  children: (rows: T[]) => ReactNode;
  empty: string;
  list: TodayList<T>;
  onRetry: () => void;
}) {
  if (list.status === "failed") {
    return (
      <EmptyState
        body="The other lists still work."
        kind="error"
        retry={<Button onClick={onRetry} variant="outline">Try again</Button>}
        title="This list didn't load"
      />
    );
  }
  return list.rows.length === 0 ? <EmptyState kind="empty" title={empty} /> : children(list.rows);
}

function RentDueList({ rows, today }: { rows: RentDueRow[]; today: string }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("all");
  const [opening, startOpening] = useTransition();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ data: LeasePaymentResolutionData; row: RentDueRow } | null>(null);
  const [problem, setProblem] = useState<{ invoiceId: string; message: string } | null>(null);
  const [receipt, setReceipt] = useState<TenantPaymentReceiptResult | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);

  const months = [...new Set(rows.map((row) => row.month))].sort().reverse();
  const activeMonth = months.includes(month) ? month : "all";
  const visible = rows.filter((row) =>
    (activeMonth === "all" || row.month === activeMonth) && matchesUnit(search, row));
  const toCollect = totalOf(visible.filter((row) => !row.paidToOwner));
  const toOwner = totalOf(visible.filter((row) => row.paidToOwner));

  const openPayment = (row: RentDueRow) => {
    setProblem(null);
    setSaved(null);
    setReceipt(null);
    setOpeningId(row.invoiceId);
    startOpening(async () => {
      const result = await loadTodayPaymentAction({ invoiceId: row.invoiceId, leaseId: row.leaseId });
      if (result.status === "ready") setPayment({ data: result.payment, row });
      else setProblem({ invoiceId: row.invoiceId, message: result.message });
    });
  };

  return (
    <section aria-label="Rent due" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput
          aria-label="Find a unit"
          className="h-9 w-full sm:w-64"
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Find a unit"
          value={search}
        />
        <div className="w-full sm:w-44">
          <SelectControl
            ariaLabel="Rent month"
            onValueChange={setMonth}
            options={[
              { label: "All months", value: "all" },
              ...months.map((value) => ({ label: formatLeaseMonth(`${value}-01`, "long"), value })),
            ]}
            value={activeMonth}
          />
        </div>
        <p aria-live="polite" className="text-sm sm:ml-auto">
          <span className="text-base font-semibold tabular-nums">{formatMoney(toCollect)}</span> to collect
          {toOwner > 0 ? <span className="text-muted-foreground"> · {formatMoney(toOwner)} paid to owners directly</span> : null}
        </p>
      </div>

      {saved ? (
        <p className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm" role="status">
          {saved.message}{" "}
          {saved.receipt?.href ? (
            <a className="font-medium text-primary underline underline-offset-2" href={saved.receipt.href}>Download receipt</a>
          ) : saved.receipt?.unavailable ? (
            <Link className="font-medium text-primary underline underline-offset-2" href={`/rent-income?invoiceId=${saved.invoiceId}`}>
              The receipt is not ready. Open the bill to make it.
            </Link>
          ) : null}
        </p>
      ) : null}

      {visible.length === 0 ? <EmptyState kind="filtered" title="No unit found" /> : (
        <Rows>
          {visible.map((row) => (
            <Row
              action={row.billedAfterLeaseEnd ? (
                <Button asChild className={ACTION} variant="outline">
                  <Link href={`/rent-income?invoiceId=${row.invoiceId}`}>Open bill</Link>
                </Button>
              ) : (
                <Button
                  aria-label={`${row.paidToOwner ? "Owner received it" : "Receive payment"}, ${row.unitLabel}, ${formatLeaseMonth(row.month)}`}
                  className={ACTION}
                  disabled={opening}
                  onClick={() => openPayment(row)}
                  variant="outline"
                >
                  {opening && openingId === row.invoiceId ? "Opening…" : row.paidToOwner ? "Owner received it" : "Receive payment"}
                </Button>
              )}
              amount={formatMoney(row.balanceDue)}
              amountNote={row.partlyPaid ? `of ${formatMoney(row.totalAmount)}` : undefined}
              detail={formatLeaseMonth(row.month, "long")}
              key={row.invoiceId}
              problem={problem?.invoiceId === row.invoiceId ? problem.message : undefined}
              row={row}
              status={row.billedAfterLeaseEnd
                ? <Badge tone="danger">Lease already ended</Badge>
                : row.dueDate < today
                  ? <Badge tone="warning">Late</Badge>
                  : <span className="text-sm text-muted-foreground">Due {formatDate(row.dueDate)}</span>}
            />
          ))}
        </Rows>
      )}

      {payment ? (
        <Modal
          onClose={() => setPayment(null)}
          open
          title={`${payment.row.paidToOwner ? "Owner received it" : "Receive payment"} · ${payment.row.unitLabel}`}
        >
          <FinancialDraftBoundary expectedGeneration={payment.data.financialGeneration}>
            <TenantInvoicePaymentForm
              invoice={payment.data.invoice}
              onReceiptResult={setReceipt}
              onSuccess={(message) => {
                setSaved({ invoiceId: payment.row.invoiceId, message: `${payment.row.unitLabel}: ${message}`, receipt: null });
                setPayment(null);
                router.refresh();
              }}
              ownerLabel={payment.data.ownerLabel}
              payFromAccounts={payment.data.payFromAccounts}
              submitLabel={payment.row.paidToOwner ? "Owner received it" : "Receive payment"}
            />
          </FinancialDraftBoundary>
        </Modal>
      ) : null}
    </section>
  );
}
