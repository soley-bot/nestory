// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TenantInvoiceSettlement, TenantInvoiceSummary } from "../finance-operations.types";

const mocks = vi.hoisted(() => ({ fix: vi.fn(), remove: vi.fn() }));
vi.mock("../payment-fix-actions", () => ({ fixTenantPaymentAction: mocks.fix, removeTenantPaymentAction: mocks.remove }));
vi.mock("@/components/ui/select-control", () => ({ SelectControl: (props: { ariaLabel: string; disabled?: boolean; value: string; options: { value: string; label: string }[]; onValueChange: (value: string) => void }) => <select aria-label={props.ariaLabel} disabled={props.disabled} value={props.value} onChange={(event) => props.onValueChange(event.target.value)}><option value="" />{props.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));

import { TenantPaymentCorrectionForm } from "./tenant-payment-fix-form";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function settlement(id: string, amount: number, date: string): TenantInvoiceSettlement {
  return { amount, date, id, isReversed: false, reference: null, receipt: null, receiptNumber: null, reversalReason: null, route: "through_ips" };
}

const invoice = {
  balanceDue: 0,
  billingPeriodStart: "2026-11-01",
  invoiceNumber: "INV-202611-001",
  recipientLabel: "Dara Chan",
  settlements: [settlement("pay-1", 300, "2026-11-03"), settlement("pay-2", 200, "2026-11-10")],
  unitLabel: "A-01",
} as unknown as TenantInvoiceSummary;

describe("fix payment form", () => {
  it("stays on the chosen payment while the old one is cancelled but the new one is not saved", async () => {
    mocks.fix.mockResolvedValue({ status: "error", oldCancelled: true, message: "The old payment is cancelled, but the new one was not saved." });
    const user = userEvent.setup();
    render(<TenantPaymentCorrectionForm intent="fix" invoice={invoice} onSuccess={vi.fn()} />);

    const chooser = screen.getByRole("combobox", { name: "Which payment?" }) as HTMLSelectElement;
    await user.selectOptions(chooser, "pay-1");
    expect(chooser.disabled).toBe(false);
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "250");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(chooser.disabled).toBe(true));
    expect(chooser.value).toBe("pay-1");
    expect(screen.getByText(/old payment is cancelled/)).toBeTruthy();
  });
});
