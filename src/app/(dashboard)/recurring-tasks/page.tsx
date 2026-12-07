import type { Metadata } from "next";
import { renderMaintenanceRoute } from "@/features/maintenance/maintenance-route";

type RecurringTasksPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default function RecurringTasksPage({
  searchParams,
}: RecurringTasksPageProps) {
  return renderMaintenanceRoute({
    baseReview: "recurring",
    createButtonLabel: "New repeating job",
    defaults: { review: "recurring" },
    emptyLabel: "No repeating jobs found.",
    flowLabel: "Preventive maintenance",
    listLabel: "repeating jobs",
    recordLabel: "repeating job",
    searchParams,
    surfaceVariant: "routine",
    title: "Repeating jobs",
  });
}

export const metadata: Metadata = { title: "Repeating jobs" };
