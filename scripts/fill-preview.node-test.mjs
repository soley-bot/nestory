import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  EMPTY_SQL,
  LIVE_REF,
  PREVIEW_REF,
  SAMPLE_COLUMNS,
  exportSql,
  importSql,
  SKIPPED_TABLES,
  liveConnection,
  otherDraftVersions,
  planCopy,
  previewConnection,
} from "./fill-preview-core.mjs";

const pooler = "aws-1-ap-southeast-1.pooler.supabase.com";
const address = (user, host, port = 5432, { password = "x", database = "postgres" } = {}) => {
  const url = new URL(`postgresql://${host}:${port}/${database}`);
  url.username = user;
  url.password = password;
  return url.href;
};
const column = (table, name, extra = {}) => ({
  table,
  column: name,
  generated: false,
  identity: false,
  ...extra,
});
const authColumns = [
  column("auth.users", "id"),
  column("auth.users", "encrypted_password"),
  column("auth.identities", "id"),
];

test("only the preview project can be written to", () => {
  const good = previewConnection(
    address(`postgres.${PREVIEW_REF}`, pooler, 5432, { password: "a@b" }),
  );
  assert.equal(good.PGUSER, `postgres.${PREVIEW_REF}`);
  assert.equal(good.PGPASSWORD, "a@b");

  for (const url of [
    address(`postgres.${LIVE_REF}`, pooler),
    address("postgres", `db.${LIVE_REF}.supabase.co`),
    address(`postgres.${PREVIEW_REF}`, "example.com"),
    address(`postgres.${LIVE_REF}`, pooler, 5432, { database: PREVIEW_REF }),
  ]) {
    assert.throws(() => previewConnection(url), /not the nestory-preview project/);
  }
});

test("a wrongly copied preview address says what to fix", () => {
  const user = `postgres.${PREVIEW_REF}`;
  assert.throws(() => previewConnection("hello"), /not a valid/);
  assert.throws(
    () => previewConnection(address("postgres", `db.${PREVIEW_REF}.supabase.co`, 5432)),
    /Session pooler/,
  );
  assert.throws(() => previewConnection(address(user, pooler, 6543)), /port 5432/);
  assert.throws(
    () => previewConnection(address(user, pooler, 5432, { password: "[YOUR-PASSWORD]" })),
    /real password/,
  );
});

test("a wipe empties the preview in small steps before the reset", () => {
  assert.doesNotMatch(EMPTY_SQL, /\bBEGIN\b/i);
  assert.equal(EMPTY_SQL.match(/^\\gexec$/gm).length, 2);
  const script = readFileSync(new URL("./fill-preview.mjs", import.meta.url), "utf8");
  assert.match(script, /case "rebuild":\s+runPsql\(preview, EMPTY_SQL\);\s+build\("reset"\);/);
});

test("live is read in a read-only snapshot and never written", () => {
  assert.equal(liveConnection("x").PGUSER, `postgres.${LIVE_REF}`);
  assert.throws(() => liveConnection(""), /nothing was read/);

  const plan = planCopy({ liveColumns: authColumns, previewColumns: authColumns });
  const sql = exportSql({ ...plan, sequences: ["public.numbers"], directory: "/tmp/x" });
  assert.match(sql, /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|setval)\b/i);
});

test("passwords and session secrets stay in live", () => {
  const columns = [
    ...authColumns,
    column("app_private.expense_transaction_capability", "secret"),
    column("public.rent", "amount"),
    column("public.rent", "doubled", { generated: true }),
  ];
  const plan = planCopy({ liveColumns: columns, previewColumns: columns });
  assert.deepEqual(plan.tables.map(({ name }) => name).sort(), [
    "auth.identities",
    "auth.users",
    "public.rent",
  ]);
  assert.deepEqual(
    plan.tables.find(({ name }) => name === "public.rent").columns,
    ["amount"],
  );
  const sql = exportSql({ ...plan, sequences: [], directory: "/tmp/x" });
  assert.match(sql, /''::text AS "encrypted_password"/);
  assert.doesNotMatch(sql, /, "encrypted_password"/);
  assert.doesNotMatch(sql, /expense_transaction_capability/);
});

