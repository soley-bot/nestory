"use server";

import { withFinancialIntentReadContext } from "@/lib/finance/financial-write-context.server";
import { revalidatePath } from "next/cache";
import {
  historicalRentCorrectionErrorMessage,
  parseHistoricalRentCorrectionInput,
  parseHistoricalRentCorrectionPreviewInput,
} from "@/features/leases/historical-rent-correction-input";
import { requireFinanceCorrectionContext } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";

export type HistoricalRentCorrectionBlocker = {
  code: string;
  detail?: Record<string, unknown>;
};

export type HistoricalRentCorrectionPreview = {
  correctedManagementFeeAmount?: number;
  correctionMode?: "management_fee";
  heldFeeCorrection?: {
    previousAmount: number;
    correctedAmount: number;
    ownerBalanceIncrease: number;
    paymentDate: string;
    leftOwed?: boolean;
  };
  blockers: HistoricalRentCorrectionBlocker[];
  canApply: boolean;
  correctedDueDate: string;
  correctedDueDay: number;
  correctedRentAmount: number;
  immutableEvidence: Record<string, boolean>;
  ipsRentSettledAmount?: number;
  invoiceId: string;
  invoiceNumber: string;
  managementFeeDelta: number;
  originalDueDate: string;
  originalDueDay: number;
  originalManagementFeeAmount: number;
  originalRentAmount: number;
  ownerRentSettledAmount?: number;
  previewHash: string;
  projectedTenantCreditAmount: number;
  rentDelta: number;
  replacementManagementFeeAmount?: number;
};

export type HistoricalRentCorrectionActionState = {
  message?: string;
  preview?: HistoricalRentCorrectionPreview;
  status?: "error" | "preview" | "success";
};

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function readCorrectionInput(formData: FormData) {
  return {
    ...(formData.has("correctedManagementFeeAmount")
      ? { correctedManagementFeeAmount: readString(formData, "correctedManagementFeeAmount") }
      : {}),
    correctedDueDay: readString(formData, "correctedDueDay"),
    correctedRentAmount: readString(formData, "correctedRentAmount"),
    idempotencyKey: readString(formData, "idempotencyKey"),
    invoiceId: readString(formData, "invoiceId"),
    reason: readString(formData, "reason"),
  };
}

export async function previewHistoricalRentCorrectionAction(
  _state: HistoricalRentCorrectionActionState,
  formData: FormData,
): Promise<HistoricalRentCorrectionActionState> {
  const parsed = parseHistoricalRentCorrectionPreviewInput(
    readCorrectionInput(formData),
  );
  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ??
        "Complete the correction details before previewing.",
      status: "error",
    };
  }

  const context = await requireFinanceCorrectionContext();
  const runPreview = () => withFinancialIntentReadContext<HistoricalRentCorrectionActionState>(context.organizationId, formData, async () => {
    const supabase = await createSupabaseServerClient(formData);
    const { data, error } = await supabase.rpc(
      "preview_historical_rent_correction",
      {
        p_corrected_due_day: parsed.data.correctedDueDay,
        ...(parsed.data.correctedManagementFeeAmount !== undefined
          ? { p_corrected_management_fee_amount: parsed.data.correctedManagementFeeAmount }
          : {}),
        p_corrected_rent_amount: parsed.data.correctedRentAmount,
        p_invoice_id: parsed.data.invoiceId,
        p_organization_id: context.organizationId,
      },
    );

    if (error) {
      return {
        message: historicalRentCorrectionErrorMessage(error, "previewHistoricalRentCorrection"),
        status: "error",
      };
    }
    if (!isHistoricalRentCorrectionPreview(data) ||
      (parsed.data.correctedManagementFeeAmount !== undefined &&
        (data.correctionMode !== "management_fee" ||
          data.correctedManagementFeeAmount !== parsed.data.correctedManagementFeeAmount))) {
      return {
        message: "Nestory could not verify the correction preview.",
        status: "error",
      };
    }

    return {
      message: data.canApply
        ? "Review the append-only changes before applying."
        : "Resolve every blocker, then preview again.",
      preview: data,
      status: "preview",
    };
  });

  const first = await runPreview();
  // Fee checks run as the amount changes. Never invoke rent's owner assignment
  // fallback from this path, even if an older database returns that blocker.
  if (parsed.data.correctedManagementFeeAmount !== undefined) return first;
  const unshared = unsharedRentReceiptAllocations(first.preview);
  if (!unshared.length) return first;

  // Most rent payments are not shared out to the owner yet, and the database
  // will not replay a payment that has no owner share. Share those rent
  // payments with the normal checked command (the same step staff can do in
  // Owner accounts), outside the read-only preview, then preview again.
  const supabase = await createSupabaseServerClient(formData);
  for (const allocationId of unshared) {
    const { error } = await supabase.rpc("allocate_owner_event", {
      p_idempotency_key: `${parsed.data.idempotencyKey}:owner:${allocationId}`,
      p_organization_id: context.organizationId,
      p_source_line_id: allocationId,
      p_source_type: "tenant_rent_receipt",
    });
    if (error) {
      return {
        message: "A rent payment on this bill could not be shared to the owner, so the rent cannot be changed yet. Ask a finance admin.",
        status: "error",
      };
    }
  }
  return runPreview();
}

