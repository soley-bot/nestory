import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configuredDepositContainer } from './deposit-candidate-target.mjs';
import { localRecoveryDocker } from './local-recovery-docker.mjs';

// These fixtures need a SQL-emulated session_user transition. The one committed
// restart fixture runs only in an owned schema-only clone which is then dropped.
// Ordinary tests retain the CLI's postgres connection. No role is granted or
// altered, and the application session checks remain enabled.
export const SESSION_TESTS = Object.freeze([
  'financial_reset_archived_property_known_zero_test.sql',
  'financial_reset_checked_reopening_test.sql',
  'financial_reset_continuation_test.sql',
  'financial_reset_empty_books_test.sql',
  'financial_reset_execute_resume_test.sql',
  'financial_reset_explicit_no_backup_binding_test.sql',
  'financial_reset_genuine_session_actor_bridge_test.sql',
  'financial_reset_held_deposit_forward_test.sql',
  'financial_reset_known_zero_checked_phase_test.sql',
  'financial_reset_manual_restart_test.sql',
  'financial_reset_original_invoice_dates_test.sql',
  'financial_reset_reviewed_dispositions_test.sql',
  'financial_reset_scoped_session_commands_test.sql',
  'financial_reset_single_admin_test.sql',
  'lease_monthly_extras_test.sql',
  'pilot_owner_contribution_carryover_test.sql',
  'pilot_rent_auto_posting_test.sql',
]);

const SCHEMA_ONLY_TESTS = new Set([
  'financial_reset_single_admin_test.sql',
  'financial_reset_execute_resume_test.sql',
  'financial_reset_manual_restart_test.sql',
  'lease_monthly_extras_test.sql',
  'pilot_owner_contribution_carryover_test.sql',
  'pilot_rent_auto_posting_test.sql',
]);

export function databaseTestPlan(files) {
  const ordinary = [], session = [];
  const wrapperName='financial_reset_single_admin_test.sql';
  const wrapper='-- Fixed single-admin variant of the complete rollback-only native fixture.\n\\set empty_books_single_admin true\n\\ir financial_reset_empty_books_test.sql\n';
  const restartPrefix='-- Owned-schema-only committed restart variant.\n-- Expanded by scripts/run-database-tests.mjs; never run directly.\n\\set empty_books_single_admin true\n\\ir financial_reset_empty_books_test.sql\n';
  for (const file of files) {
    let source=file.source;
    if(file.name===wrapperName){
      assert.equal(source.replaceAll('\r\n','\n'),wrapper,'Only the exact reviewed single-admin fixture include is allowed.');
      const bases=files.filter(f=>f.name==='financial_reset_empty_books_test.sql');
      assert.equal(bases.length,1,'The single-admin variant requires exactly one native base fixture.');
      assert.doesNotMatch(bases[0].source,/^\s*\\(?:i|ir)\s/m,'The native base fixture cannot include other files.');
      source='\\set empty_books_single_admin true\n'+bases[0].source;
    }
    if(file.name==='financial_reset_manual_restart_test.sql'){
      source=source.replaceAll('\r\n','\n');
      assert.ok(source.startsWith(restartPrefix),'Only the exact reviewed committed restart fixture include is allowed.');
      const bases=files.filter(f=>f.name==='financial_reset_empty_books_test.sql');
      assert.equal(bases.length,1,'The committed restart requires exactly one native base fixture.');
      let base=bases[0].source.replaceAll('\r\n','\n');
      assert.doesNotMatch(base,/^\s*\\(?:i|ir)\s/m,'The native base fixture cannot include other files.');
      const operation='pg_temp.empty_books_id(700) AS operation';
      assert.equal(base.split(operation).length,2,'The committed restart operation anchor must occur exactly once.');
      const actionOperation="WHERE operation_id='eb270056-0000-4000-8000-000000000700' ORDER BY ordinal LOOP";
      assert.equal(base.split(actionOperation).length,2,'The committed restart action operation anchor must occur exactly once.');
      assert.ok(base.endsWith('SELECT * FROM finish();\nROLLBACK;\n'),'The committed restart requires the exact native rollback ending.');
      base=base.replace(operation,"'7c70e27f-ba37-48cc-8f93-d32badcb2fb7'::uuid AS operation")
        .replace(actionOperation,"WHERE operation_id='7c70e27f-ba37-48cc-8f93-d32badcb2fb7' ORDER BY ordinal LOOP")
        .slice(0,-'SELECT * FROM finish();\nROLLBACK;\n'.length);
      assert.doesNotMatch(base,/eb270056-0000-4000-8000-000000000700|pg_temp\.empty_books_id\(700\)/,
        'The committed restart cannot retain another operation identity.');
      const tail=source.slice(restartPrefix.length);
      assert.doesNotMatch(tail,/^\s*\\(?:i|ir)\s/m,'The committed restart cannot include other files.');
      source='\\set empty_books_single_admin true\n'+base+tail;
      assert.equal((source.match(/^COMMIT;$/gm)??[]).length,2,'The committed restart requires separate native reset and restart commits.');
    }
    const privileged = SESSION_TESTS.includes(file.name);
    assert.equal(/\bSET\s+SESSION\s+AUTHORIZATION\b/i.test(source), privileged,
      `Session-authorization fixture must have an explicit reviewed classification: ${file.name}`);
    if (privileged) {
      assert.match(source, /\bBEGIN\s*;/i);
      assert.match(source, /CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;/);
      assert.match(source, /\bROLLBACK\s*;\s*$/i);
      if(file.name!=='financial_reset_manual_restart_test.sql') assert.doesNotMatch(source, /^\s*COMMIT\s*;/im);
      session.push({...file,source});
    } else ordinary.push(file);
  }
  assert.deepEqual(session.map(file => file.name).sort(), [...SESSION_TESTS].sort(),
    'Every reviewed session-authority fixture must run exactly once.');
  assert.ok(ordinary.length, 'The ordinary database suite must not be empty.');
  return { ordinary, session };
}

