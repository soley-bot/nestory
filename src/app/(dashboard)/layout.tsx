import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/app-shell";
import { AuditDetailsProvider } from "@/components/ui/audit-details";
import { SentryIdentity } from "@/components/observability/sentry-identity";
import { ThemeRuntime } from "@/components/theme-runtime";
import { WorkspacePrivilegedStepUpGate } from "@/features/account/components/workspace-privileged-step-up-gate";
import { getPrivilegedEmailStepUpStatus } from "@/features/auth/privileged-step-up";
import { requireWorkspaceContext } from "@/lib/auth/context";
import { getBusinessDateValue } from "@/lib/dates/business-date";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { getFinancialWriteContext } from "@/lib/finance/financial-write-context.server";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { PilotAttemptMonitor } from "@/lib/observability/blocked-attempt-client";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await requireWorkspaceContext();
  const privilegedRoleHint =
    context.isSuperAdmin ||
    Array.from(context.permissionKeys ?? []).some((permission) =>
      permission.startsWith("finance."),
    );
  // SidebarProvider writes sidebar_state on every toggle; read it back so the
  // rail renders in the state the operator left it, with no flash on load.
  const [cookieStore, stepUpStatus, financialContext] = await Promise.all([
    cookies(),
    privilegedRoleHint ? getPrivilegedEmailStepUpStatus() : null,
    getFinancialWriteContext(context.organizationId),
  ]);
  const sidebarState = cookieStore.get("sidebar_state")?.value;
  const businessClock = new Date();

  return (
    <ThemeRuntime
      organizationId={context.organizationId}
      theme={context.theme}
      userId={context.userId}
    >
      {context.organizationId === PILOT_ORGANIZATION_ID ? <PilotAttemptMonitor /> : null}
      <SentryIdentity
        organizationId={context.organizationId}
        role={context.role}
        userId={context.userId}
      />
      <WorkspacePrivilegedStepUpGate
        organizationName={context.organizationName}
        status={stepUpStatus}
        statusCheckRequired={privilegedRoleHint}
      >
        <BusinessDateProvider
          businessDate={getBusinessDateValue(businessClock, context.operationalTimezone)}
          key={context.organizationId}
          serverTime={businessClock.toISOString()}
          timeZone={context.operationalTimezone}
        >
          <FinancialWriteProvider context={financialContext} organizationId={context.organizationId} key={context.organizationId}>
          <AppShell
            defaultSidebarOpen={sidebarState !== "false"}
            organizationId={context.organizationId}
            organizationName={context.organizationName}
            permissionKeys={[...context.permissionKeys]}
            role={context.role}
            roleKind={context.roleKind}
            roleName={context.roleName}
            theme={context.theme}
            userEmail={context.userEmail}
            userId={context.userId}
          >
            <AuditDetailsProvider visible={context.organizationId !== PILOT_ORGANIZATION_ID}>
              {children}
            </AuditDetailsProvider>
          </AppShell>
          </FinancialWriteProvider>
        </BusinessDateProvider>
      </WorkspacePrivilegedStepUpGate>
    </ThemeRuntime>
  );
}
