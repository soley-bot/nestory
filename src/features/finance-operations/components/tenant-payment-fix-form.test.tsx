// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { PilotAttemptMonitor } from "@/lib/observability/blocked-attempt-client";
import type { TenantInvoiceSettlement, TenantInvoiceSummary } from "../finance-operations.types";

const mocks = vi.hoisted(() => ({ fix: vi.fn(), remove: vi.fn() }));
vi.mock("../payment-fix-actions", () => ({ fixTenantPaymentAction: mocks.fix, removeTenantPaymentAction: mocks.remove }));
vi.mock("@/components/ui/select-control", () => ({ SelectControl: (props: { ariaLabel: string; disabled?: boolean; value: string; options: { value: string; label: string }[]; onValueChange: (value: string) => void }) => <select aria-label={props.ariaLabel} disabled={props.disabled} value={props.value} onChange={(event) => props.onValueChange(event.target.value)}><option value="" />{props.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));

import { TenantPaymentCorrectionForm } from "./tenant-payment-fix-form";

afterEach(() => { cleanup(); mocks.fix.mockReset(); mocks.remove.mockReset(); vi.restoreAllMocks(); });

function settlement(id: string, amount: number, date: string): TenantInvoiceSettlement {
  return { amount, date, id, isReversed: false, reference: null, receipt: null, receiptNumber: null, reversalReason: null, route: "through_ips" };
}

const invoice = {
  id: "bill-1",
  balanceDue: 0,
  billingPeriodStart: "2026-11-01",
  invoiceNumber: "INV-202611-001",
  recipientLabel: "Dara Chan",
  settlements: [settlement("pay-1", 300, "2026-11-03"), settlement("pay-2", 200, "2026-11-10")],
  unitLabel: "A-01",
} as unknown as TenantInvoiceSummary;

describe("fix payment form", () => {
  it("checks future dates against the property clock before submitting", () => {
    const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    render(<PilotAttemptMonitor />);
    render(
      <BusinessDateProvider businessDate="2026-11-10" serverTime="2026-11-10T04:00:00Z" timeZone="Asia/Phnom_Penh">
        <TenantPaymentCorrectionForm intent="fix" invoice={invoice} onSuccess={vi.fn()} settlementId="pay-1" />
      </BusinessDateProvider>,
    );
    const save = screen.getByRole("button", { name: "Save" });
    const date = save.closest("form")!.querySelector('input[name="settlementDate"]')!;
    fireEvent.input(date, { target: { value: "2026-11-11" } });
    expect(screen.getByText("Choose today or an earlier date.")).toBeTruthy();
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(send).not.toHaveBeenCalled();
    fireEvent.pointerDown(save.parentElement!, { button: 0, isPrimary: true });
    expect(send).toHaveBeenCalledExactlyOnceWith("/api/workspace/blocked-attempt", expect.objectContaining({
      body: JSON.stringify({ operation: "payment_fix", reason: "future_date", stage: "validation" }),
    }));
    fireEvent.input(date, { target: { value: "2026-11-10" } });
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(mocks.fix).not.toHaveBeenCalled();
  });

  it("changes only the received date with the original amount and reference", async () => {
    const original = { ...settlement("pay-1", 300, "2026-11-03"), reference: " Bank receipt " };
    const dateInvoice = { ...invoice, settlements: [original] } as TenantInvoiceSummary;
    render(<TenantPaymentCorrectionForm intent="change_date" invoice={dateInvoice} onSuccess={vi.fn()} settlementId={original.id} />);

    expect(screen.queryByRole("textbox", { name: "Amount" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Reference (optional)" })).toBeNull();
    const save = screen.getByRole("button", { name: "Save date" });
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("combobox", { name: "Received date" })).toBeTruthy();
    fireEvent.input(document.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-11-04" } });
    expect(save.hasAttribute("disabled")).toBe(false);
    const form = save.closest("form")!;
    const data = new FormData(form);
    expect(data.get("amount")).toBe("300.00");
    expect(data.get("originalAmount")).toBe("300.00");
    expect(data.get("reference")).toBe("Bank receipt");
    expect(data.get("originalReference")).toBe("Bank receipt");
    expect(data.get("settlementDate")).toBe("2026-11-04");
    expect(data.get("intent")).toBe("dateOnly");
  });

  it("routes a date-only change from Fix through the same safe intent", () => {
    render(<TenantPaymentCorrectionForm canChangeRentReceiptDate intent="fix" invoice={{ ...invoice, settlements: [settlement("pay-1", 300, "2026-11-03")] }} onSuccess={vi.fn()} />);
    const form = screen.getByRole("button", { name: "Save" }).closest("form")!;
    expect(new FormData(form).get("intent")).toBeNull();
    fireEvent.input(form.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-11-04" } });
    expect(new FormData(form).get("intent")).toBe("dateOnly");
  });
  it("shows the effect on the bill, keeps the draft on rejection and submits changed details with a new key", async () => {
    const send = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Diagnostics offline"));
    render(<PilotAttemptMonitor />);
    mocks.fix.mockResolvedValueOnce({ status: "error", message: "That month is closed." })
      .mockResolvedValueOnce({ status: "success", message: "Payment updated." });
    const user = userEvent.setup();
    const success = vi.fn();
    render(<TenantPaymentCorrectionForm canChangeRentReceiptDate intent="fix" invoice={invoice} onSuccess={success} />);

    const chooser = screen.getByRole("combobox", { name: "Which payment?" }) as HTMLSelectElement;
    await user.selectOptions(chooser, "pay-1");
    expect(chooser.disabled).toBe(false);
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "250");
    const save = screen.getByRole("button", { name: "Save" });
    const form = save.closest("form")!;
    fireEvent.input(form.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-10-20" } });
    await user.type(screen.getByRole("textbox", { name: "Reference (optional)" }), "October");
    expect(screen.getByText("03 Nov 2026 → 20 Oct 2026")).toBeTruthy();
    expect(screen.getByText("USD 300.00 → USD 250.00")).toBeTruthy();
    expect(screen.getByText(/Balance after saving/).textContent).toContain("USD 50.00");
    expect(screen.getByText(/original payment stays/i)).toBeTruthy();
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).toContain("That month is closed.");
    expect(send).toHaveBeenCalledExactlyOnceWith("/api/workspace/blocked-attempt", expect.objectContaining({
      body: JSON.stringify({ operation: "payment_fix", reason: "period_locked", stage: "save" }),
    }));
    expect(success).not.toHaveBeenCalled();
    await waitFor(() => expect(chooser.disabled).toBe(false));
    expect(chooser.value).toBe("pay-1");
    expect(screen.getByDisplayValue("250")).toBe(amount);
    expect(screen.getByDisplayValue("October")).toBeTruthy();
    expect(new FormData(form).get("settlementDate")).toBe("2026-10-20");
    const submitted = mocks.fix.mock.calls[0][1] as FormData;
    expect(submitted.has("oldCancelled")).toBe(false);
    expect(submitted.has("intent")).toBe(false);
    expect(submitted.get("idempotencyKey")).toBeTruthy();
    fireEvent.input(form.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-11-01" } });
    await act(async () => { fireEvent.submit(form); });
    expect(mocks.fix).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(success).toHaveBeenCalledWith("Payment updated."));
    expect(mocks.fix.mock.calls[1][1].get("idempotencyKey")).not.toBe(submitted.get("idempotencyKey"));
    expect(success).toHaveBeenCalledTimes(1);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("reuses the same request for an unchanged date retry when the response was lost", async () => {
    mocks.fix.mockRejectedValueOnce(new Error("Network error")).mockResolvedValueOnce({ status: "success" });
    const user = userEvent.setup();
    const success = vi.fn();
    render(<TenantPaymentCorrectionForm intent="change_date" invoice={invoice} settlementId="pay-2" onSuccess={success} />);
    const save = screen.getByRole("button", { name: "Save date" });
    fireEvent.input(document.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-10-31" } });
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).toMatch(/check payment history/i);
    expect(screen.queryByText(/original payment stays/i)).toBeNull();
    expect(success).not.toHaveBeenCalled();
    await act(async () => { fireEvent.submit(save.closest("form")!); });
    expect(mocks.fix).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    const submitted = mocks.fix.mock.calls.map(call => call[1] as FormData);
    expect(submitted[0].get("idempotencyKey")).toBeTruthy();
    expect(submitted[1].get("idempotencyKey")).toBe(submitted[0].get("idempotencyKey"));
    expect(submitted[1].get("intent")).toBe("dateOnly");
    expect(submitted[1].get("settlementDate")).toBe("2026-10-31");
    expect(submitted[1].get("amount")).toBe("200.00");
    expect(submitted[1].get("settlementId")).toBe("pay-2");
  });

  it("backdates a direct owner confirmation without turning it into an IPS receipt or submitting twice", async () => {
    const original = { ...settlement("owner-1", 450, "2026-11-03"), route: "direct_to_owner" as const };
    const success = vi.fn();
    mocks.fix.mockResolvedValueOnce({ status: "success", message: "Rent received by the owner was corrected." });
    render(<TenantPaymentCorrectionForm canChangeRentReceiptDate intent="fix" invoice={{ ...invoice, settlements: [original] }} onSuccess={success} />);
    expect(screen.getByText("Owner directly")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Confirmed date" })).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save" });
    const form = save.closest("form")!;
    fireEvent.input(form.querySelector('input[name="settlementDate"]')!, { target: { value: "2026-10-30" } });
    await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(mocks.fix).toHaveBeenCalledTimes(1);
    const submitted = mocks.fix.mock.calls[0][1] as FormData;
    expect(submitted.get("route")).toBe("direct_to_owner");
    expect(submitted.get("settlementId")).toBe(original.id);
    expect(submitted.get("settlementDate")).toBe("2026-10-30");
    expect(submitted.has("intent")).toBe(false);
    expect(success).toHaveBeenCalledExactlyOnceWith("Rent received by the owner was corrected.");
    expect(save.hasAttribute("disabled")).toBe(true);
  });

  it("allows just one submission while a reversal is pending and preserves its reason on failure", async () => {
    let rejectRemoval!: () => void;
    mocks.remove.mockImplementationOnce(() => new Promise(resolve => {
      rejectRemoval = () => resolve({ status: "error", message: "The owner has already used this money." });
    })).mockResolvedValueOnce({ status: "success" });
    const user = userEvent.setup();
    const success = vi.fn();
    render(<TenantPaymentCorrectionForm intent="remove" invoice={invoice} onSuccess={success} />);
    const chooser = screen.getByRole("combobox", { name: "Which payment?" }) as HTMLSelectElement;
    await user.selectOptions(chooser, "pay-1");
    const reason = screen.getByRole("combobox", { name: "Why remove it?" }) as HTMLSelectElement;
    await user.selectOptions(reason, "Entered twice");
    const remove = screen.getByRole("button", { name: "Remove payment" }) as HTMLButtonElement;
    expect(screen.getByText(/Balance after removal/).textContent).toContain("USD 300.00");
    const form = remove.closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(1));
    expect(chooser.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    rejectRemoval();
    expect((await screen.findByRole("alert")).textContent).toContain("already used");
    expect(reason.value).toBe("Entered twice");
    await waitFor(() => expect(chooser.disabled).toBe(false));
    const first = mocks.remove.mock.calls[0][1] as FormData;
    expect(first.get("reversalDate")).toBe("2026-11-03");
    expect(first.get("reason")).toBe("Entered twice");
    expect(first.get("idempotencyKey")).toBeTruthy();
    await act(async () => { fireEvent.submit(form); });
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1));
    expect(mocks.remove.mock.calls[1][1].get("idempotencyKey")).toBe(first.get("idempotencyKey"));
    expect(mocks.fix).not.toHaveBeenCalled();
  });
});
