import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  LIVE_REF,
  PREVIEW_REF,
  exportSql,
  importSql,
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

test("the comparison with live runs before the preview is saved", () => {
  const plan = planCopy({ liveColumns: authColumns, previewColumns: [...authColumns, column("public.t", "id")] });
  const sql = importSql({ ...plan, sequences: [], directory: "/tmp/x", setPassword: true });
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
