import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/context", () => ({ requireUser: vi.fn() }));

import NoAccessPage from "@/app/no-access/page";

describe("NoAccessPage", () => {
  it("directs an unlinked account to Workspace Access", async () => {
    const html = renderToStaticMarkup(await NoAccessPage({}));

    expect(html).toContain("An admin must add this email first");
    expect(html).not.toContain("Users &amp; Roles");
  });

  it("keeps the unlinked wording when no reason is supplied", async () => {
    const html = renderToStaticMarkup(
      await NoAccessPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain("not linked to this app");
    expect(html).toContain("Use another account");
  });

  it("sends a member who only lacks one page back inside the app", async () => {
    await expect(
      NoAccessPage({ searchParams: Promise.resolve({ reason: "capability" }) }),
    ).rejects.toThrow("NEXT_REDIRECT");
  });

  it("ignores an unrecognized reason rather than trusting it", async () => {
    const html = renderToStaticMarkup(
      await NoAccessPage({ searchParams: Promise.resolve({ reason: "anything-else" }) }),
    );

    expect(html).toContain("not linked to this app");
  });

  it("tells a member the system was busy instead of saying they have no access", async () => {
    const html = renderToStaticMarkup(
      await NoAccessPage({ searchParams: Promise.resolve({ reason: "busy" }) }),
    );

    expect(html).toContain("Your access has not changed");
    expect(html).toContain('href="/workspace"');
    expect(html).not.toContain("not linked to this workspace");
  });
});
