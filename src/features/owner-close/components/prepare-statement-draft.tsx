import { Button } from "@/components/ui/button";
import { ReportActionForm } from "@/features/reports/components/report-remediation-controls";
import { prepareReportDraftAction } from "@/features/reports/remediation-actions";

export function PrepareStatementDraft({ propertyId, ownerPersonId, monthStart, onReviewDeductions }: {
  onReviewDeductions?: () => void;
  propertyId: string;
  ownerPersonId: string;
  monthStart: string;
}) {
  return (
    <ReportActionForm blockedAttemptOperation="owner_statement" action={prepareReportDraftAction} onReviewDeductions={onReviewDeductions} successMessage="Draft prepared. Loading the statement.">
      <input type="hidden" name="propertyId" value={propertyId} />
      <input type="hidden" name="ownerPersonId" value={ownerPersonId} />
      <input type="hidden" name="monthStart" value={monthStart} />
      <input type="hidden" name="currency" value="USD" />
      <input type="hidden" name="idempotencyKey" value="prepare-owner-draft" />
      <Button type="submit" size="sm">Prepare draft</Button>
    </ReportActionForm>
  );
}