const OWNER_EFFECT_MISSING = "historical_rent_settlement_owner_effect_missing";

/**
 * Rent payments received by the company that only lack the owner share. When
 * that is the only thing blocking the preview, Nestory can share them itself.
 */
function unsharedRentReceiptAllocations(preview: HistoricalRentCorrectionPreview | undefined) {
  if (!preview || preview.canApply || !preview.blockers.length) return [];
  const ids: string[] = [];
  for (const blocker of preview.blockers) {
    const allocationId = blocker.detail?.allocationId;
    if (
      blocker.code !== OWNER_EFFECT_MISSING ||
      blocker.detail?.settlementKind !== "ips_payment" ||
      typeof allocationId !== "string" || !allocationId
    ) {
      return [];
    }
    if (!ids.includes(allocationId)) ids.push(allocationId);
  }
  return ids;
}

export async function applyHistoricalRentCorrectionAction(
  _state: HistoricalRentCorrectionActionState,
  formData: FormData,
): Promise<HistoricalRentCorrectionActionState> {
  const parsed = parseHistoricalRentCorrectionInput({
    ...readCorrectionInput(formData),
    previewHash: readString(formData, "previewHash"),
  });
  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ??
        "Preview this correction again before applying it.",
      status: "error",
    };
  }

  const context = await requireFinanceCorrectionContext();
  const supabase = await createSupabaseServerClient(formData);
  const { error } = await supabase.rpc("correct_historical_rent", {
    p_corrected_due_day: parsed.data.correctedDueDay,
    ...(parsed.data.correctedManagementFeeAmount !== undefined
      ? { p_corrected_management_fee_amount: parsed.data.correctedManagementFeeAmount }
      : {}),
    p_corrected_rent_amount: parsed.data.correctedRentAmount,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_invoice_id: parsed.data.invoiceId,
    p_organization_id: context.organizationId,
    p_preview_hash: parsed.data.previewHash,
    p_reason: parsed.data.reason,
  });

  if (error) {
    return {
      message: historicalRentCorrectionErrorMessage(error, "correctHistoricalRent"),
      status: "error",
    };
  }

  for (const path of [
    "/finance",
    "/finance/accounts",
    "/balances",
    "/owner-accounts",
    "/ledger",
    "/leases",
    "/owner-balances",
    "/rent-income",
    "/reports",
    `/leases?query=${parsed.data.invoiceId}`,
  ]) {
    revalidatePath(path);
  }
  revalidatePath("/balances", "layout");
  revalidatePath("/reports", "layout");

  return {
    message: parsed.data.correctedManagementFeeAmount !== undefined
      ? "Fee saved for this month only. Tenant rent and receipts are unchanged."
      : "Issued rent updated. Payments and future recurring rent were retained.",
    status: "success",
  };
}

function isHistoricalRentCorrectionPreview(
  value: unknown,
): value is HistoricalRentCorrectionPreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  if (preview.heldFeeCorrection !== undefined) {
    const held = preview.heldFeeCorrection as Record<string, unknown> | null;
    if (!held || preview.correctionMode !== "management_fee" ||
        typeof held.previousAmount !== "number" || held.previousAmount !== preview.originalManagementFeeAmount ||
        typeof held.correctedAmount !== "number" || held.correctedAmount !== preview.correctedManagementFeeAmount ||
        typeof held.ownerBalanceIncrease !== "number" || !Number.isFinite(held.ownerBalanceIncrease) ||
        Math.round(held.ownerBalanceIncrease * 100) !==
          Math.round(held.previousAmount * 100) - Math.round(held.correctedAmount * 100) ||
        typeof held.paymentDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(held.paymentDate) ||
        (held.leftOwed !== undefined && typeof held.leftOwed !== "boolean")) return false;
  }
  return (
    Array.isArray(preview.blockers) &&
    typeof preview.canApply === "boolean" &&
    typeof preview.correctedDueDate === "string" &&
    typeof preview.correctedRentAmount === "number" &&
    typeof preview.invoiceId === "string" &&
    typeof preview.invoiceNumber === "string" &&
    typeof preview.originalRentAmount === "number" &&
    typeof preview.previewHash === "string" &&
    typeof preview.projectedTenantCreditAmount === "number"
  );
}
