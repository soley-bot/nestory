"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/dates/format";
import { formatMoney } from "@/lib/money/format";
import { matchesSearchText } from "@/lib/search/text";
import type { FinanceLease, FinanceOperationsData, OwnerInvoiceSummary, RentGenerationException, TenantInvoiceSummary } from "../finance-operations.types";

export type FinanceWorkItem =
  | { key: string; kind: "setup"; lease: FinanceLease }
  | { key: string; kind: "exception"; exception: RentGenerationException; lease: FinanceLease | null }
  | { key: string; kind: "tenant"; invoice: TenantInvoiceSummary }
  | { key: string; kind: "owner"; invoice: OwnerInvoiceSummary };

export type ReviewFilter = "all" | "billing" | "overdue";

export function workPropertyId(item: FinanceWorkItem) {
  if (item.kind === "setup") return item.lease.propertyId;
  if (item.kind === "exception") return item.exception.propertyId;
  return item.invoice.propertyId;
}

export function isoDayDifference(from: string, to: string) {
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth, toDay] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(toYear!, toMonth! - 1, toDay!) -
      Date.UTC(fromYear!, fromMonth! - 1, fromDay!)) /
      86_400_000,
  );
}

export function isFinanceWorkOverdue(item: FinanceWorkItem, businessDate: string) {
  return (item.kind === "tenant" || item.kind === "owner") && item.invoice.dueDate < businessDate;
}

export function matchesReview(item: FinanceWorkItem, filter: ReviewFilter, businessDate: string) {
  if (filter === "billing") return item.kind === "setup" || item.kind === "exception";
  if (filter === "overdue") return isFinanceWorkOverdue(item, businessDate);
  return true;
}

