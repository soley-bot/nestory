// Pure helpers for scripts/fill-preview.mjs: which database is which, and the
// SQL that reads live and loads the preview.

export const LIVE_REF = "pfvmztxktkwyewvxfgot";
export const PREVIEW_REF = "pzciottgfplutdegrhwc";

// Short-lived permission slips, sign-in codes and password checks. They belong
// to one live session and are useless (or unsafe) anywhere else.
export const SKIPPED_TABLES = new Set([
  "app_private.auth_password_credential_proofs",
  "app_private.expense_transaction_capability",
  "app_private.finance_branch_authority_capability",
  "app_private.finance_settlement_context_capability",
  "app_private.financial_projection_context_capability",
  "app_private.financial_reset_transaction_capabilities",
  "app_private.financial_scheduler_capability",
  "app_private.invitation_password_challenges",
  "app_private.lease_checked_mutation_capabilities",
  "app_private.lease_lifecycle_authority_tokens",
  "app_private.lease_scope_terminal_recovery_tokens",
  "app_private.maintenance_branch_authority_capability",
  "app_private.privileged_email_step_up_challenges",
  "app_private.privileged_email_step_up_events",
  "app_private.privileged_email_step_up_grants",
  "app_private.property_branch_assignment_context_capability",
  "app_private.tenant_invoice_settlement_context_capability",
]);

const AUTH_TABLES = ["auth.users", "auth.identities"];

// Sign-in secrets are never copied. Supabase Auth expects "" and not NULL.
const BLANKED_USER_COLUMNS = new Set([
  "encrypted_password",
  "confirmation_token",
  "recovery_token",
  "email_change_token_new",
  "email_change_token_current",
  "phone_change_token",
  "reauthentication_token",
]);

export function previewConnection(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("The database address is not a valid postgresql:// link.");
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new Error("The database address must start with postgresql://.");
  }
  const user = decodeURIComponent(parsed.username);
  const direct = parsed.hostname === `db.${PREVIEW_REF}.supabase.co`;
  const pooled =
    parsed.hostname.endsWith(".pooler.supabase.com") &&
    user === `postgres.${PREVIEW_REF}`;
  if (!direct && !pooled) {
    throw new Error(
      `Refusing to continue: the database address is not the nestory-preview project.`,
    );
  }
  if (direct) {
    throw new Error(
      "GitHub cannot reach the direct database address. Use the Session pooler address from Supabase > Connect.",
    );
  }
  if (parsed.port === "6543") {
    throw new Error(
      "Use the Session pooler address (port 5432), not the Transaction pooler (port 6543).",
    );
  }
  if (!parsed.password || /^\[.*\]$/.test(decodeURIComponent(parsed.password))) {
    throw new Error(
      "The database address still needs the real password in place of [YOUR-PASSWORD].",
    );
  }
  return {
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: user,
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: parsed.pathname.slice(1) || "postgres",
    PGSSLMODE: "require",
  };
}

// Live is always this one address; only the password comes from GitHub.
export function liveConnection(password) {
  if (!password) {
    throw new Error("The live database password is missing, so nothing was read.");
  }
  return {
    PGHOST: "aws-1-ap-southeast-1.pooler.supabase.com",
    PGPORT: "5432",
    PGUSER: `postgres.${LIVE_REF}`,
    PGPASSWORD: password,
    PGDATABASE: "postgres",
    PGSSLMODE: "require",
  };
}

export const COLUMNS_SQL = `
SELECT coalesce(json_agg(json_build_object(
  'table', n.nspname || '.' || c.relname,
  'column', a.attname,
  'generated', a.attgenerated <> '',
  'identity', a.attidentity <> ''
) ORDER BY n.nspname, c.relname, a.attnum), '[]')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE c.relkind = 'r'
  AND (n.nspname IN ('public', 'app_private')
    OR n.nspname || '.' || c.relname IN ('auth.users', 'auth.identities'));`;

export const SEQUENCES_SQL = `
SELECT coalesce(json_agg(schemaname || '.' || sequencename ORDER BY 1), '[]')
FROM pg_sequences WHERE schemaname IN ('public', 'app_private');`;

export function planCopy({ liveColumns, previewColumns }) {
  const live = groupColumns(liveColumns);
  const preview = groupColumns(previewColumns);
  const problems = [];
  const tables = [];

  for (const [name, columns] of live) {
    if (SKIPPED_TABLES.has(name)) continue;
    const target = preview.get(name);
    if (!target) {
      problems.push(`the preview has no table ${name}`);
      continue;
    }
    const copied = [];
    for (const [column, details] of columns) {
      if (details.generated) continue;
      const targetColumn = target.get(column);
      if (!targetColumn || targetColumn.generated) {
        problems.push(`the preview has no column ${name}.${column}`);
        continue;
      }
      copied.push(column);
    }
    tables.push({ name, columns: copied });
  }
  for (const name of AUTH_TABLES) {
    if (!live.has(name)) problems.push(`live has no table ${name}`);
  }
  if (problems.length > 0) {
    throw new Error(
      `The preview was built from different code than live:\n- ${problems.join("\n- ")}`,
    );
  }

  return {
    tables,
    truncated: [...preview.keys()].filter((name) => !AUTH_TABLES.includes(name)),
  };
}

function groupColumns(columns) {
  const tables = new Map();
  for (const { table, column, generated, identity } of columns) {
    if (!tables.has(table)) tables.set(table, new Map());
    tables.get(table).set(column, { generated, identity });
  }
  return tables;
}

