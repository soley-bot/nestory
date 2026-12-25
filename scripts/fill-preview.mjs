// Fills the nestory-preview database with a copy of live.
//
//   node scripts/fill-preview.mjs check           preview address and sign-in work
//   node scripts/fill-preview.mjs build-if-empty  create the tables in an empty preview
//   node scripts/fill-preview.mjs migrate         apply this branch's new database changes
//   node scripts/fill-preview.mjs rebuild         wipe the preview and create the tables again
//   node scripts/fill-preview.mjs copy            replace the preview's data with live's
//
// Live is only ever read, inside a read-only transaction. Runs from
// .github/workflows/preview-database.yml; see docs/runbooks/preview-database.md.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COLUMNS_SQL,
  SEQUENCES_SQL,
  exportSql,
  importSql,
  liveConnection,
  otherDraftVersions,
  planCopy,
  previewConnection,
} from "./fill-preview-core.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export function runPsql(connection, sql, { quiet = false } = {}) {
  const result = spawnSync("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
    env: { ...process.env, ...connection },
    input: sql,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`The database refused a step:\n${firstErrorLines(result.stderr)}`);
  }
  if (!quiet) process.stdout.write(result.stdout);
  return result.stdout.trim();
}

// A refused COPY quotes the row it stopped on. Keep real data out of the log.
function firstErrorLines(stderr) {
  return stderr
    .split("\n")
    .filter((line) => /ERROR|FATAL|error:/.test(line))
    .slice(0, 5)
    .join("\n")
    .slice(0, 2000);
}

export function copyLiveIntoPreview({ live, preview, setPassword }) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "nestory-preview-"));
  try {
    const plan = planCopy({
      liveColumns: JSON.parse(runPsql(live, COLUMNS_SQL, { quiet: true })),
      previewColumns: JSON.parse(runPsql(preview, COLUMNS_SQL, { quiet: true })),
    });
    const sequences = JSON.parse(runPsql(live, SEQUENCES_SQL, { quiet: true }));
    runPsql(live, exportSql({ ...plan, sequences, directory }));
    console.log(`Read ${plan.tables.length} tables from live.`);
    runPsql(preview, importSql({ ...plan, sequences, directory, setPassword }));
    console.log("The preview now matches live, table by table.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runSupabase(args) {
  const result = spawnSync(
    process.execPath,
    [path.join(repositoryRoot, "node_modules/supabase/dist/supabase.js"), ...args],
    { cwd: repositoryRoot, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`supabase ${args[0]} ${args[1]} failed.`);
}

const STAND_IN_SQL = "DO $$ BEGIN RAISE EXCEPTION 'A stand-in file must never run.'; END $$;\n";

// Stand-in files let several drafts share the preview. They are never applied,
// because the preview already has these versions, and they are removed again.
export function addBranchChanges({ preview, push, directory = path.join(repositoryRoot, "supabase/migrations") }) {
  const applied = runPsql(preview, "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;\n", { quiet: true })
    .split("\n").filter(Boolean);
  const versions = otherDraftVersions(applied, readdirSync(directory));
  const files = versions.map((version) => path.join(directory, `${version}_from_another_draft.sql`));
  if (versions.length) console.log(`Already in the preview from another draft, left as they are: ${versions.join(", ")}`);
  try {
    for (const file of files) writeFileSync(file, STAND_IN_SQL, { flag: "wx" });
    push();
  } finally {
    for (const file of files) rmSync(file, { force: true });
  }
}

function previewUrl() {
  const url = process.env.PREVIEW_DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "The GitHub secret PREVIEW_DATABASE_URL is missing. Add it under Settings > Secrets and variables > Actions.",
    );
  }
  return url;
}

function main(command) {
  const url = previewUrl();
  const preview = previewConnection(url);
  const build = (action) =>
    runSupabase(
      action === "reset"
        ? ["db", "reset", "--db-url", url, "--no-seed", "--yes"]
        : ["db", "push", "--db-url", url, "--yes"],
    );

  switch (command) {
    case "check":
      runPsql(preview, "SELECT 'Connected to the preview database.';\n");
      return;
    case "build-if-empty": {
      const built = runPsql(
        preview,
        "SELECT to_regclass('public.organizations') IS NOT NULL;\n",
        { quiet: true },
      );
      if (built === "t") {
        console.log("The preview is already built. Nothing changed.");
        return;
      }
      build("push");
      return;
    }
    case "migrate":
      // --include-all: a draft's changes can be dated before another draft's.
      addBranchChanges({ preview, push: () => runSupabase(["db", "push", "--db-url", url, "--include-all", "--yes"]) });
      return;
    case "rebuild":
      build("reset");
      return;
    case "copy":
      copyLiveIntoPreview({
        live: liveConnection(process.env.SUPABASE_DB_PASSWORD),
        preview,
        setPassword: Boolean(process.env.PREVIEW_LOGIN_PASSWORD),
      });
      return;
    default:
      throw new Error(
        "Choose one: check, build-if-empty, migrate, rebuild or copy.",
      );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
