import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/context", () => ({ requireWorkspaceContext: vi.fn() }));

import NoPermissionPage from "@/app/(dashboard)/no-permission/page";
import { capabilityArea, permissionArea } from "@/lib/auth/no-permission";

const render = async (area?: string) =>
  renderToStaticMarkup(await NoPermissionPage({ searchParams: Promise.resolve({ area }) }));

describe("NoPermissionPage", () => {
  it("names the area, who can add it, and a way back", async () => {
    const html = await render("money");
    expect(html).toContain("this part of Money");
    expect(html).toContain("An admin can add it in Settings, then Access.");
    expect(html).toContain('href="/workspace"');
  });

  it("does not repeat an unknown area from the address", async () => {
    const html = await render("toString");
    expect(html).toContain("Your login does not include this page.");
    expect(html).not.toContain("toString");
  });

  it("maps permissions and capabilities to the menu name", () => {
    expect(permissionArea("finance.view")).toBe("money");
    expect(permissionArea("leases.view")).toBe("leases");
    expect(capabilityArea("canManageAccess")).toBe("settings");
    expect(capabilityArea("canReadFinance")).toBe("money");
  });
});