export function portfolioHref(path: string, search: string, changes: Record<string, string | null>) {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function PortfolioLink({ href, children, onOpen, id }: { href: string; children: ReactNode; onOpen?: () => void; id?: string }) {
  return (
    <Link
      id={id}
      className="inline-flex min-h-9 items-center text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
      href={href}
      prefetch={false}
      onNavigate={event => {
        event.preventDefault();
        onOpen?.();
        window.history.pushState(null, "", href);
      }}
    >
      {children}
    </Link>
  );
}

type PropertyRow = {
  id: string;
  label: string;
  billing: number;
  overdue: number;
  tenantCents: number;
  ownerCents: number;
  oldest: string | null;
};

export function groupPortfolioProperties(items: FinanceWorkItem[], properties: FinanceOperationsData["propertyOptions"], businessDate: string) {
  const rows = new Map<string, PropertyRow>();
  function row(id: string, label: string) {
    let current = rows.get(id);
    if (!current) {
      current = { id, label, billing: 0, overdue: 0, tenantCents: 0, ownerCents: 0, oldest: null };
      rows.set(id, current);
    }
    return current;
  }
  for (const property of properties) row(property.id, property.label);
  let billing = 0;
  let overdue = 0;
  for (const item of items) {
    const label = item.kind === "setup" ? item.lease.propertyLabel : item.kind === "exception" ? item.lease?.propertyLabel : item.invoice.propertyLabel;
    const property = row(workPropertyId(item), label || "Property unavailable");
    if (item.kind === "setup" || item.kind === "exception") {
      property.billing++;
      billing++;
    } else if (isFinanceWorkOverdue(item, businessDate)) {
      property.overdue++;
      overdue++;
      if (!property.oldest || item.invoice.dueDate < property.oldest) property.oldest = item.invoice.dueDate;
      const cents = Math.round(item.invoice.balanceDue * 100);
      if (item.kind === "tenant") property.tenantCents += cents;
      else property.ownerCents += cents;
    }
  }
  const sorted = [...rows.values()].sort((a, b) => b.billing - a.billing
    || (a.oldest ?? "9999").localeCompare(b.oldest ?? "9999") || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return { rows: sorted, billing, overdue, businessDate };
}

export function PortfolioProperties({ portfolio, pathname, search, filter, query, onOpen, hasWork, hasBillingRecords }: {
  portfolio: ReturnType<typeof groupPortfolioProperties>; pathname: string; search: string; filter: ReviewFilter; query: string;
  onOpen: (id: string) => void; hasWork: boolean; hasBillingRecords: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (input.current) input.current.value = query; }, [query]);
  const matching = portfolio.rows.filter(p => matchesSearchText(query, [p.label])
    && (filter !== "billing" || p.billing > 0) && (filter !== "overdue" || p.overdue > 0));
  function setFilter(changes: Record<string, string | null>) {
    window.history.replaceState(null, "", portfolioHref(pathname, search, { ...changes, page: null }));
  }
  const filters = [
    { value: "all", label: "All properties" },
    { value: "billing", label: `Billing issues (${portfolio.billing})` },
    { value: "overdue", label: `Overdue invoices (${portfolio.overdue})` },
  ];
  const headings = ["Billing issues", "Tenant overdue", "Owner overdue", "Oldest overdue"];
  return (
    <section aria-label="Portfolio properties" data-slot="finance-work-surface" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter properties">
          {filters.map(f => (
            <Button
              key={f.value}
              size="sm"
              aria-pressed={f.value === filter}
              variant={f.value === filter ? "default" : "outline"}
              onClick={() => setFilter({ status: f.value === "all" ? null : f.value })}
            >
              {f.label}
            </Button>
          ))}
        </div>
        <Input
          ref={input}
          type="search"
          maxLength={120}
          aria-label="Search properties"
          placeholder="Search properties"
          className="h-9 w-full sm:w-52"
          defaultValue={query}
          onChange={e => setFilter({ q: e.target.value })}
        />
      </div>
      {!hasWork && !query && filter === "all" && (
        <EmptyState
          kind="empty"
          title="No finance work"
          body={hasBillingRecords
            ? "No billing setup issues or unpaid invoices need review."
            : "Lease billing setup and unpaid invoices will appear here when there is work to review."}
        />
      )}
      {matching.length > 0 && (
        <table aria-label="Property review" className="block w-full text-sm sm:table">
          <thead className="sr-only bg-[var(--table-header-bg)] text-xs text-muted-foreground sm:not-sr-only sm:table-header-group">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">Property</th>
              {headings.map(label => (
                <th scope="col" key={label} className="px-3 py-2 text-right font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="block sm:table-row-group">
            {matching.map(property => {
              const age = property.oldest ? isoDayDifference(property.oldest, portfolio.businessDate) : 0;
              const values = [
                property.billing,
                formatMoney(property.tenantCents / 100),
                formatMoney(property.ownerCents / 100),
                property.oldest ? (
                  <time dateTime={property.oldest} title={formatDate(property.oldest)}>
                    {age} {age === 1 ? "day" : "days"}
                  </time>
                ) : "None",
              ];
              return (
                <tr key={property.id} className="grid grid-cols-2 gap-2 border-b py-2 sm:table-row">
                  <th scope="row" className="col-span-2 px-3 text-left font-medium">
                    <PortfolioLink
                      id={`portfolio-property-${property.id}`}
                      href={portfolioHref(pathname, search, { view: "property", propertyId: property.id, page: null })}
                      onOpen={() => onOpen(property.id)}
                    >
                      {property.label}
                    </PortfolioLink>
                  </th>
                  {values.map((value, index) => (
                    <td key={headings[index]} className="px-3 text-left tabular-nums sm:py-2 sm:text-right">
                      <span aria-hidden className="block text-xs text-muted-foreground sm:hidden">{headings[index]}</span>
                      {value}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {matching.length === 0 && (query || filter !== "all") && (
        <EmptyState
          kind="filtered"
          title="No matching properties"
          action={<Button variant="outline" size="sm" onClick={() => setFilter({ q: null, status: null })}>Clear filters</Button>}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">{matching.length} {matching.length === 1 ? "property" : "properties"}</span>
        <PortfolioLink
          id="portfolio-all-items"
          onOpen={() => onOpen("")}
          href={portfolioHref(pathname, search, { view: "items", propertyId: null, page: null })}
        >
          View all open items
        </PortfolioLink>
      </div>
    </section>
  );
}
