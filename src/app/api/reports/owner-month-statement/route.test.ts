import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ build: vi.fn(), download: vi.fn(), member: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ getCurrentUser: mocks.user, getOwnerStatementMembershipForUser: mocks.member }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialDownloadContext: mocks.download }));
vi.mock("@/features/owner-statements/export", () => ({ buildOwnerMonthStatement: mocks.build }));
vi.mock("@/lib/observability/capture-unexpected-server-error", () => ({ captureUnexpectedServerError: vi.fn() }));

const scope = { month: "2026-10", ownerPersonId: "10000000-0000-0000-0000-000000000001", propertyId: "10000000-0000-0000-0000-000000000002" };
const request = (changes: Record<string, string> = {}) =>
  new Request(`http://localhost/api/reports/owner-month-statement?${new URLSearchParams({ ...scope, format: "pdf", ...changes })}`);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "user" });
  mocks.member.mockResolvedValue({ organizationId: "org", organizationName: "Company" });
  mocks.download.mockImplementation((_organization, _request, read) => read());
  mocks.build.mockResolvedValue({ bytes: new Uint8Array([1]), label: "#A1 Tower" });
});

describe("owner month statement download", () => {
  it("sends the member's own company statement as a private file", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(mocks.build).toHaveBeenCalledWith({ id: "org", name: "Company" }, scope, "pdf");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Disposition")).toContain("owner-statement-2026-10--A1-Tower.pdf");
  });

  it("needs a sign-in, permission and a real statement", async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(401);
    mocks.member.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(403);
    expect((await GET(request({ month: "2026-13" }))).status).toBe(400);
    expect((await GET(request({ format: "doc" }))).status).toBe(400);
    mocks.build.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(404);
    mocks.build.mockRejectedValueOnce(new Error("do not add up"));
    expect((await GET(request())).status).toBe(409);
  });
});
