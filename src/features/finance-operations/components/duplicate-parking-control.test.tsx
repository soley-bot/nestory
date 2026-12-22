// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import type { TenantInvoiceSummary } from "../finance-operations.types";
import { removeDuplicateParkingAction } from "../duplicate-parking-actions";
import { DuplicateParkingControl } from "./duplicate-parking-control";

const mocks = vi.hoisted(() => ({ context: vi.fn(), refresh: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/auth/context", () => ({ requireFinanceCorrectionContext: mocks.context }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: async () => ({ rpc: mocks.rpc }) }));

const invoiceId = "00000000-0000-4000-8000-000000000001";
const lineId = "00000000-0000-4000-8000-000000000002";
const correctionId = "00000000-0000-4000-8000-000000000003";
const parking = { lineType: "other", label: "Parking", amount: 25 };
const invoice = {
  id: invoiceId, unitLabel: "Unit A", balanceDue: 25, paidThroughIps: 825, totalAmount: 850,
  paymentStatus: "partly_paid", collectionRoute: "through_ips", collectedByOwner: 0,
  pdf: { publicationStatus: "not_published" },
  lines: [
    { lineType: "rent", label: "Rent", amount: 800, balanceDue: 0, id: "rent" },
    { ...parking, balanceDue: 0, id: "paid" },
    { ...parking, balanceDue: 25, id: lineId },
  ],
  settlements: [{ isReversed: true, amount: 25, reversalReason: "Entered twice", route: "through_ips" }],
} as TenantInvoiceSummary;

beforeEach(() => {
  mocks.context.mockResolvedValue({ isSuperAdmin: true, organizationId: PILOT_ORGANIZATION_ID });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("duplicate parking review", () => {
  it("requires review and submits only the open line to the checked correction command", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    mocks.rpc.mockResolvedValue({ data: {
      action: "line_correction", invoice_id: invoiceId, correction_id: correctionId,
      tenant_line_reversal_count: 1, management_fee_reversal_count: 0,
      owner_invoice_line_reversal_count: 0, owner_allocation_reversal_count: 0,
    }, error: null });
    render(<DuplicateParkingControl invoice={invoice} onSuccess={onSuccess} />);
    await user.click(screen.getByText("Review duplicate parking"));
    expect(screen.getByText(/850.*825.*0 due/)).toBeTruthy();
    await user.click(screen.getByText("Cancel"));
    expect(mocks.rpc).not.toHaveBeenCalled();
    await user.click(screen.getByText("Review duplicate parking"));
    await user.click(screen.getByText("Remove duplicate charge"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("correct_tenant_invoice", expect.objectContaining({
      p_invoice_id: invoiceId, p_target_invoice_line_id: lineId, p_action: "duplicate_parking",
      p_organization_id: PILOT_ORGANIZATION_ID, p_idempotency_key: expect.any(String),
    }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("does not offer a correction without a duplicate reversal or after publication", () => {
    const onSuccess = vi.fn();
    const view = render(<DuplicateParkingControl invoice={{ ...invoice, settlements: [] }} onSuccess={onSuccess} />);
    expect(view.container.textContent).toBe("");
    view.rerender(<DuplicateParkingControl invoice={{ ...invoice, pdf: { ...invoice.pdf, publicationStatus: "published" } }} onSuccess={onSuccess} />);
    expect(view.container.textContent).toBe("");
  });

  it("rejects staff without admin rights and does not accept an unexpected correction result", async () => {
    const data = new FormData();
    data.set("invoiceId", invoiceId);
    data.set("lineId", lineId);
    data.set("idempotencyKey", crypto.randomUUID());
    mocks.context.mockResolvedValueOnce({ organizationId: PILOT_ORGANIZATION_ID, isSuperAdmin: false });
    expect((await removeDuplicateParkingAction({}, data)).status).toBe("error");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: { action: "void", invoice_id: invoiceId }, error: null });
    expect((await removeDuplicateParkingAction({}, data)).status).toBe("error");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
