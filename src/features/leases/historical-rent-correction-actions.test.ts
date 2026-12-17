import { beforeEach, describe, expect, it, vi } from "vitest";
const { readBoundary } = vi.hoisted(() => ({ readBoundary: vi.fn() }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialIntentReadContext: readBoundary }));
beforeEach(() => { readBoundary.mockReset(); readBoundary.mockImplementation(async (_org, _intent, read) => read({ generation: 2, status: "open", enforced: true, financial_start_date: "2026-08-01" })); });

const { requireFinanceCorrectionContext, revalidatePath, rpc } =
  vi.hoisted(() => ({
    requireFinanceCorrectionContext: vi.fn(),
    revalidatePath: vi.fn(),
    rpc: vi.fn(),
  }));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/auth/context", () => ({
  requireFinanceCorrectionContext,
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: async () => ({ rpc }),
}));

import {
  applyHistoricalRentCorrectionAction,
  previewHistoricalRentCorrectionAction,
} from "@/features/leases/historical-rent-correction-actions";

const organizationId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "11111111-1111-4111-8111-111111111111";

describe("historical rent correction actions", () => {
  it("rejects stale financial intent before loading a correction preview", async () => {
    readBoundary.mockRejectedValueOnce(new Error("The financial session changed"));
    const intent = correctionForm(); intent.set("__financialGeneration", "1");
    await expect(previewHistoricalRentCorrectionAction({}, intent)).rejects.toThrow("session changed");
    expect(readBoundary).toHaveBeenCalledWith(organizationId, intent, expect.any(Function));
    expect(rpc).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    requireFinanceCorrectionContext.mockReset();
    revalidatePath.mockReset();
    rpc.mockReset();
    requireFinanceCorrectionContext.mockResolvedValue({ organizationId });
  });

  it("previews through the Super Admin recovery boundary", async () => {
    rpc.mockResolvedValue({
      data: {
        blockers: [],
        canApply: true,
        correctedDueDate: "2026-08-10",
        correctedDueDay: 10,
        correctedRentAmount: 850,
        immutableEvidence: { invoiceHeaderRetained: true },
        invoiceId,
        invoiceNumber: "INV-202608-ABC",
        managementFeeDelta: -5,
        originalDueDate: "2026-08-05",
        originalDueDay: 5,
        originalManagementFeeAmount: 90,
        originalRentAmount: 900,
        previewHash: "a".repeat(64),
        projectedTenantCreditAmount: 50,
        rentDelta: -50,
      },
      error: null,
    });

    await expect(
      previewHistoricalRentCorrectionAction({}, correctionForm()),
    ).resolves.toMatchObject({
      preview: { canApply: true, projectedTenantCreditAmount: 50 },
      status: "preview",
    });
    expect(requireFinanceCorrectionContext).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(
      "preview_historical_rent_correction",
      {
        p_corrected_due_day: 10,
        p_corrected_rent_amount: 850,
        p_invoice_id: invoiceId,
        p_organization_id: organizationId,
      },
    );
  });

  it("applies only the exact preview hash and revalidates financial views", async () => {
    rpc.mockResolvedValue({
      data: { correctionId: "22222222-2222-4222-8222-222222222222" },
      error: null,
    });

    const form = correctionForm();
    form.set("previewHash", "a".repeat(64));
    await expect(
      applyHistoricalRentCorrectionAction({}, form),
    ).resolves.toMatchObject({
      message: "Issued rent updated. Payments and future recurring rent were retained.",
      status: "success",
    });
    expect(rpc).toHaveBeenCalledWith("correct_historical_rent", {
      p_corrected_due_day: 10,
      p_corrected_rent_amount: 850,
      p_idempotency_key: "historical-rent:12345678",
      p_invoice_id: invoiceId,
      p_organization_id: organizationId,
      p_preview_hash: "a".repeat(64),
      p_reason: "Signed Lease evidence confirms the historical correction.",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/ledger");
    expect(revalidatePath).toHaveBeenCalledWith("/reports");
    expect(revalidatePath).toHaveBeenCalledWith("/reports", "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/balances", "layout");
  });

  it("applies a one-off management fee through the checked overload", async () => {
    rpc.mockResolvedValue({ data: {}, error: null });
    const form = correctionForm();
    form.set("previewHash", "b".repeat(64));
    form.set("correctedManagementFeeAmount", "48.33");
    await expect(applyHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({
      status: "success", message: "Fee saved for this month only. Tenant rent and receipts are unchanged.",
    });
    expect(rpc).toHaveBeenCalledWith("correct_historical_rent", expect.objectContaining({
      p_corrected_management_fee_amount: 48.33, p_corrected_rent_amount: 850,
      p_corrected_due_day: 10, p_preview_hash: "b".repeat(64),
    }));
  });

  it("previews the explicit fee overload and rejects a mismatched fee preview", async () => {
    const form = correctionForm();
    form.set("correctedManagementFeeAmount", "48.33");
    const preview = { blockers: [], canApply: true, correctedDueDate: "2026-08-10",
      correctedRentAmount: 850, invoiceId, invoiceNumber: "INV-001", originalRentAmount: 850,
      previewHash: "a".repeat(64), projectedTenantCreditAmount: 0,
      correctionMode: "management_fee", correctedManagementFeeAmount: 48.33 };
    rpc.mockResolvedValue({ data: preview, error: null });
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({ status: "preview" });
    expect(rpc).toHaveBeenCalledWith("preview_historical_rent_correction", expect.objectContaining({
      p_corrected_management_fee_amount: 48.33,
    }));
    rpc.mockResolvedValue({ data: { ...preview, correctedManagementFeeAmount: 50 }, error: null });
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({ status: "error" });
  });

  it.each(["", "-1", "1.001", "NaN", "1000000000000"])("rejects invalid management fee %s before RPC", async (amount) => {
    const form = correctionForm();
    form.set("correctedManagementFeeAmount", amount);
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({ status: "error" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns explicit reopen guidance from database blockers", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        details: '[{"code":"historical_rent_owner_close_reopen_required"}]',
        message: "historical_rent_correction_blocked",
      },
    });

    const form = correctionForm();
    form.set("previewHash", "a".repeat(64));
    await expect(
      applyHistoricalRentCorrectionAction({}, form),
    ).resolves.toMatchObject({
      message: expect.stringContaining("owner statement for this month is closed"),
      status: "error",
    });
  });

  it("only reads during fee checks, even if a rent receipt has no owner assignment", async () => {
    const form = correctionForm();
    form.set("correctedManagementFeeAmount", "155");
    form.delete("reason");
    rpc.mockResolvedValue({ data: previewData({
      correctionMode: "management_fee", correctedManagementFeeAmount: 155,
      blockers: [{ code: "historical_rent_settlement_owner_effect_missing",
        detail: { allocationId: invoiceId, settlementKind: "ips_payment" } }], canApply: false,
    }), error: null });
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({
      status: "preview", preview: { canApply: false },
    });
    form.set("previewHash", "a".repeat(64));
    await expect(applyHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({ status: "error" });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("preview_historical_rent_correction", expect.any(Object));
  });

  it("rejects an inconsistent owner cash difference", async () => {
    const form = correctionForm();
    form.set("correctedManagementFeeAmount", "155");
    rpc.mockResolvedValue({ data: previewData({
      correctionMode: "management_fee", originalManagementFeeAmount: 190, correctedManagementFeeAmount: 155,
      heldFeeCorrection: { previousAmount: 190, correctedAmount: 155, ownerBalanceIncrease: 190, paymentDate: "2026-10-08" },
    }), error: null });
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({ status: "error" });
  });

  it("accepts a signed held fee increase without allocating rent", async () => {
    const form = correctionForm();
    form.set("correctedManagementFeeAmount", "50");
    rpc.mockResolvedValue({ data: previewData({
      correctionMode: "management_fee", originalManagementFeeAmount: 48, correctedManagementFeeAmount: 50,
      heldFeeCorrection: { previousAmount: 48, correctedAmount: 50, ownerBalanceIncrease: -2, paymentDate: "2026-10-08" },
    }), error: null });
    await expect(previewHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({
      status: "preview", preview: { heldFeeCorrection: { ownerBalanceIncrease: -2 } },
    });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("shares unshared rent payments to the owner, then previews again", async () => {
    const allocationId = "22222222-2222-4222-8222-222222222222";
    rpc
      .mockResolvedValueOnce({
        data: previewData({
          blockers: [{ code: "historical_rent_settlement_owner_effect_missing", detail: { allocationId, settlementKind: "ips_payment" } }],
          canApply: false,
        }),
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: "set" }, error: null })
      .mockResolvedValueOnce({ data: previewData({ blockers: [], canApply: true }), error: null });

    await expect(previewHistoricalRentCorrectionAction({}, correctionForm())).resolves.toMatchObject({
      preview: { blockers: [], canApply: true },
      status: "preview",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "allocate_owner_event", {
      p_idempotency_key: `historical-rent:12345678:owner:${allocationId}`,
      p_organization_id: organizationId,
      p_source_line_id: allocationId,
      p_source_type: "tenant_rent_receipt",
    });
    expect(rpc).toHaveBeenNthCalledWith(3, "preview_historical_rent_correction", expect.any(Object));
    expect(readBoundary).toHaveBeenCalledTimes(2);
  });

  it("does not share anything when other blockers remain", async () => {
    rpc.mockResolvedValueOnce({
      data: previewData({
        blockers: [
          { code: "historical_rent_settlement_owner_effect_missing", detail: { allocationId: "22222222-2222-4222-8222-222222222222", settlementKind: "ips_payment" } },
          { code: "historical_rent_owner_close_reopen_required" },
        ],
        canApply: false,
      }),
      error: null,
    });

    await expect(previewHistoricalRentCorrectionAction({}, correctionForm())).resolves.toMatchObject({
      preview: { canApply: false },
      status: "preview",
    });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("does not share owner-collected settlements", async () => {
    rpc.mockResolvedValueOnce({
      data: previewData({
        blockers: [{ code: "historical_rent_settlement_owner_effect_missing", detail: { allocationId: "22222222-2222-4222-8222-222222222222", settlementKind: "owner_collection" } }],
        canApply: false,
      }),
      error: null,
    });

    await previewHistoricalRentCorrectionAction({}, correctionForm());
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("explains in plain words when sharing the rent payment fails", async () => {
    rpc
      .mockResolvedValueOnce({
        data: previewData({
          blockers: [{ code: "historical_rent_settlement_owner_effect_missing", detail: { allocationId: "22222222-2222-4222-8222-222222222222", settlementKind: "ips_payment" } }],
          canApply: false,
        }),
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { message: "owner_event_allocation_failed" } });

    await expect(previewHistoricalRentCorrectionAction({}, correctionForm())).resolves.toEqual({
      message: expect.stringContaining("could not be shared to the owner"),
      status: "error",
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("retains a blocked settled decrease as an error without refreshing financial evidence", async () => {
    rpc.mockResolvedValue({ data: null, error: {
      message: "historical_rent_correction_blocked",
      details: '[{"code":"historical_rent_tenant_credit_unsupported"}]',
    } });
    const form = correctionForm();
    form.set("previewHash", "a".repeat(64));
    await expect(applyHistoricalRentCorrectionAction({}, form)).resolves.toMatchObject({
      status: "error", message: expect.stringContaining("lower than the money already received"),
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

function correctionForm() {
  const form = new FormData();
  form.set("correctedDueDay", "10");
  form.set("correctedRentAmount", "850.00");
  form.set("idempotencyKey", "historical-rent:12345678");
  form.set("invoiceId", invoiceId);
  form.set("reason", "Signed Lease evidence confirms the historical correction.");
  return form;
}

function previewData(overrides: Record<string, unknown>) {
  return {
    blockers: [],
    canApply: true,
    correctedDueDate: "2026-11-07",
    correctedDueDay: 7,
    correctedRentAmount: 700,
    immutableEvidence: {},
    invoiceId,
    invoiceNumber: "INV-202611-BC53723A",
    managementFeeDelta: 10,
    originalDueDate: "2026-11-07",
    originalDueDay: 7,
    originalManagementFeeAmount: 46,
    originalRentAmount: 575,
    previewHash: "b".repeat(64),
    projectedTenantCreditAmount: 0,
    rentDelta: 125,
    ...overrides,
  };
}
