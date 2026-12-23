import type { Metadata } from "next";
import { TodayScreen } from "@/features/today/components/today-screen";
import { getTodayData } from "@/features/today/data/today";
import { parseTodayView } from "@/features/today/today.types";
import { requireSuperAdminContext } from "@/lib/auth/context";

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  const context = await requireSuperAdminContext();
  const { view } = await searchParams;
  return <TodayScreen data={await getTodayData(context.organizationId)} initialView={parseTodayView(view)} />;
}

export const metadata: Metadata = { title: "Today" };
