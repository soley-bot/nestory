import type { Metadata } from "next";
import { getOwnerStatementEntries, getOwnerStatementMonths } from "@/features/owner-statements/data";
import { OwnerStatementsScreen } from "@/features/owner-statements/owner-statements-screen";
import { requireFinanceContext } from "@/lib/auth/context";
import { getBusinessMonthValue } from "@/lib/dates/business-date";

type OwnerStatementsPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function OwnerStatementsPage({ searchParams }: OwnerStatementsPageProps) {
  const context = await requireFinanceContext();
  const query = (await searchParams) ?? {};
  const currentMonth = getBusinessMonthValue(new Date(), context.operationalTimezone);
  const month = typeof query.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month) ? query.month : currentMonth;
  const rows = await getOwnerStatementMonths(context.organizationId, month);
  const row = rows.find((item) => item.propertyId === query.propertyId && item.ownerPersonId === query.ownerPersonId);
  const detail = row
    ? { ...(await getOwnerStatementEntries(context.organizationId, { month, ownerPersonId: row.ownerPersonId, propertyId: row.propertyId })), row }
    : undefined;

  return (
    <OwnerStatementsScreen
      canReadReports={context.capabilities.canReadFinanceReports}
      currentMonth={currentMonth}
      detail={detail}
      month={month}
      rows={rows}
    />
  );
}

export const metadata: Metadata = { title: "Owner statements" };
