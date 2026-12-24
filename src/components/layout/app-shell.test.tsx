/* @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/layout/app-shell";

const navigation = vi.hoisted(() => ({ pathname: "/people" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/features/auth/actions", () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  navigation.pathname = "/people";
});

afterEach(cleanup);

describe("AppShell Shadcn dashboard block", () => {
  it("keeps one vertical application scroll owner", () => {
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);

    const content = document.querySelector('[data-slot="app-shell-content"]');
    expect(content?.className).toContain("overflow-y-auto");
    expect(document.querySelectorAll('[data-scroll-owner="application"]')).toHaveLength(1);
    expect(content?.getAttribute("data-scroll-owner")).toBe("application");
  });

  it.each([
    ["super_admin", "/overview"],
    ["finance_manager", "/no-access"],
    ["finance_member", "/no-access"],
    ["operations_manager", "/no-access"],
    ["operations_member", "/no-access"],
  ] as const)("links %s users to their workspace entry", (role, href) => {
    render(<AppShell role={role}><div>Workspace content</div></AppShell>);
    const brandLink = screen.getByRole("link", { name: /Nestory/ });
    expect(brandLink.getAttribute("href")).toBe(href);
  });

  it("renders the eight admin destinations in the official sidebar menu", () => {
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    expect(screen.getByRole("button", { name: "Expand Finance navigation" })).toBeTruthy();
    for (const label of ["Overview", "Properties", "People", "Maintenance", "Files & history", "Reports", "Settings"]) {
      expect(screen.getByRole("link", { name: label })).toBeTruthy();
    }
  });

  it("uses the dashboard block quick-create action", () => {
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    fireEvent.keyDown(screen.getByRole("button", { name: "Add" }), { key: "Enter" });
    expect(screen.getAllByRole("menuitem").map((item) => [item.textContent, item.getAttribute("href")])).toEqual([
      ["New rental", "/properties/setup"],
      ["Owner", "/owners?action=create"],
      ["Property", "/properties?action=create"],
      ["Unit", "/units?action=create"],
      ["Lease", "/leases?action=create"],
    ]);
  });

  it("exposes deep Finance, Maintenance, and Records destinations from desktop domain groups", () => {
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);

    for (const domain of ["Finance", "Maintenance", "Files & history"]) {
      fireEvent.click(
        screen.getByRole("button", { name: `Expand ${domain} navigation` }),
      );
    }

    for (const label of [
      "To do",
      "Rent",
      "Expenses",
      "Owner accounts",
      "Petty cash & accounts",
      "Repair jobs",
      "My jobs",
      "Repeating jobs",
      "Inspections",
      "Work orders",
      "Timeline",
      "Property timeline",
      "Maintenance timeline",
      "Financial timeline",
      "Documents",
      "Import",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeTruthy();
    }

    const financePages = screen.getByRole("list", { name: "Finance pages" });
    expect(
      within(financePages)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "To do",
      "Rent",
      "Expenses",
      "Owner accounts",
      "Petty cash & accounts",
    ]);
  });

  it("names the Properties and People links after their pages", () => {
    navigation.pathname = "/overview";
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);

    for (const domain of ["Properties", "People"]) {
      fireEvent.click(
        screen.getByRole("button", { name: `Expand ${domain} navigation` }),
      );
    }

    for (const label of [
      "Properties",
      "Units",
      "Leases",
      "People",
      "Tenants",
      "Owners",
      "Vendors",
      "Staff",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeTruthy();
    }

    expect(screen.getAllByRole("link", { name: "Properties" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "People" })).toHaveLength(1);
  });

  it("shows one selected state when the current page is inside an expanded domain", () => {
    navigation.pathname = "/properties";
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);

    const properties = screen.getByRole("link", { name: "Properties menu" });
    const register = screen.getByRole("link", { name: "Properties" });

    expect(properties.closest('[data-active="true"]')).toBeNull();
    expect(properties.getAttribute("aria-current")).toBeNull();
    expect(register.closest('[data-active="true"]')).not.toBeNull();
    expect(register.getAttribute("aria-current")).toBe("page");
  });

  it("gives a Finance reviewer permission-first Finance navigation", () => {
    navigation.pathname = "/finance";
    render(
      <AppShell
        permissionKeys={["leases.view", "finance.view", "finance.publish"]}
        roleKind="custom"
        roleName="Finance Reviewer"
      >
        <div>Workspace content</div>
      </AppShell>,
    );

    expect(screen.getByRole("link", { name: "To do" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Petty cash & accounts" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Expand Properties navigation" }),
    );
    expect(
      screen.getByRole("link", { name: "Leases" }).getAttribute("href"),
    ).toBe("/leases");
    expect(screen.queryByRole("link", { name: "Rent policy" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Repair jobs" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Timeline" })).toBeNull();
  });

  it("keeps a Finance submitter aligned with readable finance routes", () => {
    navigation.pathname = "/finance";
    render(
      <AppShell
        permissionKeys={["leases.view", "finance.view", "finance.submit_expenses"]}
        roleKind="custom"
        roleName="Finance Submitter"
      >
        <div>Workspace content</div>
      </AppShell>,
    );

    expect(screen.getByRole("link", { name: "To do" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Rent" }).getAttribute("href")).toBe("/rent-income");
    expect(screen.getByRole("link", { name: "Expenses" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Owner accounts" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Petty cash & accounts" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Petty cash" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Ledger" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Expand Properties navigation" }),
    );
    expect(screen.getByRole("link", { name: "Leases" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Rent policy" })).toBeNull();
  });

  it("makes Reports discoverable only with Finance publish", () => {
    const { rerender } = render(
      <AppShell permissionKeys={["finance.view", "finance.publish"]} roleKind="custom" roleName="Publisher"><div>Workspace content</div></AppShell>,
    );
    expect(screen.getByRole("link", { name: /Reports/ }).getAttribute("href")).toBe(
      "/reports",
    );

    rerender(<AppShell permissionKeys={["finance.view"]} roleKind="custom" roleName="Finance Viewer"><div>Workspace content</div></AppShell>);
    expect(screen.queryByRole("link", { name: /Reports/ })).toBeNull();

    rerender(<AppShell permissionKeys={["maintenance.view"]} roleKind="custom" roleName="Maintenance Viewer"><div>Workspace content</div></AppShell>);
    expect(screen.queryByRole("link", { name: /Reports/ })).toBeNull();
  });

  it("limits a Maintenance completer deep navigation to My work", () => {
    navigation.pathname = "/tasks";
    render(<AppShell permissionKeys={["maintenance.view", "maintenance.complete"]} roleKind="custom" roleName="Caretaker"><div>Workspace content</div></AppShell>);

    expect(screen.getByRole("link", { name: "My jobs" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Repair jobs" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Work orders" })).toBeNull();
  });

  it("expands the active domain and marks its child current", () => {
    navigation.pathname = "/ledger";
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);

    expect(
      screen
        .getByRole("button", { name: "Collapse Finance navigation" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      screen.getByRole("link", { name: "Petty cash & accounts" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("marks only Advanced current on its finance subroute", () => {
    navigation.pathname = "/finance/advanced";
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    expect(screen.getByRole("link", { name: "Petty cash & accounts" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "To do" }).getAttribute("aria-current")).toBeNull();
  });

  it.each([
    ["/maintenance", "Repair jobs"],
    ["/recurring-tasks", "Repeating jobs"],
    ["/inspections", "Inspections"],
    ["/work-orders", "Work orders"],
  ])("keeps Maintenance management navigation active on %s", (pathname, child) => {
    navigation.pathname = pathname;
    render(<AppShell permissionKeys={["maintenance.view", "maintenance.create_assign", "maintenance.complete", "maintenance.review"]} roleKind="custom" roleName="Maintenance Lead"><div>Workspace content</div></AppShell>);

    expect(
      screen
        .getByRole("button", { name: "Collapse Maintenance navigation" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      screen.getByRole("link", { name: child }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it.each([
    "super_admin",
    "finance_manager",
    "finance_member",
    "operations_manager",
    "operations_member",
  ] as const)("offers personal display theme control to %s", (role) => {
    const theme = { accentPreset: "neutral" as const, accentSeed: null, mode: "system" as const };
    render(
      <AppShell organizationId="org-1" role={role} theme={theme} userId="user-1">
        <div>Workspace content</div>
      </AppShell>,
    );
    expect(screen.getByRole("button", { name: "Display theme" })).toBeTruthy();
  });

  it("marks the matching child active without duplicating the group selected state", () => {
    navigation.pathname = "/people/person-1";
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    const people = screen.getByRole("link", { name: "People menu" });
    const directory = screen.getByRole("link", { name: "People" });

    expect(people.closest('[data-active="true"]')).toBeNull();
    expect(people.getAttribute("aria-current")).toBeNull();
    expect(directory.closest('[data-active="true"]')).not.toBeNull();
    expect(directory.getAttribute("aria-current")).toBe("page");
  });

  it("owns canonical Settings routes without treating Account as Settings", () => {
    navigation.pathname = "/settings/access";
    const { rerender } = render(
      <AppShell role="super_admin"><div>Workspace content</div></AppShell>,
    );
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(settingsLink.closest('[data-active="true"]')).not.toBeNull();

    navigation.pathname = "/account";
    rerender(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    expect(settingsLink.closest('[data-active="true"]')).toBeNull();
  });

  it("keeps branch-scoped users out of admin destinations", () => {
    render(<AppShell permissionKeys={["maintenance.view", "maintenance.create_assign"]} roleKind="custom" roleName="Maintenance Lead"><div>Workspace content</div></AppShell>);
    expect(screen.queryByRole("link", { name: /Settings/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Maintenance/ })).toBeTruthy();
  });

  it.each(["Finance Reviewer", "Finance Submitter"] as const)(
    "gives %s a Finance-only global destination",
    (roleName) => {
      render(<AppShell permissionKeys={["finance.view"]} roleKind="custom" roleName={roleName}><div>Workspace content</div></AppShell>);

      fireEvent.click(screen.getByRole("button", { name: "Expand Finance navigation" }));
      expect(screen.getByRole("link", { name: "To do" }).getAttribute("href")).toBe(
        "/finance",
      );
      expect(screen.queryByRole("link", { name: /Maintenance/ })).toBeNull();
      expect(screen.queryByRole("link", { name: /Settings/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    },
  );

  it("gives Maintenance management a responsibility-led domain", () => {
    navigation.pathname = "/maintenance";
    render(<AppShell permissionKeys={["maintenance.view", "maintenance.create_assign"]} roleKind="custom" roleName="Maintenance Lead"><div>Workspace content</div></AppShell>);

    expect(screen.getByRole("link", { name: "Maintenance" }).getAttribute("href")).toBe(
      "/maintenance",
    );
    expect(screen.getByRole("link", { name: "Repair jobs" })).toBeTruthy();
  });

  it("keeps global search and routed content inside the sidebar inset", () => {
    render(<AppShell role="super_admin"><div>Workspace content</div></AppShell>);
    expect(screen.getByRole("button", { name: "Search or jump" })).toBeTruthy();
    expect(screen.getByText("Workspace content").closest('[data-slot="sidebar-inset"]')).not.toBeNull();
  });
});
