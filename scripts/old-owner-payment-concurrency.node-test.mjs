import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

import { selectLocalDatabaseContainer } from "./load-test-fixture.mjs";

// Two real database sessions record the same old owner payment. Every test makes
// its own example organization and leaves other rows alone.
const repoRoot = path.resolve(import.meta.dirname, "..");
const listed = spawnSync("docker", ["ps", "--filter", "name=^/supabase_db_", "--format", "{{.Names}}"],
  { cwd: repoRoot, encoding: "utf8", shell: false });
assert.equal(listed.status, 0, listed.stderr);
const container = selectLocalDatabaseContainer(repoRoot,
  listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
const psql = ["exec", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c"];

function run(sql) {
  const result = spawnSync("docker", [...psql, sql], { cwd: repoRoot, encoding: "utf8", shell: false, timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function start(sql) {
  const child = spawn("docker", [...psql, sql], { cwd: repoRoot, shell: false });
  const session = { closed: false, status: null, output: "" };
  child.stdout.on("data", (chunk) => { session.output += chunk; });
  child.stderr.on("data", (chunk) => { session.output += chunk; });
  session.done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) => { session.closed = true; session.status = status; resolve(); });
  });
  return session;
}

async function waitFor(session, marker) {
  const deadline = performance.now() + 15_000;
  while (!session.output.includes(marker)) {
    assert.ok(!session.closed && performance.now() < deadline, `no ${marker}: ${session.output}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const month = "(date_trunc('month', current_date) - interval '2 months')::date";

/** One property with 500.00 received for its owner in an ended month. */
function makeCase() {
  const id = Object.fromEntries(["org", "staff", "property", "owner"].map((name) => [name, randomUUID()]));
  run(`BEGIN; SET LOCAL session_replication_role = replica;
    INSERT INTO auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
      VALUES ('${id.staff}', 'authenticated', 'authenticated', '${id.staff}@test.invalid', '{}', '{}');
    INSERT INTO public.organizations(id, name, slug) VALUES ('${id.org}', 'Old payment example', 'old-payment-${id.org}');
    INSERT INTO public.organization_members(organization_id, user_id, role) VALUES ('${id.org}', '${id.staff}', 'super_admin');
    INSERT INTO public.properties(id, organization_id, name, code, property_type)
      VALUES ('${id.property}', '${id.org}', 'Example home', 'OLD-1', 'apartment');
    INSERT INTO public.people(id, organization_id, display_name) VALUES ('${id.owner}', '${id.org}', 'Example owner');
    INSERT INTO public.person_roles(organization_id, person_id, role, status) VALUES ('${id.org}', '${id.owner}', 'owner', 'active');
    INSERT INTO public.property_owners(organization_id, property_id, person_id, ownership_percent, is_primary, started_on)
      VALUES ('${id.org}', '${id.property}', '${id.owner}', 100, true, ${month} - 365);
    COMMIT;`);
  const scope = `'${id.org}', '${id.property}', '${id.owner}', 'USD'`;
  const asStaff = (command, before = "") => `BEGIN; SET LOCAL statement_timeout = '15s'; ${before}
    SELECT set_config('request.jwt.claim.sub', '${id.staff}', true); SET LOCAL ROLE authenticated; ${command} COMMIT;`;
  run(asStaff(`SELECT public.record_owner_contribution(${scope}, ${month} + 9, 500, 'Example money', 'money-${id.org}');`));
  return {
    asStaff,
    old: (key) => `SELECT public.record_old_owner_payment(${scope}, 100, ${month} + 19, 'Example', '${key}-${id.org}', ${month});`,
    ordinary: (key) => `SELECT public.record_owner_distribution(${scope}, 100, ${month} + 19, 'Example', '${key}-${id.org}');`,
    saved: () => run(`SELECT coalesce(string_agg(split_part(idempotency_key, '-', 1), ',' ORDER BY created_at), 'none')
      FROM public.property_withdrawals WHERE organization_id = '${id.org}';`),
    held: () => run(`SELECT sum(signed_amount) FROM public.owner_component_movements
      WHERE organization_id = '${id.org}' AND component = 'ips_held_owner_cash';`),
  };
}

// Only the session that runs this sees the paused copy, because it never
// commits. It stops after the month check and before the payment.
const pauseAfterCheck = `DO $copy$
  DECLARE v_source text; v_save text := 'v_result := public.record_owner_distribution';
  BEGIN
    SELECT pg_get_functiondef(oid) INTO STRICT v_source FROM pg_proc WHERE proname = 'record_old_owner_payment';
    IF strpos(v_source, v_save) = 0 THEN RAISE EXCEPTION 'pause point not found'; END IF;
    EXECUTE replace(v_source, v_save, 'RAISE NOTICE ''month_checked''; PERFORM pg_sleep(3); ' || v_save);
  END $copy$;`;

for (const [name, kind] of [["the same old payment", "old"], ["a normal payment in that month", "ordinary"]]) {
  test(`refuses an old payment when someone else saves ${name} after the month check`, async () => {
    const example = makeCase();
    const first = start(example.asStaff(example.old("a"), pauseAfterCheck));
    await waitFor(first, "month_checked");
    run(example.asStaff(example[kind]("b")));
    assert.equal(first.closed, false, "the first session must still be waiting");
    await first.done;
    assert.notEqual(first.status, 0, first.output);
    assert.match(first.output, /old_owner_payment_already_recorded/);
    assert.equal(example.saved(), "b");
    assert.equal(example.held(), "400.00");
  });
}

test("saves one payment when two people press save together", async () => {
  const example = makeCase();
  const sessions = ["a", "b", "c", "d"].map((key) => start(example.asStaff(example.old(key))));
  await Promise.all(sessions.map((session) => session.done));
  assert.equal(sessions.filter((session) => session.status === 0).length, 1, sessions.map((session) => session.output).join("\n"));
  for (const session of sessions.filter((item) => item.status !== 0)) {
    assert.match(session.output, /old_owner_payment_already_recorded|owner_distribution_sources_changed/);
  }
  assert.equal(example.saved().split(",").length, 1);
  assert.equal(example.held(), "400.00");
});

test("returns the saved payment when the same request is sent again", () => {
  const example = makeCase();
  const payment = (output) => output.match(/"property_withdrawal_id": "([0-9a-f-]{36})"/)?.[1];
  const first = payment(run(example.asStaff(example.old("a"))));
  assert.ok(first);
  assert.equal(payment(run(example.asStaff(example.old("a")))), first);
  assert.equal(example.saved(), "a");
});

test("still allows several normal payments in one month", () => {
  const example = makeCase();
  run(example.asStaff(example.old("a")));
  run(example.asStaff(example.ordinary("b")));
  run(example.asStaff(example.ordinary("c")));
  assert.equal(example.saved(), "a,b,c");
  assert.equal(example.held(), "200.00");
});
