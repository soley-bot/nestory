import { createHash } from "node:crypto";
import { getCurrentUser, getWorkspaceMembershipForUser } from "@/lib/auth/context";
import { parseBlockedAttempt } from "@/lib/observability/blocked-attempt";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024;
const WINDOW_MS = 60_000;
const MAX_ACCOUNTS = 1000;
// Instance-local abuse protection; this is deliberately not a durable event store.
const budgets = new Map<string, { until: number; count: number }>();

function response(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

function consumeBudget(account: string) {
  const now = Date.now();
  for (const [key, budget] of budgets) {
    if (budget.until <= now) budgets.delete(key);
  }
  const budget = budgets.get(account);
  if (budget) {
    if (budget.count >= 30) return false;
    budget.count += 1;
  } else {
    if (budgets.size >= MAX_ACCOUNTS) return false;
    budgets.set(account, { until: now + WINDOW_MS, count: 1 });
  }
  return true;
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  let size = 0;
  const chunks: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Body timeout")), 2000);
  });
  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), timeout]);
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error("Body too large");
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}

export async function POST(request: Request) {
  try {
    const origin = new URL(request.url).origin;
    if (request.headers.get("origin") !== origin ||
        (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
      return response(403);
    }
    if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      return response(415);
    }
    const length = request.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
      return response(413);
    }
    const user = await getCurrentUser();
    if (!user) return response(401);
    const membership = await getWorkspaceMembershipForUser(user.id);
    if (membership?.organizationId !== PILOT_ORGANIZATION_ID) return response(403);
    const account = createHash("sha256").update(user.id.toLowerCase()).digest("hex");
    if (!consumeBudget(account)) return response(429);
    const attempt = parseBlockedAttempt(await readBody(request));
    if (!attempt) return response(400);
    // Construct explicitly: neither request data nor extra parser fields can leak.
    try {
      console.warn("nestory.pilot_blocked " + JSON.stringify({
        account, operation: attempt.operation, reason: attempt.reason, stage: attempt.stage,
      }));
    } catch {
      // Telemetry must never create a second failure for staff.
    }
    return response(204);
  } catch {
    // Never echo/log auth, parsing, or transport exceptions.
    return response(400);
  }
}