export function syntheticFixtureDiagnostics(output, name) {
  if (!SCHEMA_ONLY_TESTS.has(name)) return '';
  // Streamed synthetic fixtures also SELECT binding documents. Print only TAP
  // results/diagnostics on failure, never those raw values, dumps or credentials.
  const tap=String(output??'').split(/\r?\n/).filter(line=>/^(?:ok [0-9]+\b|not ok [0-9]+\b|#|Bail out!)/.test(line));
  return `Synthetic fixture ${name}, bounded TAP tail:\n${tap.slice(-100).join('\n').slice(-16000)}`;
}

export function verifyPgTapOutput(output, name) {
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  assert.ok(!lines.some(line => /^(?:not ok\b|Bail out!)/i.test(line)), `${name}: pgTAP failure or bailout\n${syntheticFixtureDiagnostics(output,name)}`);
  const plans = lines.filter(line => /^1\.\./.test(line));
  assert.equal(plans.length, 1, `${name}: exactly one pgTAP plan is required`);
  assert.match(plans[0], /^1\.\.[1-9][0-9]*$/, `${name}: an unskipped positive plan is required`);
  const planned = Number(plans[0].slice(3));
  const results = lines.filter(line => /^ok\b/.test(line));
  assert.equal(results.length, planned, `${name}: every planned assertion must execute`);
  results.forEach((line, index) => {
    const knownDateSkips = {
      'financial_reset_continuation_test.sql': 'October continuation success requires the actual October 2026 business month; no clock override is used.',
      'financial_reset_reviewed_dispositions_test.sql': 'October disposition success requires the actual October 2026 business month; no clock override is used.',
      'financial_reset_held_deposit_forward_test.sql': 'Forward original-date success is eligible only in October 2026; the real clock is not changed.',
      'financial_reset_original_invoice_dates_test.sql': 'Original-date success path is eligible only during October 2026; no clock override is used.',
      'financial_reset_empty_books_test.sql': 'October-only success path is not executed with a fabricated database clock.',
      'financial_reset_single_admin_test.sql': 'October-only success path is not executed with a fabricated database clock.',
      'financial_reset_manual_restart_test.sql': 'October-only success path is not executed with a fabricated database clock.',
    };
    const skip = line.match(/\s+#\s*SKIP\s+(.*)$/i);
    if (skip) assert.equal(skip[1], knownDateSkips[name], `${name}: only the existing date-bound skip is allowed`);
    const assertion = skip ? line.slice(0, skip.index) : line;
    assert.match(assertion, new RegExp(`^ok ${index + 1}(?: - .*)?$`), `${name}: assertion numbering must be contiguous`);
    assert.doesNotMatch(line, /#\s*TODO\b/i, `${name}: TODO assertions are not release evidence`);
  });
  return planned;
}

export async function localDatabaseTestTarget({ config, execute, env = process.env, platform = process.platform }) {
  const container = configuredDepositContainer(config);
  assert.ok(!env.SUPABASE_DB_CONTAINER || env.SUPABASE_DB_CONTAINER === container,
    'Database test target must match the configured local project.');
  for (const key of ['DATABASE_URL', 'SUPABASE_DB_URL', 'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS']) {
    assert.ok(!env[key], 'Database tests refuse connection/session overrides.');
  }
  const { docker } = await localRecoveryDocker({ execute, env, platform });
  const format = '{"id":{{json .Id}},"name":{{json .Name}},"project":{{json (index .Config.Labels "com.supabase.cli.project")}},"running":{{json .State.Running}}}';
  const inspect = () => JSON.parse(docker(['inspect', container, '--format', format]));
  const verify = (value, expectedId) => {
    assert.match(value.id, /^[a-f0-9]{64}$/);
    if (expectedId) assert.equal(value.id, expectedId, 'Database test container was replaced.');
    assert.equal(value.name, `/${container}`);
    assert.equal(value.project, container.slice('supabase_db_'.length));
    assert.equal(value.running, true);
  };
  const initial = inspect(); verify(initial);
  const args = ['exec', '-i', initial.id, 'psql', '-X', '-qAt', '-h', '/var/run/postgresql',
    '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  const run = (sql) => {
    verify(inspect(), initial.id);
    return docker(args, sql);
  };
  assert.equal(run("SELECT session_user='supabase_admin' AND current_user=session_user AND inet_server_addr() IS NULL AND (SELECT rolsuper FROM pg_roles WHERE rolname=session_user);").trim(), 't',
    'Session tests require the existing local socket administrator; no role changes are permitted.');
  const runSingleAdmin = (file) => {
    assert.ok(SCHEMA_ONLY_TESTS.has(file.name));
    const database = `single_admin_test_${randomUUID().replaceAll('-', '')}`;
    const checkedDocker = (arguments_, input, options) => { verify(inspect(), initial.id); return docker(arguments_, input, options); };
    const cloneRun = (source, options) => checkedDocker(args.map((value, index) => args[index - 1] === '-d' ? database : value), source, options);
    const dump = (extra) => checkedDocker(['exec', initial.id, 'pg_dump', '-h', '/var/run/postgresql', '-U', 'supabase_admin', '-d', 'postgres',
      '--exclude-extension=pg_cron', '--exclude-extension=pg_net', '--exclude-schema=cron', '--exclude-schema=net', '--no-publications', '--no-subscriptions', ...extra]);
    const relations = JSON.parse(run("SELECT coalesce(json_agg(n.nspname||'.'||c.relname ORDER BY n.nspname,c.relname),'[]') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','app_private','auth') AND c.relkind='r';"));
    assert.ok(relations.length > 0);
    relations.forEach(name => assert.match(name, /^(?:public|app_private|auth)\.[a-z][a-z0-9_]*$/));
    const census = `SELECT jsonb_build_object('rows',to_jsonb(ARRAY[${relations.map(name => `(SELECT count(*) FROM ${name})`).join(',')}]),'organizations',
      (SELECT encode(extensions.digest(coalesce(jsonb_agg(to_jsonb(o) ORDER BY id),'[]')::text,'sha256'),'hex') FROM public.organizations o))::text;`;
    const sourceBefore = run(census);
    let created = false;
    try {
      run(`CREATE DATABASE ${database} TEMPLATE template0;`); created = true;
      cloneRun(dump(['--schema-only', '--section=pre-data']));
      // Only this immutable non-tenant policy roster is copied. Normal dump
      // pre/data/post ordering creates its immutable guard after initial data.
      cloneRun(dump(['--data-only', '--table=app_private.financial_reset_relation_rules']));
      cloneRun(dump(['--schema-only', '--section=post-data']));
      cloneRun(SINGLE_ADMIN_RUNTIME_BOOTSTRAP_SQL);
      assert.equal(cloneRun("SELECT session_user='supabase_admin' AND current_user=session_user AND inet_server_addr() IS NULL AND (SELECT rolsuper FROM pg_roles WHERE rolname=session_user) AND NOT EXISTS(SELECT 1 FROM public.organizations) AND NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM auth.sessions) AND NOT EXISTS(SELECT 1 FROM public.organization_members);").trim(), 't');
      const cleanBefore = cloneRun(census);
      const output = cloneRun(file.source,{syntheticFixtureName:file.name});
      if(file.name!=='financial_reset_manual_restart_test.sql') {
        assert.equal(cloneRun(census), cleanBefore, 'Single-admin fixture must roll back its complete row census and organizations.');
      }
      // Only the fixed committed restart keeps synthetic rows until DROP below.
      // The source census, owned database identity and verified cleanup remain mandatory.
      return output;
    } finally {
      let cleanupFailed = false, absent = false, sourceUnchanged = false;
      try { if (created) run(`DROP DATABASE ${database};`); } catch { cleanupFailed = true; }
      try { absent = run(`SELECT count(*) FROM pg_database WHERE datname='${database}';`).trim() === '0'; } catch { cleanupFailed = true; }
      try { sourceUnchanged = run(census) === sourceBefore; } catch { cleanupFailed = true; }
      assert.ok(!cleanupFailed && absent && sourceUnchanged,
        `Single-admin fixture cleanup verification failed (databaseAbsent=${absent}, sourceUnchanged=${sourceUnchanged}).`);
    }
  };
  // The local database keeps the real hourly pg_cron jobs (rent generation,
  // lease activation, deferred owner cash). One firing during a session fixture
  // commits rows in the source database and makes the before/after row census
  // differ even though every assertion passed. Pause only the jobs that are
  // active, wait for any run already in flight, and restore exactly those jobs.
  const pauseScheduledJobs = () => {
    const paused = JSON.parse(run(PAUSE_SCHEDULED_JOBS_SQL).trim());
    assert.ok(Array.isArray(paused) && paused.every(id => Number.isSafeInteger(id) && id > 0));
    if (!paused.length) return () => {};
    const ids = paused.join(',');
    try { run(waitForScheduledJobsSql(ids)); } catch (error) { run(resumeScheduledJobsSql(ids)); throw error; }
    return () => {
      assert.equal(run(resumeScheduledJobsSql(ids)).trim(), String(paused.length),
        'Every paused scheduled job must be active again after the session fixtures.');
    };
  };
  // The ordinary suite checks that the hourly jobs are scheduled and active, so
  // they cannot be paused there. Stop pg_cron from starting jobs instead. A job
  // that fires mid-suite (rent generation at :17) changes the demo rows under test.
  const holdScheduledLaunches = () => {
    run(HOLD_SCHEDULED_LAUNCHES_SQL);
    const release = () => { run(RELEASE_SCHEDULED_LAUNCHES_SQL); };
    try { run(WAIT_FOR_LAUNCHED_JOBS_SQL); } catch (error) { release(); throw error; }
    return release;
  };
  return Object.freeze({ run, runSingleAdmin, pauseScheduledJobs, holdScheduledLaunches });
}

export const HOLD_SCHEDULED_LAUNCHES_SQL = `ALTER SYSTEM SET cron.launch_active_jobs = off;
SELECT pg_reload_conf();`;
export const RELEASE_SCHEDULED_LAUNCHES_SQL = `ALTER SYSTEM RESET cron.launch_active_jobs;
SELECT pg_reload_conf();`;
export const WAIT_FOR_LAUNCHED_JOBS_SQL = `DO $wait$
BEGIN
  PERFORM pg_sleep(2);
  FOR attempt IN 1..120 LOOP
    IF NOT EXISTS (SELECT 1 FROM cron.job_run_details WHERE status IN ('starting','connecting','sending','running')) THEN RETURN; END IF;
    PERFORM pg_sleep(1);
  END LOOP;
  RAISE EXCEPTION 'A scheduled job was still running two minutes after new launches were stopped.';
END
$wait$;`;

export const PAUSE_SCHEDULED_JOBS_SQL = `SELECT CASE WHEN to_regclass('cron.job') IS NULL THEN '[]' ELSE (
  SELECT coalesce(json_agg(jobid ORDER BY jobid),'[]')::text FROM (
    SELECT j.jobid, cron.alter_job(j.jobid, active := false) FROM cron.job j WHERE j.active AND j.jobname LIKE 'nestory-%'
  ) paused) END;`;

export function waitForScheduledJobsSql(ids) {
  assert.match(ids, /^[1-9][0-9]*(?:,[1-9][0-9]*)*$/);
  return `DO $wait$
BEGIN
  PERFORM pg_sleep(2);
  FOR attempt IN 1..120 LOOP
    IF NOT EXISTS (SELECT 1 FROM cron.job_run_details WHERE jobid IN (${ids}) AND status IN ('starting','connecting','sending','running')) THEN RETURN; END IF;
    PERFORM pg_sleep(1);
  END LOOP;
  RAISE EXCEPTION 'A scheduled job was still running two minutes after it was paused.';
END
$wait$;`;
}

export function resumeScheduledJobsSql(ids) {
  assert.match(ids, /^[1-9][0-9]*(?:,[1-9][0-9]*)*$/);
  return `SELECT count(*) FROM (SELECT cron.alter_job(jobid, active := true) FROM cron.job WHERE jobid IN (${ids}) AND NOT active) resumed;`;
}

// These are the existing migration bootstrap forms, with fresh synthetic secrets.
// No source capability tokens, Auth sessions, members or tenant rows are copied.
export const SINGLE_ADMIN_RUNTIME_BOOTSTRAP_SQL = [
  ...['finance_settlement_context_capability', 'financial_projection_context_capability',
    'tenant_invoice_settlement_context_capability', 'property_branch_assignment_context_capability',
    'finance_branch_authority_capability', 'maintenance_branch_authority_capability']
    .map(name => `INSERT INTO app_private.${name}(singleton,capability_token) VALUES(true,encode(extensions.gen_random_bytes(32),'hex'));`),
  "INSERT INTO app_private.expense_transaction_capability(singleton,secret) VALUES(true,encode(extensions.gen_random_bytes(32),'hex'));",
  'INSERT INTO app_private.financial_scheduler_capability(singleton) VALUES(true);',
].join('\n');

export function runSessionTest(file, target) {
  assert.ok(SESSION_TESTS.includes(file.name));
  return verifyPgTapOutput(SCHEMA_ONLY_TESTS.has(file.name) ? target.runSingleAdmin(file) : target.run(file.source), file.name);
}

export async function main(repository = path.resolve(import.meta.dirname, '..')) {
  const execute = (command, args, input, options = {}) => {
    const {syntheticFixtureName,...spawnOptions}=options;
    const result = spawnSync(command, args, { cwd: repository, input, encoding: 'utf8',
      windowsHide: true, shell: false, timeout: 600_000, maxBuffer: 32 * 1024 * 1024, ...spawnOptions });
    if (result.error || result.status !== 0) throw Error(`${command} failed: ${result.stderr || result.error?.message || result.status}\n${syntheticFixtureDiagnostics(result.stdout,syntheticFixtureName)}`);
    return result.stdout;
  };
  const directory = path.join(repository, 'supabase/tests');
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.sql'))
    .map(entry => {
      const filePath = path.join(entry.parentPath, entry.name);
      return { name: path.relative(directory, filePath).replaceAll(path.sep, '/'), path: filePath, source: readFileSync(filePath, 'utf8') };
    }).sort((a, b) => a.name.localeCompare(b.name));
  const plan = databaseTestPlan(files);
  const target = await localDatabaseTestTarget({ config: readFileSync(path.join(repository, 'supabase/config.toml'), 'utf8'), execute });
  const releaseScheduledLaunches = target.holdScheduledLaunches();
  try {
    execute(process.execPath, [path.join(repository, 'node_modules/supabase/dist/supabase.js'),
      'test', 'db', '--local', ...plan.ordinary.map(file => path.relative(repository, file.path).replaceAll(path.sep, '/'))], undefined, { stdio: 'inherit' });
  } finally { releaseScheduledLaunches(); }
  let assertions = 0;
  const resumeScheduledJobs = target.pauseScheduledJobs();
  try {
    for (const file of plan.session) {
      const count = runSessionTest(file, target); assertions += count;
      console.log(`${file.name}: ${count} pgTAP assertions verified (local session-authority fixture; only explicitly reviewed calendar-bound skips are permitted).`);
    }
  } finally { resumeScheduledJobs(); }
  console.log(`${plan.session.length} session-authority files, ${assertions} assertions passed.`);
}

// After the database suite has checked that the hourly jobs are scheduled and
// active, CI pauses them for the rest of its throwaway database job. Later
// concurrency fixtures compare existing organizations before and after, and a
// job firing in between (for example rent generation at :17) changes them.
export async function pauseScheduledJobsForCi(repository = path.resolve(import.meta.dirname, '..'), env = process.env) {
  assert.ok(env.CI === 'true' && env.GITHUB_ACTIONS === 'true', 'Scheduled jobs are paused only in the CI database job.');
  const execute = (command, args, input) => {
    const result = spawnSync(command, args, { cwd: repository, input, encoding: 'utf8', windowsHide: true, shell: false, timeout: 600_000, maxBuffer: 32 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw Error(`${command} failed: ${result.stderr || result.error?.message || result.status}`);
    return result.stdout;
  };
  const target = await localDatabaseTestTarget({ config: readFileSync(path.join(repository, 'supabase/config.toml'), 'utf8'), execute, env });
  target.pauseScheduledJobs();
  console.log('Hourly scheduled jobs paused for the rest of this CI database job.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2] === '--pause-scheduled-jobs-for-ci' ? pauseScheduledJobsForCi() : main();
  run.catch(error => { console.error(error.message); process.exitCode = 1; });
}
