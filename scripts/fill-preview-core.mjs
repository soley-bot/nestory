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

// Database functions read one random key from each of these before they save
// money or property changes. Live's keys are never copied, so the preview gets
// new ones after it is emptied. Without them every payment and cost fails.
const INTERNAL_KEYS = {
  "app_private.expense_transaction_capability": "secret",
  "app_private.finance_branch_authority_capability": "capability_token",
  "app_private.finance_settlement_context_capability": "capability_token",
  "app_private.financial_projection_context_capability": "capability_token",
  "app_private.financial_scheduler_capability": "token",
  "app_private.maintenance_branch_authority_capability": "capability_token",
  "app_private.property_branch_assignment_context_capability": "capability_token",
  "app_private.tenant_invoice_settlement_context_capability": "capability_token",
};

export function internalKeysSql(names) {
  return names.filter((name) => INTERNAL_KEYS[name]).map((name) => {
    const key = name === "app_private.financial_scheduler_capability"
      ? "gen_random_uuid()" : "encode(extensions.gen_random_bytes(32), 'hex')";
    return `INSERT INTO ${quoteName(name)} (singleton, ${quote(INTERNAL_KEYS[name])}) VALUES (true, ${key}) ON CONFLICT (singleton) DO NOTHING;`;
  });
}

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

// Tests need names, units and money. They do not need how to reach a person or
// their identity papers, so those columns are swapped for sample values while
// live is being read. Every value keeps the shape the table's own rules expect.
const sample = (column, value) =>
  `CASE WHEN nullif(${column}, '') IS NOT NULL THEN ${value} END`;
const shortId = (column) => `left(md5(${column}::text), 10)`;
const hideEmails = (value) =>
  `regexp_replace(${value}, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+', 'hidden@example.com', 'g')`;
const personHistory = (column) => `CASE
  WHEN jsonb_typeof(${column}) <> 'object' OR ${column} IS NULL THEN ${column}
  WHEN entity_type = 'person' THEN ${hideEmails(
    `(${column} - ARRAY['legal_name', 'primary_email', 'primary_phone', 'tax_identifier', 'notes'])::text`,
  )}::jsonb
  ELSE ${hideEmails(`${column}::text`)}::jsonb END`;

export const SAMPLE_COLUMNS = {
  "public.people": {
    display_name: hideEmails("display_name"),
    legal_name: "NULL::text",
    primary_email: sample("primary_email", `'person-' || ${shortId("id")} || '@example.com'`),
    primary_phone: sample("primary_phone", "'000 000 000'"),
    tax_identifier: sample("tax_identifier", `'SAMPLE-' || ${shortId("id")}`),
    notes: "NULL::text",
  },
  "public.person_contacts": {
    contact_name: "'Sample contact'::text",
    email: sample("email", `'contact-' || ${shortId("id")} || '@example.com'`),
    phone: sample("phone", "'000 000 000'"),
    notes: "NULL::text",
  },
  // A number and its expiry date must both be present or both be empty.
  "public.person_travel_documents": {
    passport_number:
      `CASE WHEN passport_number IS NOT NULL THEN 'SAMPLE-' || ${shortId("person_id")} END`,
    passport_expiry_date:
      "CASE WHEN passport_expiry_date IS NOT NULL THEN DATE '2030-01-01' END",
    visa_expiry_date: "CASE WHEN visa_expiry_date IS NOT NULL THEN DATE '2030-01-01' END",
  },
  "public.organization_invitations": {
    email: `'invite-' || ${shortId("id")} || '@example.com'`,
    delivery_error: "NULL::text",
  },
  "public.public_interest_requests": {
    full_name: "'Sample person'::text",
    work_email: `'request-' || ${shortId("id")} || '@example.com'`,
    company_name: "'Sample company'::text",
    message: "NULL::text",
  },
  "public.activity_logs": {
    previous_values: personHistory("previous_values"),
    new_values: personHistory("new_values"),
  },
  "app_private.financial_reset_continuation_plans": {
    before_images: `${hideEmails("before_images::text")}::jsonb`,
    after_images: `${hideEmails("after_images::text")}::jsonb`,
  },
  "app_private.financial_reset_verification_checkpoints": {
    before_images: `${hideEmails("before_images::text")}::jsonb`,
    after_images: `${hideEmails("after_images::text")}::jsonb`,
  },
};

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

// `supabase db reset` drops everything in one transaction, and Nestory has more
// objects than the preview can lock at once. \gexec drops them one at a time first.
export const EMPTY_SQL = `
SET search_path = '';
SET lock_timeout = '30s';
SET client_min_messages = warning;
DROP EXTENSION IF EXISTS pg_cron CASCADE;

SELECT pg_catalog.format(
  'DROP %s IF EXISTS %I.%I CASCADE',
  CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
  n.nspname, c.relname)
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'app_private')
  AND c.relkind IN ('v', 'm', 'r', 'p')
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
ORDER BY c.relkind IN ('r', 'p'), c.oid DESC
\\gexec

SELECT pg_catalog.format('DROP ROUTINE IF EXISTS %s CASCADE', p.oid::pg_catalog.regprocedure)
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'app_private')
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
ORDER BY p.oid DESC
\\gexec
`;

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
  // A renamed column must stop the copy, not slip through unreplaced.
  for (const [name, columns] of Object.entries(SAMPLE_COLUMNS)) {
    for (const column of Object.keys(columns)) {
      if (live.has(name) && !live.get(name).has(column)) {
        problems.push(`live has no column ${name}.${column}, so its sample value is out of date`);
      }
    }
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
  if (table === "auth.users" && BLANKED_USER_COLUMNS.has(column)) {
    return `''::text AS ${quote(column)}`;
  }
  const replacement = SAMPLE_COLUMNS[table]?.[column];
  return replacement ? `${replacement} AS ${quote(column)}` : quote(column);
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
    lines.push(`\\copy (${oneLine(source)}) TO '${directory}/${index}.copy'`);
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
export function importSql({ tables, truncated, sequences, directory }) {
  const lines = [
    SESSION_SETTINGS,
    "BEGIN;",
    "SET LOCAL session_replication_role = replica;",
    `TRUNCATE ${truncated.map(quoteName).join(", ")};`,
    ...internalKeysSql(truncated),
    "CREATE TEMP TABLE kept_logins ON COMMIT DROP AS SELECT id, encrypted_password FROM auth.users WHERE encrypted_password <> '';",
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
  // Whoever could sign in to the preview before still can. Nobody else gets in.
  lines.push(
    "UPDATE auth.users SET encrypted_password = kept.encrypted_password FROM kept_logins kept WHERE kept.id = users.id;",
    "UPDATE auth.users SET banned_until = '2100-01-01' WHERE id NOT IN (SELECT id FROM kept_logins);",
  );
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
