/* @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getFinancialWriteContext,
  getPrivilegedEmailStepUpStatus,
  requireWorkspaceContext,
  routerRefresh,
} = vi.hoisted(() => ({
    getFinancialWriteContext: vi.fn(),
    getPrivilegedEmailStepUpStatus: vi.fn(),
    requireWorkspaceContext: vi.fn(),
    routerRefresh: vi.fn(),
  }));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(() => undefined) })),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));
vi.mock("@/lib/auth/context", () => ({ requireWorkspaceContext }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({
  getFinancialWriteContext,
}));
vi.mock("@/features/auth/privileged-step-up", () => ({
  getPrivilegedEmailStepUpStatus,
  requestPrivilegedEmailStepUpAction: vi.fn(async () => ({})),
  verifyPrivilegedEmailStepUpAction: vi.fn(async () => ({})),
}));
vi.mock("@/components/observability/sentry-identity", () => ({
  SentryIdentity: () => null,
}));
vi.mock("@/components/theme-runtime", () => ({
  ThemeRuntime: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));

import DashboardLayout from "@/app/(dashboard)/layout";
import { FinancialForm } from "@/lib/finance/financial-write-provider";
import { AuditDetails } from "@/components/ui/audit-details";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

const financialContext = {
  generation: 3,
  status: "open",
  financial_start_date: "2026-10-01",
  enforced: true,
} as const;

const unverifiedStatus = {
  canRequestAt: null,
  email: "operator@example.com",
  enforcementEnabled: true,
  required: true,
  verified: false,
  verifiedUntil: null,
};

describe("DashboardLayout privileged email gate", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    getPrivilegedEmailStepUpStatus.mockReset();
    requireWorkspaceContext.mockReset();
    routerRefresh.mockReset();
    getFinancialWriteContext.mockReset();
    getFinancialWriteContext.mockResolvedValue(financialContext);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        organizationId: "00000000-0000-0000-0000-000000000041",
        context: financialContext,
      }),
    })));
    requireWorkspaceContext.mockResolvedValue({
      isSuperAdmin: true,
      organizationId: "00000000-0000-0000-0000-000000000041",
      organizationName: "Pilot",
      permissionKeys: new Set<string>(),
      role: "super_admin",
      roleKind: "super_admin",
      theme: { accentPreset: "neutral", mode: "system" },
      userEmail: "operator@example.com",
      userId: "b1000000-0000-0000-0000-000000000001",
    });
  });

  it("requires verification before rendering workspace forms for an unverified privileged session", async () => {
    getPrivilegedEmailStepUpStatus.mockResolvedValue(unverifiedStatus);

    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Verify this session" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Email a code" })).not.toBeNull();
    expect(screen.getByText("Tenant and lease form")).not.toBeNull();
    expect(screen.getByTestId("workspace-content").hasAttribute("inert")).toBe(
      true,
    );
  });

  it("does not evaluate step-up status for an ordinary dashboard role", async () => {
    requireWorkspaceContext.mockResolvedValue({
      isSuperAdmin: false,
      organizationId: "00000000-0000-0000-0000-000000000041",
      organizationName: "Pilot",
      permissionKeys: new Set<string>(["people.read"]),
      role: "custom",
      roleKind: "custom",
      roleName: "Operations lead",
      theme: { accentPreset: "neutral", mode: "system" },
      userEmail: "operator@example.com",
      userId: "b1000000-0000-0000-0000-000000000001",
    });
    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    expect(getPrivilegedEmailStepUpStatus).not.toHaveBeenCalled();
    expect(screen.getByText("Tenant and lease form")).not.toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Verify this session" }),
    ).toBeNull();
  });

  it("binds workspace forms to the financial generation read by the layout", async () => {
    getPrivilegedEmailStepUpStatus.mockResolvedValue(null);
    render(await DashboardLayout({
      children: <FinancialForm aria-label="Transaction"><button type="submit">Save</button></FinancialForm>,
    }));

    expect(getFinancialWriteContext).toHaveBeenCalledWith("00000000-0000-0000-0000-000000000041");
    const form = screen.getByRole("form", { name: "Transaction" }) as HTMLFormElement;
    expect(new FormData(form).get("__financialGeneration")).toBe("3");
  });

  it.each([
    { organizationId: PILOT_ORGANIZATION_ID, visible: false },
    { organizationId: "another-workspace", visible: true },
  ])("sets technical-detail visibility to $visible for $organizationId", async ({ organizationId, visible }) => {
    const context = await requireWorkspaceContext();
    requireWorkspaceContext.mockResolvedValue({ ...context, organizationId });
    getPrivilegedEmailStepUpStatus.mockResolvedValue(null);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ organizationId, context: financialContext }) })));

    render(await DashboardLayout({ children: <>
      <button type="button">Review transactions</button>
      <AuditDetails label="Technical details" entries={[{ label: "Input hash", value: "synthetic-input-hash" }]} />
      <AuditDetails entries={[{ label: "Source code", value: "synthetic-source-code" }]} />
    </> }));

    expect(screen.getByRole("button", { name: "Review transactions" })).toBeTruthy();
    expect(Boolean(screen.queryByText("Technical details"))).toBe(visible);
    expect(Boolean(screen.queryByText("Audit details"))).toBe(visible);
    expect(Boolean(screen.queryByText("synthetic-input-hash"))).toBe(visible);
    expect(Boolean(screen.queryByText("synthetic-source-code"))).toBe(visible);
  });

  it("shows the reset pause when the layout reads a frozen financial context", async () => {
    getPrivilegedEmailStepUpStatus.mockResolvedValue(null);
    getFinancialWriteContext.mockResolvedValue({ ...financialContext, status: "frozen" });
    render(await DashboardLayout({ children: <div>Workspace navigation</div> }));

    expect(screen.getByText("Financial changes and reports are paused while this workspace is being reset.")).not.toBeNull();
    expect(screen.getByText("Workspace navigation")).not.toBeNull();
  });

  it.each([
    ["disabled enforcement", { ...unverifiedStatus, enforcementEnabled: false }],
    [
      "an active grant",
      { ...unverifiedStatus, verified: true },
    ],
  ])("renders workspace forms with %s", async (_label, status) => {
    getPrivilegedEmailStepUpStatus.mockResolvedValue(status);

    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    expect(screen.getByText("Tenant and lease form")).not.toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Verify this session" }),
    ).toBeNull();
  });

  it("keeps Pilot available without polling when status is temporarily unavailable", async () => {
    vi.useFakeTimers();
    getPrivilegedEmailStepUpStatus.mockResolvedValue(null);

    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    expect(screen.getByText("Tenant and lease form")).not.toBeNull();
    expect(screen.queryByText("Security verification unavailable")).toBeNull();

    await act(async () => vi.advanceTimersByTime(120_001));

    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("preserves in-progress form data when refreshed status requires verification", async () => {
    getPrivilegedEmailStepUpStatus.mockResolvedValue({
      ...unverifiedStatus,
      verified: true,
    });
    const initialLayout = await DashboardLayout({
      children: (
        <label>
          Tenant name
          <input aria-label="Tenant name" defaultValue="" />
        </label>
      ),
    });
    const { rerender } = render(initialLayout);
    const tenantName = screen.getByLabelText("Tenant name") as HTMLInputElement;
    fireEvent.change(tenantName, { target: { value: "Real Pilot tenant" } });

    getPrivilegedEmailStepUpStatus.mockResolvedValue(unverifiedStatus);
    rerender(
      await DashboardLayout({
        children: (
          <label>
            Tenant name
            <input aria-label="Tenant name" defaultValue="" />
          </label>
        ),
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Verify this session" }),
    ).not.toBeNull();
    expect(screen.getByLabelText("Tenant name")).toBe(tenantName);
    expect(tenantName.value).toBe("Real Pilot tenant");
    expect(screen.getByTestId("workspace-content").hasAttribute("inert")).toBe(
      true,
    );
  });

  it("does not poll a disabled-policy layout", async () => {
    vi.useFakeTimers();
    getPrivilegedEmailStepUpStatus.mockResolvedValue({
      ...unverifiedStatus,
      enforcementEnabled: false,
    });

    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    await act(async () => vi.advanceTimersByTime(120_001));

    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("does not poll a verified session", async () => {
    vi.useFakeTimers();
    getPrivilegedEmailStepUpStatus.mockResolvedValue({
      ...unverifiedStatus,
      verified: true,
    });

    render(
      await DashboardLayout({
        children: <div>Tenant and lease form</div>,
      }),
    );

    await act(async () => vi.advanceTimersByTime(120_001));

    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