const quote = (identifier) => `"${identifier.replaceAll('"', '""')}"`;
const quoteName = (name) => name.split(".").map(quote).join(".");
const literal = (value) => `'${value.replaceAll("'", "''")}'`;

function liveExpression(table, column) {
  return table === "auth.users" && BLANKED_USER_COLUMNS.has(column)
    ? `''::text AS ${quote(column)}`
    : quote(column);
}

// One fingerprint per table: the row count, and a hash of every copied value.
function fingerprintSql(name, source) {
  return `SELECT ${literal(name)}::text AS table_name, count(*) AS row_count,
  coalesce(md5(string_agg(row_hash, '' ORDER BY row_hash COLLATE "C")), '') AS content_hash
FROM (SELECT md5(ROW(copied.*)::text) AS row_hash FROM (${source}) AS copied) AS hashed`;
}

const SESSION_SETTINGS = `\\set ON_ERROR_STOP on
SET statement_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET datestyle = 'ISO, YMD';
SET timezone = 'UTC';
SET extra_float_digits = 1;
SET bytea_output = 'hex';`;

// Everything is read in one read-only snapshot, so staff can keep working and
// the copy is still one consistent moment.
export function exportSql({ tables, sequences, directory }) {
  const lines = [
    SESSION_SETTINGS,
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;",
  ];
  const fingerprints = [];
  tables.forEach(({ name, columns }, index) => {
    const source = `SELECT ${columns
      .map((column) => liveExpression(name, column))
      .join(", ")} FROM ${quoteName(name)}`;
    lines.push(`\\copy (${source}) TO '${directory}/${index}.copy'`);
    fingerprints.push(fingerprintSql(name, source));
  });
  lines.push(
    `\\copy (${oneLine(fingerprints.join(" UNION ALL "))}) TO '${directory}/fingerprints.copy'`,
  );
  const positions = sequences.map(
    (name) =>
      `SELECT ${literal(name)}::text, last_value, is_called FROM ${quoteName(name)}`,
  );
  if (positions.length > 0) {
    lines.push(
      `\\copy (${positions.join(" UNION ALL ")}) TO '${directory}/sequences.copy'`,
    );
  }
  lines.push("COMMIT;");
  return `${lines.join("\n")}\n`;
}

// The preview is emptied, loaded and compared in one transaction. If any table
// differs from live, nothing is kept and the old preview stays as it was.
export function importSql({ tables, truncated, sequences, directory, setPassword }) {
  const lines = [
    SESSION_SETTINGS,
    "BEGIN;",
    "SET LOCAL session_replication_role = replica;",
    `TRUNCATE ${truncated.map(quoteName).join(", ")};`,
    "DELETE FROM auth.sessions;",
    "DELETE FROM auth.refresh_tokens;",
    "DELETE FROM auth.identities;",
    "DELETE FROM auth.users;",
  ];
  const fingerprints = [];
  tables.forEach(({ name, columns }, index) => {
    const list = columns.map(quote).join(", ");
    lines.push(`\\copy ${quoteName(name)} (${list}) FROM '${directory}/${index}.copy'`);
    fingerprints.push(fingerprintSql(name, `SELECT ${list} FROM ${quoteName(name)}`));
  });
  lines.push(
    "CREATE TEMP TABLE live_fingerprints (table_name text, row_count bigint, content_hash text) ON COMMIT DROP;",
    `\\copy live_fingerprints FROM '${directory}/fingerprints.copy'`,
    `CREATE TEMP TABLE preview_fingerprints ON COMMIT DROP AS ${fingerprints.join("\nUNION ALL\n")};`,
    `DO $check$
DECLARE different text;
BEGIN
  SELECT string_agg(format('%s (live %s rows, preview %s rows)', table_name, live.row_count, preview.row_count), ', ' ORDER BY table_name)
  INTO different
  FROM live_fingerprints live FULL JOIN preview_fingerprints preview USING (table_name)
  WHERE (live.row_count, live.content_hash) IS DISTINCT FROM (preview.row_count, preview.content_hash);
  IF different IS NOT NULL THEN
    RAISE EXCEPTION 'The preview does not match live: %', different;
  END IF;
END
$check$;`,
  );
  if (sequences.length > 0) {
    lines.push(
      "CREATE TEMP TABLE live_sequences (sequence_name text, last_value bigint, is_called boolean) ON COMMIT DROP;",
      `\\copy live_sequences FROM '${directory}/sequences.copy'`,
      "SELECT count(setval(sequence_name::regclass, last_value, is_called)) AS sequences_set FROM live_sequences;",
    );
  }
  if (setPassword) {
    lines.push(
      "\\getenv preview_password PREVIEW_LOGIN_PASSWORD",
      "UPDATE auth.users SET encrypted_password = extensions.crypt(:'preview_password', extensions.gen_salt('bf'));",
    );
  }
  lines.push(
    "SELECT count(*) AS tables_matching_live, sum(row_count) AS rows_matching_live FROM preview_fingerprints;",
    "COMMIT;",
  );
  return `${lines.join("\n")}\n`;
}

const oneLine = (sql) => sql.replace(/\s+/g, " ");

// The preview can hold database changes from another draft that this branch does
// not have. The Supabase command refuses to run until it finds a file for each.
export function otherDraftVersions(previewVersions, branchFiles) {
  const known = new Set(branchFiles.map((name) => name.split("_")[0]));
  return previewVersions.filter((version) => {
    if (!/^\d{14}$/.test(version)) throw new Error("The preview has a database change with an unknown name.");
    return !known.has(version);
  });
}
