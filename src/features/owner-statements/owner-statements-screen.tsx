import Link from "next/link";
import type { ReactNode } from "react";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { MonthPickerField } from "@/components/ui/month-picker-field";
import { formatCalendarDate, formatLeaseMonth } from "@/lib/dates/format";
import { formatMoney } from "@/lib/money/format";
import type { OwnerStatementEntry } from "./data";
import { PayOwnerControl, PublishStatementControl } from "./owner-statement-controls";
import { ownerStatementStatus, stillToPay, type OwnerStatementMonth } from "./owner-statement-months";

type OwnerStatementsScreenProps = {
  canPayOwner: boolean;
  canPublish: boolean;
  canReadReports: boolean;
  currentMonth: string;
  detail?: { entries: OwnerStatementEntry[]; more: boolean; payLimit: number; row: OwnerStatementMonth };
  month: string;
  rows: OwnerStatementMonth[];
};

export function OwnerStatementsScreen({ canPayOwner, canPublish, canReadReports, currentMonth, detail, month, rows }: OwnerStatementsScreenProps) {
  const listHref = `/owner-statements?month=${month}`;
  if (detail) {
    return (
      <WorkspacePage
        breadcrumbCurrent={placeLabel(detail.row)}
        breadcrumbItems={[{ href: listHref, label: "Owner statements" }]}
        title="Owner statements"
      >
        <StatementDetail {...detail} canPayOwner={canPayOwner} canPublish={canPublish} canReadReports={canReadReports} currentMonth={currentMonth} month={month} />
      </WorkspacePage>
    );
  }
  return (
    <WorkspacePage
      breadcrumbItems={[{ href: "/finance", label: "Finance" }]}
      title="Owner statements"
      toolbar={
        <form className="flex flex-wrap items-center gap-2" method="get">
          <MonthPickerField ariaLabel="Statement month" className="h-8 w-[180px]" defaultValue={month} key={month} name="month" />
          <Button size="sm" type="submit" variant="outline">Show month</Button>
        </form>
      }
    >
      <div className="workspace-gutter-x py-4">
        {rows.length === 0 ? (
          <EmptyState body="Add an owner to a property to see it here." kind="empty" title="No owners this month" />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full border-collapse text-[13px] leading-5">
              <caption className="sr-only">Owner statements for {formatLeaseMonth(month, "long")}</caption>
              <thead className="bg-[var(--table-header-bg)] text-left text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5" scope="col">Unit</th>
                  <th className="px-3 py-2.5" scope="col">Owner</th>
                  <th className="px-3 py-2.5" scope="col">Status</th>
                  <th className="px-3 py-2.5 text-right" scope="col">Rent collected</th>
                  <th className="px-3 py-2.5 text-right" scope="col">Costs</th>
                  <th className="px-3 py-2.5 text-right" scope="col">Management fee</th>
                  <th className="px-3 py-2.5 text-right" scope="col">Paid to owner</th>
                  <th className="px-4 py-2.5 text-right" scope="col">Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const status = ownerStatementStatus(row, month, currentMonth);
                  return (
                    <tr className="border-t border-border align-top" key={`${row.propertyId}:${row.ownerPersonId}`}>
                      <th className="px-4 py-2.5 text-left font-medium" scope="row">
                        <Link className="underline-offset-2 hover:underline" href={detailHref(row, month)}>{placeLabel(row)}</Link>
                        {showsUnits(row) ? <span className="block text-xs font-normal text-muted-foreground">{row.propertyLabel}</span> : null}
                      </th>
                      <td className="px-3 py-2.5">{row.ownerName}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={status.tone}>{status.label}</Badge>
                        {status.label === "Not ready" ? <span className="mt-1 block text-xs text-muted-foreground">{status.reason}</span> : null}
                      </td>
                      <MoneyCell value={row.rentCollected} />
                      <MoneyCell value={row.costs} />
                      <MoneyCell value={row.managementFee} />
                      <MoneyCell value={row.paidToOwner} />
                      <MoneyCell strong value={row.closingBalance} />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </WorkspacePage>
  );
}

function StatementDetail({ canPayOwner, canPublish, canReadReports, currentMonth, entries, month, more, payLimit, row }: NonNullable<OwnerStatementsScreenProps["detail"]> & {
  canPayOwner: boolean; canPublish: boolean; canReadReports: boolean; currentMonth: string; month: string;
}) {
  const status = ownerStatementStatus(row, month, currentMonth);
  const scope = new URLSearchParams({ month, ownerPersonId: row.ownerPersonId, propertyId: row.propertyId });
  const target = { month, ownerName: row.ownerName, ownerPersonId: row.ownerPersonId, place: placeLabel(row), propertyId: row.propertyId };
  const due = stillToPay(row);
  const late = entries.filter((entry) => entry.carriedForward);
  const own = entries.filter((entry) => !entry.carriedForward);
  return (
    <div className="workspace-gutter-x grid grid-cols-[minmax(0,1fr)] gap-4 py-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{placeLabel(row)}, {formatLeaseMonth(month, "long")}</h2>
          <p className="text-sm text-muted-foreground">{row.ownerName}{showsUnits(row) ? ` · ${row.propertyLabel}` : ""}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><Badge tone={status.tone}>{status.label}</Badge>{status.reason}</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Button asChild size="sm" variant="outline"><Link href={`/balances?view=statements&${scope}`}>Open statement</Link></Button>
          {canReadReports ? (
            <Button asChild size="sm" variant="outline"><Link href={`/reports/unit-profit-loss?${scope}`}>Profit &amp; loss</Link></Button>
          ) : null}
          {canPublish && status.label === "Ready to check" ? <PublishStatementControl {...target} closingBalance={row.closingBalance} /> : null}
          {canPayOwner && status.label === "Ready to pay" ? <PayOwnerControl {...target} due={due} limit={payLimit} /> : null}
        </div>
      </div>

      <dl className="max-w-md rounded-lg border border-border bg-card px-4 py-3 text-sm">
        <SummaryLine label="Balance before this month" value={row.openingBalance} />
        <SummaryLine label="Rent collected" value={row.rentCollected} />
        <SummaryLine label="Costs" value={-row.costs} />
        <SummaryLine label="Management fee" value={-row.managementFee} />
        <SummaryLine label="Paid to owner" value={-row.paidToOwner} />
        {row.otherChanges !== 0 ? <SummaryLine label="Other changes" value={row.otherChanges} /> : null}
        <SummaryLine label={row.closingBalance < 0 ? "Owner owes IPS" : "Balance at month end"} strong value={Math.abs(row.closingBalance)} />
      </dl>
      {row.published && row.paidLater > 0 ? (
        <p className="text-sm text-muted-foreground">
          Paid after this month: {formatMoney(row.paidLater)}. {due > 0 ? `Left to pay: ${formatMoney(due)}.` : "Nothing is left to pay for this month."}
        </p>
      ) : null}
      {row.rentPaidToOwner !== 0 ? (
        <p className="text-sm text-muted-foreground">
          The tenant also paid {formatMoney(row.rentPaidToOwner)} straight to the owner. It is not part of the balance.
        </p>
      ) : null}

      <EntryTable entries={own} title="Entries this month" />
      {late.length > 0 ? (
        <EntryTable entries={late} note="These belong to a month that was already published, so they are counted here." title="Corrections from earlier months" />
      ) : null}
      {more ? <p className="text-sm" role="status">Only the first {entries.length} entries are shown. The totals above count all of them.</p> : null}
    </div>
  );
}

function EntryTable({ entries, note, title }: { entries: OwnerStatementEntry[]; note?: string; title: string }) {
  return (
    <section>
      <h3 className="text-sm font-semibold">{title}</h3>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {entries.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No entries.</p> : (
        <div className="mt-2 overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full border-collapse text-[13px] leading-5">
            <caption className="sr-only">{title}</caption>
            <thead className="bg-[var(--table-header-bg)] text-left text-[11px] font-medium text-muted-foreground">
              <tr>
                <th className="px-4 py-2" scope="col">Date</th>
                <th className="px-3 py-2" scope="col">Entry</th>
                <th className="px-3 py-2 text-right" scope="col">Amount</th>
                <th className="px-4 py-2 text-right" scope="col">Change to balance</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr className="border-t border-border align-top" key={entry.id}>
                  <td className="whitespace-nowrap px-4 py-2">{formatCalendarDate(entry.date)}</td>
                  <td className="px-3 py-2">
                    {entry.label} {entry.notClear ? <Badge tone="warning">Not clear</Badge> : null}
                    {entry.note ? <span className="block text-xs text-muted-foreground">{entry.note}</span> : null}
                  </td>
                  <MoneyCell value={entry.amount} />
                  <MoneyCell value={entry.balanceEffect} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SummaryLine({ label, strong, value }: { label: ReactNode; strong?: boolean; value: number }) {
  return (
    <div className={`flex justify-between gap-4 py-1 ${strong ? "mt-1 border-t border-border pt-2 font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{formatMoney(value === 0 ? 0 : value)}</dd>
    </div>
  );
}

function MoneyCell({ strong, value }: { strong?: boolean; value: number }) {
  return <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{formatMoney(value)}</td>;
}

// Unit first. A larger building is easier to find by its name than by a long list of units.
function placeLabel(row: OwnerStatementMonth) {
  return showsUnits(row) ? row.unitLabel! : row.propertyLabel;
}

function showsUnits(row: OwnerStatementMonth) {
  return row.unitLabel !== null && row.unitLabel.split(", ").length <= 3;
}

function detailHref(row: OwnerStatementMonth, month: string) {
  return `/owner-statements?${new URLSearchParams({ month, propertyId: row.propertyId, ownerPersonId: row.ownerPersonId })}`;
}
