"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type {
  CommitImportRunState,
  ImportReadyRowsState,
  StageImportRunState,
} from "@/features/imports/action-states";
import { buildGenericImportPreviewRows } from "@/features/imports/import-config";
import { getImportPayloadError } from "@/features/imports/import-payload-limit";
import {
  runImportReadyRowsFlow,
  type ImportRunStatus,
} from "@/features/imports/import-ready-rows";
import { getImportReferenceData } from "@/features/imports/data/imports";
import type {
  GenericImportPreviewRow,
  ImportType,
} from "@/features/imports/import.types";
import {
  MAX_IMPORT_CELL_CHARACTERS,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_HEADER_CHARACTERS,
  MAX_IMPORT_ROWS,
} from "@/features/imports/unit-import";
import { requireSuperAdminContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import type { Json } from "@/types/database";

const importTypeSchema = z.enum(["properties", "units", "people", "leases"]);
const importMappingSchema = z.record(
  z.string().max(MAX_IMPORT_HEADER_CHARACTERS),
  z.string().trim().max(MAX_IMPORT_HEADER_CHARACTERS),
);

const parsedRecordSchema = z.object({
  raw: z
    .record(
      z.string().max(MAX_IMPORT_HEADER_CHARACTERS),
      z.string().max(MAX_IMPORT_CELL_CHARACTERS),
    )
    .refine((raw) => Object.keys(raw).length <= MAX_IMPORT_COLUMNS),
  rowNumber: z.number().int().positive(),
});

const stagePayloadSchema = z.object({
  draftKey: z.string().trim().min(1).max(2000),
  fileName: z.string().trim().min(1).max(255),
  fileSize: z.number().int().nonnegative().max(MAX_IMPORT_FILE_BYTES),
  headers: z
    .array(z.string().trim().min(1).max(MAX_IMPORT_HEADER_CHARACTERS))
    .min(1)
    .max(MAX_IMPORT_COLUMNS),
  importType: importTypeSchema,
  mapping: importMappingSchema,
  mimeType: z.string().trim().max(120).nullable(),
  records: z.array(parsedRecordSchema).min(1).max(MAX_IMPORT_ROWS),
});

const commitResultSchema = z.object({
  created: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
});

const importRunStatusSchema = z.enum([
  "staged",
  "committing",
  "committed",
  "committed_with_errors",
  "failed",
]);

const stageImportResultSchema = z.object({
  blocked: z.number().int().nonnegative(),
  created: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  runId: z.uuid(),
  skipped: z.number().int().nonnegative(),
  sourceFileName: z.string(),
  status: importRunStatusSchema,
  total: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
});

export async function importReadyRowsAction(
  _state: ImportReadyRowsState,
  formData: FormData,
): Promise<ImportReadyRowsState> {
  return runImportReadyRowsFlow({
    commit: commitStagedImportRunAction,
    formData,
    stage: stageImportRunAction,
  });
}

export async function stageImportRunAction(
  _state: StageImportRunState,
  formData: FormData,
): Promise<StageImportRunState> {
  const payload = readJsonFormValue(formData, "payload");

  if (!payload.ok) {
    return {
      message: payload.message,
      status: "error",
    };
  }

  const parsedPayload = stagePayloadSchema.safeParse(payload.value);

  if (!parsedPayload.success) {
    return {
      message: `Upload a CSV with headers and no more than ${MAX_IMPORT_ROWS} rows per run.`,
      status: "error",
    };
  }

  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const importDb = supabase;
  const referenceData = await getImportReferenceData(context.organizationId);
  const rows = buildGenericImportPreviewRows({
    mapping: parsedPayload.data.mapping,
    records: parsedPayload.data.records,
    referenceData,
    type: parsedPayload.data.importType,
  });
  const stagedRows = rows.map(toImportStageRpcRow);
  const stageResult = await importDb.rpc("stage_import_run_v1", {
    p_headers: parsedPayload.data.headers as Json,
    p_import_type: parsedPayload.data.importType,
    p_mapping: parsedPayload.data.mapping as Json,
    p_organization_id: context.organizationId,
    p_rows: stagedRows as Json,
    p_source_file_name: parsedPayload.data.fileName,
    p_source_file_size: parsedPayload.data.fileSize,
    p_source_mime_type: parsedPayload.data.mimeType ?? "",
  });

  if (stageResult.error) {
    console.error(
      "[imports] stage_import_run_v1 failed",
      redactedDatabaseError(stageResult.error),
    );
    return {
      message: "The import run could not be staged. Try again or contact support.",
      status: "error",
    };
  }

  const parsedRun = stageImportResultSchema.safeParse(stageResult.data);

  if (!parsedRun.success) {
    return {
      message: "Could not reconcile the staged import run.",
      status: "error",
    };
  }

  const run = parsedRun.data;

  await importDb.from("import_mappings").upsert(
    {
      created_by: context.userId,
      headers: parsedPayload.data.headers as Json,
      import_type: parsedPayload.data.importType,
      mapping: parsedPayload.data.mapping as Json,
      name: "Default",
      organization_id: context.organizationId,
      updated_by: context.userId,
    },
    { onConflict: "organization_id,import_type,name" },
  );

  revalidatePath("/import");

  let message = "Import run staged and ready to commit.";
  if (run.status === "committing") {
    message = "Import run recovered and is still committing.";
  } else if (run.status !== "staged") {
    message = "Existing import result recovered.";
  } else if (run.blocked > 0) {
    message = "Import run staged. Fix blocked rows before committing.";
  }

  return {
    draftKey: parsedPayload.data.draftKey,
    message,
    runId: run.runId,
    runStatus: run.status,
    sourceFileName: run.sourceFileName,
    status: "success",
    summary: {
      blocked: run.blocked,
      ready: run.ready,
      total: run.total,
      warnings: run.warnings,
    },
  };
}

export async function commitStagedImportRunAction(
  _state: CommitImportRunState,
  formData: FormData,
): Promise<CommitImportRunState> {
  const runId = formData.get("runId");

  if (typeof runId !== "string" || !z.uuid().safeParse(runId).success) {
    return {
      message: "Stage an import run before committing.",
      status: "error",
    };
  }

  const context = await requireSuperAdminContext();
  const supabase = await createSupabaseServerClient(formData);
  const importDb = supabase;
  const runResult = await importDb
    .from("import_runs")
    .select(
      "id, import_type, status, total_rows, created_count, failed_count, skipped_count, updated_count",
    )
    .eq("id", runId)
    .eq("organization_id", context.organizationId)
    .single();

  if (runResult.error || !runResult.data) {
    return {
      message: "The import run no longer exists.",
      runId,
      status: "error",
    };
  }

  const run = runResult.data;
  const importType = importTypeSchema.safeParse(run.import_type);

  if (!importType.success) {
    return {
      message: "This import type is not supported.",
      runId,
      status: "error",
    };
  }

  if (run.status === "committed" || run.status === "committed_with_errors") {
    const summary = {
      created: run.created_count,
      failed: run.failed_count,
      skipped: run.skipped_count,
      updated: run.updated_count,
    };
    revalidateImportPaths(importType.data);
    return {
      message:
        "This import run was already committed. No duplicate rows were created.",
      runId,
      runStatus: run.status,
      status: "success",
      summary,
    };
  }

  if (run.status === "failed") {
    const summary = {
      created: run.created_count,
      failed: run.failed_count,
      skipped: run.skipped_count,
      updated: run.updated_count,
    };
    revalidatePath("/import");
    return {
      message: `${formatCommitSummaryMessage(importType.data, summary)} This terminal result was not retried.`,
      runId,
      runStatus: "failed",
      status: "error",
      summary,
    };
  }

  if (run.status === "committing") {
    revalidatePath("/import");
    return {
      message: "This import run is still committing. Check it again in a minute.",
      runId,
      runStatus: "committing",
      status: "error",
    };
  }

  const stagedRowsResult = await importDb
    .from("import_rows")
    .select("id", { count: "exact", head: true })
    .eq("import_run_id", runId)
    .eq("organization_id", context.organizationId);

  if (stagedRowsResult.error) {
    return {
      message: "The imported rows could not be checked. Try again.",
      runId,
      runStatus: "staged",
      status: "error",
    };
  }

  if (stagedRowsResult.count !== run.total_rows) {
    return {
      message:
        "This incomplete import cannot be resumed. Re-upload the CSV to create a fresh run.",
      runId,
      runStatus: "staged",
      status: "error",
    };
  }

  if (importType.data === "units") {
    return commitUnitImportRun({
      importDb,
      organizationId: context.organizationId,
      runId,
    });
  }

  return commitGenericImportRun({
    importDb,
    importType: importType.data,
    organizationId: context.organizationId,
    runId,
  });
}

type ImportSupabaseClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;

async function commitUnitImportRun({
  importDb,
  organizationId,
  runId,
}: {
  importDb: ImportSupabaseClient;
  organizationId: string;
  runId: string;
}): Promise<CommitImportRunState> {
  const { data, error } = await importDb.rpc("commit_unit_import_run", {
    p_import_run_id: runId,
    p_organization_id: organizationId,
  });

  if (error) {
    const recovered = await recoverStoredCommitResult({
      importDb,
      importType: "units",
      organizationId,
      runId,
    });
    if (recovered) return recovered;

    return {
      message: importRunErrorMessage(error.message),
      runId,
      runStatus: "staged",
      status: "error",
    };
  }

  const summary = commitResultSchema.safeParse(data);

  if (!summary.success) {
    return {
      message: "Import committed, but the commit summary could not be read.",
      runId,
      runStatus: "committed",
      status: "success",
    };
  }

  revalidateImportPaths("units");

  return {
    message: formatCommitSummaryMessage("units", summary.data),
    runId,
    runStatus: toCommittedRunStatus(summary.data),
    status: toCommitActionStatus(summary.data),
    summary: summary.data,
  };
}

async function commitGenericImportRun({
  importDb,
  importType,
  organizationId,
  runId,
}: {
  importDb: ImportSupabaseClient;
  importType: Exclude<ImportType, "units">;
  organizationId: string;
  runId: string;
}): Promise<CommitImportRunState> {
  const { data, error } = await importDb.rpc("commit_generic_import_run", {
    p_import_run_id: runId,
    p_organization_id: organizationId,
  });

  if (error) {
    const recovered = await recoverStoredCommitResult({
      importDb,
      importType,
      organizationId,
      runId,
    });
    if (recovered) return recovered;

    return {
      message: importRunErrorMessage(error.message),
      runId,
      runStatus: "staged",
      status: "error",
    };
  }

  const summary = commitResultSchema.safeParse(data);

  if (!summary.success) {
    return {
      message: "Import committed, but the commit summary could not be read.",
      runId,
      runStatus: "committed",
      status: "success",
    };
  }

  revalidateImportPaths(importType);

  return {
    message: formatCommitSummaryMessage(importType, summary.data),
    runId,
    runStatus: toCommittedRunStatus(summary.data),
    status: toCommitActionStatus(summary.data),
    summary: summary.data,
  };
}

async function recoverStoredCommitResult({
  importDb,
  importType,
  organizationId,
  runId,
}: {
  importDb: ImportSupabaseClient;
  importType: ImportType;
  organizationId: string;
  runId: string;
}): Promise<CommitImportRunState | null> {
  const recovered = await importDb
    .from("import_runs")
    .select(
      "status, created_count, failed_count, skipped_count, updated_count",
    )
    .eq("id", runId)
    .eq("organization_id", organizationId)
    .single();

  if (recovered.error || !recovered.data) return null;

  const summary = {
    created: recovered.data.created_count,
    failed: recovered.data.failed_count,
    skipped: recovered.data.skipped_count,
    updated: recovered.data.updated_count,
  };

  if (
    recovered.data.status === "committed" ||
    recovered.data.status === "committed_with_errors"
  ) {
    revalidateImportPaths(importType);
    return {
      message:
        "This import run was already committed. No duplicate rows were created.",
      runId,
      runStatus: recovered.data.status,
      status: "success",
      summary,
    };
  }

  if (recovered.data.status === "failed") {
    revalidatePath("/import");
    return {
      message: `${formatCommitSummaryMessage(importType, summary)} This terminal result was not retried.`,
      runId,
      runStatus: "failed",
      status: "error",
      summary,
    };
  }

  if (recovered.data.status === "committing") {
    revalidatePath("/import");
    return {
      message: "This import run is still committing. Check it again in a minute.",
      runId,
      runStatus: "committing",
      status: "error",
    };
  }

  return null;
}

function formatCommitSummaryMessage(
  importType: ImportType,
  summary: z.infer<typeof commitResultSchema>,
) {
  const saved = summary.created + summary.updated;
  const label = importTypeLabels[importType];
  const rowLabel = `${label} row${saved === 1 ? "" : "s"}`;

  if (summary.failed > 0 && saved === 0) {
    return `No ${label} rows were committed. Review ${summary.failed} failed row${
      summary.failed === 1 ? "" : "s"
    }.`;
  }

  if (summary.failed > 0) {
    return `Committed ${saved} ${rowLabel}; ${summary.failed} row${
      summary.failed === 1 ? "" : "s"
    } need review.`;
  }

  return `Committed ${saved} ${rowLabel}.`;
}

function toCommitActionStatus(summary: z.infer<typeof commitResultSchema>) {
  return summary.failed > 0 && summary.created + summary.updated === 0
    ? "error"
    : "success";
}

const importTypeLabels: Record<ImportType, string> = {
  leases: "lease",
  people: "person",
  properties: "property",
  units: "unit",
};

function toImportStageRpcRow(
  row: GenericImportPreviewRow,
) {
  const hasErrors = row.issues.some((issue) => issue.level === "error");
  const hasWarnings = row.issues.some((issue) => issue.level === "warning");

  return {
    action_label: row.actionLabel,
    issues: row.issues,
    normalized_data: row.normalizedData,
    raw_data: row.raw,
    row_status: hasErrors ? "error" : hasWarnings ? "warning" : "ready",
    source_row_number: row.sourceRowNumber,
  };
}

function toCommittedRunStatus(
  summary: z.infer<typeof commitResultSchema>,
): Extract<ImportRunStatus, "committed" | "committed_with_errors" | "failed"> {
  if (summary.failed === 0) return "committed";
  return summary.created + summary.updated === 0
    ? "failed"
    : "committed_with_errors";
}

function redactedDatabaseError(error: unknown) {
  const code =
    typeof error === "object"
    && error !== null
    && "code" in error
    && typeof error.code === "string"
    && /^[A-Z0-9]{5,10}$/.test(error.code)
      ? error.code
      : "unknown";

  return { code };
}

function readJsonFormValue(formData: FormData, key: string) {
  const value = formData.get(key);

  if (typeof value !== "string") {
    return {
      message: "There is nothing to import. Choose the file again.",
      ok: false as const,
    };
  }

  const sizeError = getImportPayloadError(value);
  if (sizeError) {
    return { message: sizeError, ok: false as const };
  }

  try {
    return {
      ok: true as const,
      value: JSON.parse(value) as unknown,
    };
  } catch {
    return {
      message: "The file could not be read. Choose the file again.",
      ok: false as const,
    };
  }
}

function revalidateImportPaths(importType: ImportType) {
  revalidatePath("/import");
  revalidatePath("/overview");
  revalidatePath("/reports");

  if (importType === "properties") {
    revalidatePath("/properties");
  }

  if (importType === "units") {
    revalidatePath("/units");
    revalidatePath("/properties");
    revalidatePath("/timeline");
    revalidatePath("/ledger");
  }

  if (importType === "people") {
    revalidatePath("/people");
    revalidatePath("/tenants");
    revalidatePath("/owners");
    revalidatePath("/vendors");
    revalidatePath("/staff");
  }

  if (importType === "leases") {
    revalidatePath("/leases");
    revalidatePath("/units");
    revalidatePath("/properties");
    revalidatePath("/people");
    revalidatePath("/timeline");
  }
}

function importRunErrorMessage(message: string) {
  if (message.startsWith("Re-upload this import:")) {
    return "This staged import needs its person matches reviewed. Re-upload the CSV and resolve shared names or emails before importing.";
  }

  if (message.includes("Incomplete staged import must be re-uploaded")) {
    return "This staged import cannot be resumed. Re-upload the CSV to create a fresh run.";
  }

  if (message.includes("already been committed")) {
    return "This import run has already been committed.";
  }

  if (message.includes("not found")) {
    return "The import run no longer exists.";
  }

  if (message.includes("not authorized")) {
    return "You do not have permission to commit this import.";
  }

  return "The staged import could not be committed.";
}
