import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { getCurrentUser, getWorkspaceMembershipForUser } from "@/lib/auth/context";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

vi.mock("@/lib/auth/context", () => ({
  getCurrentUser: vi.fn(), getWorkspaceMembershipForUser: vi.fn(),
}));

const attempt = { operation: "payment_fix", reason: "future_date", stage: "validation" };
const origin = "https://pilot.nestory.app";
let sequence = 0;
let userId: string;

function request(body = JSON.stringify(attempt), headers: Record<string, string> = {}) {
  return new Request(`${origin}/api/workspace/blocked-attempt`, {
    method: "POST", body,
    headers: { origin, "content-type": "application/json", ...headers },
  });
}

describe("POST /api/workspace/blocked-attempt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userId = `ABCDEF00-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
    vi.mocked(getCurrentUser).mockResolvedValue({ id: userId });
    vi.mocked(getWorkspaceMembershipForUser).mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID } as never);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("logs only the verified lowercase account hash and allowlisted fields", async () => {
    const result = await POST(request(undefined, { referer: `${origin}/private?id=sensitive` }));
    expect(result.status).toBe(204);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(getWorkspaceMembershipForUser).toHaveBeenCalledWith(userId);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("nestory.pilot_blocked " + JSON.stringify({
      account: createHash("sha256").update(userId.toLowerCase()).digest("hex"), ...attempt,
    }));
  });

  it.each<Record<string, string>>([
    { origin: "https://evil.invalid" }, { origin: "null" }, { origin: "" },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" },
  ])("rejects cross-origin or absent-origin requests before authentication: %j", async (headers) => {
    expect((await POST(request(undefined, headers))).status).toBe(403);
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("does not log anonymous requests", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
    expect(getWorkspaceMembershipForUser).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([null, { organizationId: "another-organization" }])("does not log without Pilot membership: %j", async (membership) => {
    vi.mocked(getWorkspaceMembershipForUser).mockResolvedValue(membership as never);
    expect((await POST(request())).status).toBe(403);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each(["{", "null", "[]", "{}", JSON.stringify({ ...attempt, reason: "private text" }),
    JSON.stringify({ ...attempt, account: "forged" })])("does not log malformed payload: %s", async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("rejects non-JSON and excessive declared length before authentication", async () => {
    expect((await POST(request(undefined, { "content-type": "text/plain" }))).status).toBe(415);
    expect((await POST(request(undefined, { "content-length": "1025" }))).status).toBe(413);
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("bounds actual bytes even with missing or forged content length", async () => {
    const oversized = JSON.stringify({ ...attempt, data: "x".repeat(1100) });
    expect((await POST(request(oversized))).status).toBe(400);
    expect((await POST(request(oversized, { "content-length": "1" }))).status).toBe(400);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("cancels a stalled body without logging", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const req = request();
    Object.defineProperty(req, "body", { value: new ReadableStream({ cancel }) });
    const pending = POST(req);
    await vi.advanceTimersByTimeAsync(2001);
    expect((await pending).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("caps repeated account events and permits a new window", async () => {
    vi.useFakeTimers();
    for (let i = 0; i < 30; i++) expect((await POST(request())).status).toBe(204);
    expect((await POST(request())).status).toBe(429);
    expect(console.warn).toHaveBeenCalledTimes(30);
    await vi.advanceTimersByTimeAsync(60_001);
    expect((await POST(request())).status).toBe(204);
  });

  it("does not expose or log auth errors", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(new Error("private auth information"));
    const result = await POST(request());
    expect(result.status).toBe(400);
    expect(await result.text()).toBe("");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("isolates logger failures", async () => {
    vi.mocked(console.warn).mockImplementation(() => { throw new Error("logging unavailable"); });
    expect((await POST(request())).status).toBe(204);
  });
});