test("contact details and identity papers become sample values", () => {
  const columns = [
    ...authColumns,
    ...Object.entries(SAMPLE_COLUMNS).flatMap(([table, replaced]) =>
      ["id", ...Object.keys(replaced)].map((name) => column(table, name)),
    ),
  ];
  const plan = planCopy({ liveColumns: columns, previewColumns: columns });
  const sql = exportSql({ ...plan, sequences: [], directory: "/tmp/x" });
  for (const [table, replaced] of Object.entries(SAMPLE_COLUMNS)) {
    for (const name of Object.keys(replaced)) {
      assert.match(sql, new RegExp(` AS "${name}"`));
      assert.doesNotMatch(sql, new RegExp(`(SELECT|,) "${name}"`), `${table}.${name}`);
    }
  }
  // psql reads a \\copy to the end of its line only.
  for (const line of sql.split("\n").filter((text) => text.startsWith("\\copy"))) {
    assert.match(line, / TO '[^']+'$/);
  }

  const renamed = columns.filter((entry) => entry.column !== "primary_phone");
  assert.throws(
    () => planCopy({ liveColumns: renamed, previewColumns: renamed }),
    /no column public\.people\.primary_phone/,
  );
});

test("refilling keeps the logins that already work and adds none", () => {
  const plan = planCopy({ liveColumns: authColumns, previewColumns: authColumns });
  const sql = importSql({ ...plan, sequences: [], directory: "/tmp/x" });
  assert.ok(sql.indexOf("CREATE TEMP TABLE kept_logins") < sql.indexOf("DELETE FROM auth.users;"));
  assert.match(sql, /SET banned_until = '2100-01-01' WHERE id NOT IN \(SELECT id FROM kept_logins\)/);
});

test("a preview built from different code is refused, newer columns are fine", () => {
  assert.throws(
    () =>
      planCopy({
        liveColumns: [...authColumns, column("public.rent", "amount")],
        previewColumns: authColumns,
      }),
    /no table public\.rent/,
  );
  const plan = planCopy({
    liveColumns: authColumns,
    previewColumns: [...authColumns, column("public.new_table", "id")],
  });
  assert.deepEqual(plan.truncated, ["public.new_table"]);
});

test("every internal key the preview needs to save money is made again after emptying", () => {
  const keyTables = [...SKIPPED_TABLES].filter((name) => name.endsWith("_capability"));
  assert.equal(keyTables.length, 8);
  const plan = planCopy({
    liveColumns: authColumns,
    previewColumns: [...authColumns, ...keyTables.map((name) => column(name, "singleton"))],
  });
  const sql = importSql({ ...plan, sequences: [], directory: "/tmp/x" });
  for (const name of keyTables) {
    const insert = sql.indexOf(`INSERT INTO "app_private"."${name.split(".")[1]}"`);
    assert.ok(insert > sql.indexOf("TRUNCATE"), name);
  }
});

test("the comparison with live runs before the preview is saved", () => {
  const plan = planCopy({ liveColumns: authColumns, previewColumns: [...authColumns, column("public.t", "id")] });
  const sql = importSql({ ...plan, sequences: [], directory: "/tmp/x" });
  assert.ok(sql.indexOf("does not match live") < sql.lastIndexOf("COMMIT;"));
  assert.equal(sql.match(/^COMMIT;$/gm).length, 1);
});

test("live credentials are only used from main in the protected environment", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/preview-database.yml", import.meta.url),
    "utf8",
  );
  const [before, copyJob] = workflow.split("\n  copy_live:\n");
  assert.ok(copyJob, "the copy_live job must exist");
  assert.doesNotMatch(before, /SUPABASE_DB_PASSWORD|environment:/);
  assert.match(copyJob, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(copyJob, /environment: production-database/);
  assert.doesNotMatch(workflow, /upload-artifact/);
});

test("changes from another draft are recognised, not mistaken for this branch's", () => {
  assert.deepEqual(
    otherDraftVersions(["20261223050000", "20261223055000"], ["20261223050000_a.sql", "20261224100000_b.sql"]),
    ["20261223055000"],
  );
  assert.throws(() => otherDraftVersions(["../x"], []), /unknown name/);
});
