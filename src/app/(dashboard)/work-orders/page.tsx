import type { Metadata } from "next";
import { renderMaintenanceRoute } from "@/features/maintenance/maintenance-route";

type WorkOrdersPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function WorkOrdersPage({ searchParams }: WorkOrdersPageProps) {
  return renderMaintenanceRoute({
    baseReview: "work_orders",
    createButtonLabel: "New job",
    defaults: { review: "work_orders" },
    emptyLabel: "No jobs found.",
    flowLabel: "Execution queue",
    listLabel: "jobs",
    recordLabel: "job",
    searchParams,
    surfaceVariant: "board",
    title: "Work orders",
  });
}

export const metadata: Metadata = { title: "Work orders" };
