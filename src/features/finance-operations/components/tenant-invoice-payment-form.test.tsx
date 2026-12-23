// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FinancialDraftBoundary, FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  FinanceOperationsActionState,
  TenantInvoiceSummary,
} from "../finance-operations.types";
import type { FinanceAccountOption } from "@/features/finance-accounts/finance-accounts.types";

const actionMocks = vi.hoisted(() => ({
  confirmOwnerCollectionAction: vi.fn(),
  recordTenantInvoicePaymentAction: vi.fn(),
}));

vi.mock("../actions", () => actionMocks);

import {
  TenantInvoicePaymentForm,
  type TenantPaymentReceiptResult,
} from "./tenant-invoice-payment-form";

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
  if (!globalThis.crypto?.randomUUID) {
    vi.stubGlobal("crypto", {
      randomUUID: () => "11111111-1111-4111-8111-111111111111",
    });
  }
});

afterEach(() => {
  cleanup();
  actionMocks.confirmOwnerCollectionAction.mockReset();
  actionMocks.recordTenantInvoicePaymentAction.mockReset();
  vi.unstubAllGlobals();
});

describe("TenantInvoicePaymentForm", () => {
  it("closes an open receiving-account picker while retaining an errored draft through recovery", async () => {
    const context = { generation: 2, status: "open", financial_start_date: "2026-10-01", enforced: true } as const;
    const fetchContext = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) });
    vi.stubGlobal("fetch", fetchContext);
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({ status: "error", message: "Check the payment reference" });
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<FinancialWriteProvider context={context} organizationId="org">
        <FinancialDraftBoundary expectedGeneration={2}>{paymentForm({
          invoice: invoice({ lines: [openLine("Rent", 200), openLine("Parking", 58)] }),
          payFromAccounts: [account(), { ...account(), id: "account-2", displayName: "Other bank" }],
        })}</FinancialDraftBoundary>
      </FinancialWriteProvider>);
    });
    const form = view!.container.querySelector("form")!;
    const key = valueOfNamedInput(view!.container, "idempotencyKey");
    fireEvent.change(screen.getByLabelText("Reference (optional)"), { target: { value: "First reference" } });
    fireEvent.submit(form);
    const error = await screen.findByText("Check the payment reference");
    // The form restores the submitted values in an effect that also focuses the error.
    await waitFor(() => expect(document.activeElement).toBe(error));
    fireEvent.change(screen.getByLabelText("Reference (optional)"), { target: { value: "Corrected reference" } });
    const allocation = form.querySelector<HTMLInputElement>('input[name^="allocation:"]')!;
    fireEvent.change(allocation, { target: { value: "100" } });
    fireEvent.input(form.querySelector('[name="settlementDate"]')!, { target: { value: "2026-10-12" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Received into" }), { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: "Other bank" }));
    const before = new FormData(form);
    expect(before.get("settlementDate")).toBe("2026-10-12");
    expect(before.get("receivingAccountId")).toBe("account-2");
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Received into" }), { key: "ArrowDown" });
    await screen.findByRole("listbox");
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(form.closest("[inert]")).not.toBeNull();
    fireEvent.submit(form);
    expect(actionMocks.recordTenantInvoicePaymentAction).toHaveBeenCalledTimes(1);

    await act(async () => { fireEvent.focus(window); });
    expect(form.closest("[inert]")).toBeNull();
    expect(valueOfNamedInput(view!.container, "reference")).toBe("Corrected reference");
    expect(allocation.value).toBe("100");
    expect(valueOfNamedInput(view!.container, "idempotencyKey")).toBe(key);
    expect(new FormData(form).get("settlementDate")).toBe(before.get("settlementDate"));
    expect(new FormData(form).get("receivingAccountId")).toBe(before.get("receivingAccountId"));
    expect(view!.container.querySelector("form")).toBe(form);
  });

  it("confirms dirty invoice switching and retains values and key when keeping edits", async () => {
    const user = userEvent.setup(); const onChooseAnother = vi.fn();
    const { container, rerender } = render(<TenantInvoicePaymentForm invoice={invoice()} onChooseAnother={onChooseAnother} onReceiptResult={vi.fn()} onSuccess={vi.fn()} ownerLabel="Owner" payFromAccounts={[account()]} />);
    const key = valueOfNamedInput(container, "idempotencyKey");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Reference (optional)"), { target: { value: "Keep reference" } });
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeTruthy();
    expect(onChooseAnother).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(valueOfNamedInput(container, "amount")).toBe("40");
    expect(valueOfNamedInput(container, "reference")).toBe("Keep reference");
    expect(valueOfNamedInput(container, "idempotencyKey")).toBe(key);
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onChooseAnother).toHaveBeenCalledOnce();
    expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
    rerender(<TenantInvoicePaymentForm invoice={invoice({ id: "invoice-2", balanceDue: 80 })} onChooseAnother={onChooseAnother} onReceiptResult={vi.fn()} onSuccess={vi.fn()} ownerLabel="Owner" payFromAccounts={[account()]} />);
    expect(valueOfNamedInput(container, "idempotencyKey")).not.toBe(key);
    expect(valueOfNamedInput(container, "amount")).toBe("80");
    expect(valueOfNamedInput(container, "reference")).toBe("");
  });

  it("allows clean invoice switching and blocks switching while saving", async () => {
    const user = userEvent.setup(); const onChooseAnother = vi.fn();
    const result = deferredActionResult();
    actionMocks.recordTenantInvoicePaymentAction.mockReturnValueOnce(result.promise);
    const { container } = render(<TenantInvoicePaymentForm invoice={invoice()} onChooseAnother={onChooseAnother} onReceiptResult={vi.fn()} onSuccess={vi.fn()} ownerLabel="Owner" payFromAccounts={[account()]} />);
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(onChooseAnother).toHaveBeenCalledOnce(); onChooseAnother.mockClear();
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose another" })).toHaveProperty("disabled", true));
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(onChooseAnother).not.toHaveBeenCalled();
    await act(async () => result.resolve({ status: "error", message: "Payment failed" }));
    await user.click(screen.getByRole("button", { name: "Choose another" }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeTruthy();
    expect(onChooseAnother).not.toHaveBeenCalled();
  });

  it("requires an actual received date when starting from a past transaction month", () => {
    const { container } = render(<TenantInvoicePaymentForm invoice={invoice()} selectedMonth="2024-10" ownerLabel="Owner" payFromAccounts={[account()]}
      onReceiptResult={vi.fn()} onSuccess={vi.fn()} submitLabel="Save payment" />);
    expect(valueOfNamedInput(container, "settlementDate")).toBe("");
    expect((screen.getByRole("button", { name: "Save payment" }) as HTMLButtonElement).disabled).toBe(true);
    expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
  });

  it("offers the rent month first when the money came before that month", () => {
    const { container } = renderForm({ invoice: invoice({ billingPeriodStart: "2099-01-01", collectionRoute: "through_ips" }) });
    expect(screen.getByText(/the money came earlier/)).not.toBeNull();
    expect(valueOfNamedInput(container, "saveInRentMonth")).toBe("2099-01-01");
    fireEvent.click(screen.getByRole("radio", { name: /Shows on that month/ }));
    expect(container.querySelector('[name="saveInRentMonth"]')).toBeNull();
  });

  it("does not ask about the month for rent paid in its own month or collected by the owner", () => {
    renderForm({ invoice: invoice({ billingPeriodStart: "2024-01-01", collectionRoute: "through_ips" }) });
    renderForm({ invoice: invoice({ billingPeriodStart: "2099-01-01", collectionRoute: "direct_to_owner" }) });
    expect(screen.queryByText(/the money came earlier/)).toBeNull();
  });

  it("submits an IPS payment with the authoritative field names", () => {
    const { container } = renderForm({
      invoice: invoice({ collectionRoute: "through_ips" }),
      submitLabel: "Record USD 258.00 payment",
    });

    expect(screen.getByLabelText("Amount").getAttribute("name")).toBe("amount");
    expect(screen.getByRole("combobox", { name: "Received date" })).not.toBeNull();
    expect(
      container.querySelector('[name="settlementDate"]'),
    ).not.toBeNull();
    expect(
      screen.getByRole("combobox", { name: "Received into" }),
    ).not.toBeNull();
    expect(
      container.querySelector('[name="receivingAccountId"]'),
    ).not.toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Record USD 258.00 payment",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("labels and submits the entered partial payment amount", async () => {
    const user = userEvent.setup();
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      message: "Payment recorded.",
      paymentId: "payment-partial",
      publicationStatus: "published",
      status: "success",
    });
    const { container } = renderForm({ showAmountInSubmitLabel: true });
    const amount = screen.getByLabelText("Amount");

    await user.clear(amount);
    await user.type(amount, "125.50");

    expect(
      screen.getByRole("button", { name: "Record USD 125.50 payment" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record USD 258.00 payment" }),
    ).toBeNull();
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(actionMocks.recordTenantInvoicePaymentAction).toHaveBeenCalledOnce();
    });
    expect(
      actionMocks.recordTenantInvoicePaymentAction.mock.calls[0][1].get("amount"),
    ).toBe("125.50");
  });

  it.each([
    "", "invalid", "USD 125.50", "-1", "0", "Infinity", "1e309",
    "1.005", "0.001", "125.501",
  ])(
    "does not display an amount confirmation for %j",
    (amount) => {
      renderForm({ showAmountInSubmitLabel: true });

      fireEvent.change(screen.getByLabelText("Amount"), {
        target: { value: amount },
      });

      expect(screen.getByRole("button", { name: "Record payment" })).not.toBeNull();
      expect(
        screen.queryByRole("button", { name: /Record USD .* payment/ }),
      ).toBeNull();
      expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["0.29", "USD 0.29"],
    ["1.000", "USD 1.00"],
  ])("confirms the exact cent amount %s", (amount, display) => {
    const { container } = renderForm({ showAmountInSubmitLabel: true });

    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: amount },
    });

    expect(
      screen.getByRole("button", { name: `Record ${display} payment` }),
    ).not.toBeNull();
    expect(new FormData(container.querySelector("form")!).get("amount")).toBe(amount);
  });

  it("keeps the default payment action label unchanged", () => {
    renderForm();

    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "125.50" },
    });

    expect(screen.getByRole("button", { name: "Record payment" })).not.toBeNull();
  });

  it("keeps multiple receiving accounts explicit and shows automatic owner allocation", () => {
    const { container } = renderForm({
      payFromAccounts: [
        {
          accountClass: "asset",
          accountSubtype: "bank",
          displayName: "Operating bank account",
          id: "account-bank",
          propertyId: null,
        },
        {
          accountClass: "asset",
          accountSubtype: "cash",
          displayName: "Front desk cash",
          id: "account-cash",
          propertyId: null,
        },
      ],
    });

    expect(valueOfNamedInput(container, "receivingAccountId")).toBe("");
    expect(screen.getByText("Applied to")).not.toBeNull();
    expect(screen.getByText("Sokha Vannak")).not.toBeNull();
    expect(screen.getByText("HOME — Riverside Home")).not.toBeNull();

  });

  it("selects the configured operating account when several receiving accounts are eligible", () => {
    const { container } = renderForm({
      payFromAccounts: [
        {
          accountClass: "asset",
          accountSubtype: "cash",
          defaultRoleCodes: [],
          displayName: "Front desk cash",
          id: "account-cash",
          propertyId: null,
          systemRoleCode: null,
        },
        {
          accountClass: "asset",
          accountSubtype: "bank",
          defaultRoleCodes: ["operating_bank"],
          displayName: "Configured operating bank",
          id: "account-operating",
          propertyId: null,
          systemRoleCode: "operating_bank",
        },
      ],
    });

    expect(valueOfNamedInput(container, "receivingAccountId")).toBe(
      "account-operating",
    );
  });

  it("selects the only eligible receiving account", () => {
    const { container } = renderForm({
      payFromAccounts: [
        {
          accountClass: "asset",
          accountSubtype: "bank",
          displayName: "Operating bank account",
          id: "account-bank",
          propertyId: null,
        },
      ],
    });

    expect(valueOfNamedInput(container, "receivingAccountId")).toBe(
      "account-bank",
    );
    expect(screen.getAllByText("Operating bank account").length).toBeGreaterThan(0);
    expect(screen.queryByText(/OPS-USD/)).toBeNull();
  });

  it("prefers the invoice property's configured receiving account and allows override", () => {
    const { container } = renderForm({
      payFromAccounts: [
        {
          accountClass: "asset",
          accountSubtype: "bank",
          displayName: "Main company account",
          id: "account-global",
          propertyId: null,
        },
        {
          accountClass: "asset",
          accountSubtype: "bank",
          displayName: "Riverside operating account",
          id: "account-property",
          propertyId: "property-1",
        },
      ],
    });

    expect(valueOfNamedInput(container, "receivingAccountId")).toBe(
      "account-property",
    );
    expect(
      screen.getAllByText("Riverside operating account").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("Main company account").length).toBeGreaterThan(0);

  });

  it("explains automatic allocation, payment reference, and receipt consequences", () => {
    renderForm({
      invoice: invoice({
        lines: [openLine("Rent", 200), openLine("Parking", 58)],
      }),
    });

    const details = screen.getByText("How payment is applied").closest("details");
    expect(details).toHaveProperty("open", false);
    expect(screen.getByText("A receipt is prepared after saving.")).not.toBeNull();
    expect(screen.getByText(/Rent first, then other charges in invoice order/i)).not.toBeNull();
    expect(screen.getByLabelText("Reference (optional)")).not.toBeNull();
    expect(
      screen.getByText(/If the PDF receipt fails, your payment stays saved/i),
    ).not.toBeNull();
    expect(
      screen.getByText(/Try creating the receipt again/i),
    ).not.toBeNull();
  });

  it("resets submission state and idempotency when the invoice identity changes", async () => {
    const firstSuccess = vi.fn();
    const nextSuccess = vi.fn();
    const nextReceipt = vi.fn();
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      artifactHref: "/api/finance/documents/receipt-1",
      message: "Payment recorded.",
      paymentId: "payment-1",
      publicationStatus: "published",
      status: "success",
    });
    const view = render(
      paymentForm({
        invoice: invoice({ id: "invoice-1" }),
        onSuccess: firstSuccess,
      }),
    );
    const firstIdempotencyKey = valueOfNamedInput(
      view.container,
      "idempotencyKey",
    );

    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => {
      expect(firstSuccess).toHaveBeenCalledOnce();
    });

    view.rerender(
      paymentForm({
        invoice: invoice({
          id: "invoice-2",
          invoiceNumber: "INV-202608-002",
        }),
        onReceiptResult: nextReceipt,
        onSuccess: nextSuccess,
      }),
    );

    expect(valueOfNamedInput(view.container, "invoiceId")).toBe("invoice-2");
    expect(valueOfNamedInput(view.container, "idempotencyKey")).not.toBe(
      firstIdempotencyKey,
    );
    expect(nextReceipt).not.toHaveBeenCalled();
    expect(nextSuccess).not.toHaveBeenCalled();
  });

  it("ignores stale success and delivers each current result exactly once", async () => {
    const staleResult = deferredActionResult();
    const staleReceipt = vi.fn();
    const staleSuccess = vi.fn();
    const currentReceipt = vi.fn();
    const currentSuccess = vi.fn();
    const replacementReceipt = vi.fn();
    const replacementSuccess = vi.fn();
    actionMocks.recordTenantInvoicePaymentAction
      .mockImplementationOnce(() => staleResult.promise)
      .mockResolvedValueOnce({
        artifactHref: "/api/finance/documents/receipt-current",
        message: "Current payment recorded.",
        paymentId: "payment-current",
        publicationStatus: "published",
        status: "success",
      });
    const view = render(
      paymentForm({
        invoice: invoice({ id: "invoice-stale" }),
        onReceiptResult: staleReceipt,
        onSuccess: staleSuccess,
      }),
    );

    fireEvent.submit(view.container.querySelector("form")!);
    view.rerender(
      paymentForm({
        invoice: invoice({ id: "invoice-current" }),
        onReceiptResult: currentReceipt,
        onSuccess: currentSuccess,
      }),
    );

    await act(async () => {
      staleResult.resolve({
        artifactHref: "/api/finance/documents/receipt-stale",
        message: "Stale payment recorded.",
        paymentId: "payment-stale",
        publicationStatus: "published",
        status: "success",
      });
      await staleResult.promise;
    });

    expect(staleReceipt).not.toHaveBeenCalled();
    expect(staleSuccess).not.toHaveBeenCalled();
    expect(currentReceipt).not.toHaveBeenCalled();
    expect(currentSuccess).not.toHaveBeenCalled();

    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => {
      expect(currentReceipt).toHaveBeenCalledOnce();
      expect(currentSuccess).toHaveBeenCalledOnce();
    });

    view.rerender(
      paymentForm({
        invoice: invoice({ id: "invoice-current" }),
        onReceiptResult: replacementReceipt,
        onSuccess: replacementSuccess,
      }),
    );
    await act(async () => {});

    expect(currentReceipt).toHaveBeenCalledOnce();
    expect(currentSuccess).toHaveBeenCalledOnce();
    expect(replacementReceipt).not.toHaveBeenCalled();
    expect(replacementSuccess).not.toHaveBeenCalled();
  });

  it("keeps allocations collapsed unless more than one line is outstanding", () => {
    const view = renderForm({
      invoice: invoice({
        lines: [openLine("Rent", 200), openLine("Parking", 58)],
      }),
    });

    expect(screen.getByText("How payment is applied")).not.toBeNull();
    expect(
      view.container.querySelector('[name="allocation:line-rent"]'),
    ).not.toBeNull();
    expect(
      view.container.querySelector('[name="allocation:line-parking"]'),
    ).not.toBeNull();

    view.unmount();
    const singleLineView = renderForm({
      invoice: invoice({
        lines: [openLine("Rent", 258), openLine("Parking", 0)],
      }),
    });
    expect(singleLineView.container.querySelector('[name="allocation:line-rent"]')).toBeNull();
    expect(singleLineView.container.querySelector('[name="allocation:line-parking"]')).toBeNull();
  });

  it.each([
    {
      actionResult: {
        artifactHref: "/api/finance/documents/receipt-1",
        message: "Payment recorded.",
        paymentId: "payment-1",
        publicationStatus: "published" as const,
        status: "success" as const,
      },
      expectedReceipt: {
        href: "/api/finance/documents/receipt-1",
        paymentId: "payment-1",
        unavailable: false,
      },
      label: "publication succeeds",
    },
    {
      actionResult: {
        message: "Payment recorded. Receipt unavailable.",
        paymentId: "payment-2",
        publicationStatus: "failed" as const,
        status: "success" as const,
      },
      expectedReceipt: {
        href: null,
        paymentId: "payment-2",
        unavailable: true,
      },
      label: "publication fails",
    },
    {
      actionResult: {
        message: "Payment recorded. Receipt history needs finance support review. Retrying cannot resolve the payment order.",
        paymentId: "payment-3",
        publicationStatus: "failed" as const,
        receiptRequiresReview: true,
        status: "success" as const,
      },
      expectedReceipt: {
        href: null,
        paymentId: "payment-3",
        requiresReview: true,
        unavailable: true,
      },
      label: "receipt history requires review",
    },
  ])(
    "reports receipt publication when $label without changing payment success",
    async ({ actionResult, expectedReceipt }) => {
      const onReceiptResult = vi.fn();
      const onSuccess = vi.fn();
      actionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce(
        actionResult,
      );
      const { container } = renderForm({ onReceiptResult, onSuccess });

      fireEvent.submit(container.querySelector("form")!);

      await waitFor(() => {
        expect(onReceiptResult).toHaveBeenCalledWith(expectedReceipt);
      });
      expect(onSuccess).toHaveBeenCalledWith(actionResult.message);
    },
  );

  it("associates and focuses an authoritative payment error", async () => {
    const user = userEvent.setup();
    actionMocks.recordTenantInvoicePaymentAction.mockResolvedValueOnce({
      message: "The selected receiving account is unavailable.",
      status: "error",
    });
    const { container } = renderForm({ showAmountInSubmitLabel: true });
    const amount = screen.getByLabelText("Amount");
    const reference = screen.getByLabelText("Reference (optional)");

    await user.clear(amount);
    await user.type(amount, "125.50");
    await user.type(reference, "Bank transfer 42");
    const form = container.querySelector("form")!;
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(form.getAttribute("aria-describedby")).toBe(alert.id);
    await waitFor(() => {
      expect(document.activeElement).toBe(alert);
    });
    expect((amount as HTMLInputElement).value).toBe("125.50");
    expect((reference as HTMLInputElement).value).toBe("Bank transfer 42");
    expect(
      screen.getByRole("button", { name: "Record USD 125.50 payment" }),
    ).not.toBeNull();
  });

  it("restores safe inputs and refocuses feedback for consecutive errors", async () => {
    const user = userEvent.setup();
    actionMocks.recordTenantInvoicePaymentAction
      .mockResolvedValueOnce({
        message: "The first receiving account is unavailable.",
        status: "error",
      })
      .mockResolvedValueOnce({
        message: "The replacement receiving account is unavailable.",
        status: "error",
      });
    const { container } = renderForm();
    const amount = screen.getByLabelText("Amount") as HTMLInputElement;
    const reference = screen.getByLabelText(
      "Reference (optional)",
    ) as HTMLInputElement;
    const form = container.querySelector("form")!;

    await user.clear(amount);
    await user.type(amount, "125.50");
    await user.type(reference, "First transfer");
    fireEvent.submit(form);

    const firstAlert = await screen.findByText(
      "The first receiving account is unavailable.",
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(firstAlert);
    });
    expect(amount.value).toBe("125.50");
    expect(reference.value).toBe("First transfer");

    await user.clear(amount);
    await user.type(amount, "98.75");
    await user.clear(reference);
    await user.type(reference, "Replacement transfer");
    fireEvent.submit(form);

    const secondAlert = await screen.findByText(
      "The replacement receiving account is unavailable.",
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(secondAlert);
    });
    expect(amount.value).toBe("98.75");
    expect(reference.value).toBe("Replacement transfer");
  });

  it("uses owner confirmation authority without exposing IPS deposit fields", async () => {
    actionMocks.confirmOwnerCollectionAction.mockResolvedValueOnce({
      message: "Owner collection confirmed.",
      status: "success",
    });
    const onSuccess = vi.fn();
    const { container } = renderForm({
      invoice: invoice({ collectionRoute: "direct_to_owner" }),
      onSuccess,
    });

    expect(screen.queryByLabelText("Received into")).toBeNull();
    expect(
      screen.getByText(/does not add cash to the property account/i),
    ).not.toBeNull();
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(actionMocks.confirmOwnerCollectionAction).toHaveBeenCalledOnce();
      expect(onSuccess).toHaveBeenCalledWith("Owner collection confirmed.");
    });
    expect(actionMocks.recordTenantInvoicePaymentAction).not.toHaveBeenCalled();
  });
});

function renderForm({
  invoice: invoiceValue = invoice({ collectionRoute: "through_ips" }),
  onReceiptResult = vi.fn(),
  onSuccess = vi.fn(),
  ownerLabel = "Sokha Vannak",
  payFromAccounts = [account()],
  showAmountInSubmitLabel,
  submitLabel,
}: {
  invoice?: TenantInvoiceSummary;
  onReceiptResult?: (result: TenantPaymentReceiptResult) => void;
  onSuccess?: (message: string) => void;
  ownerLabel?: string;
  payFromAccounts?: FinanceAccountOption[];
  showAmountInSubmitLabel?: boolean;
  submitLabel?: string;
} = {}) {
  return render(
    paymentForm({
      invoice: invoiceValue,
      onReceiptResult,
      onSuccess,
      ownerLabel,
      payFromAccounts,
      showAmountInSubmitLabel,
      submitLabel,
    }),
  );
}

function paymentForm({
  invoice: invoiceValue,
  onReceiptResult = vi.fn(),
  onSuccess = vi.fn(),
  ownerLabel = "Sokha Vannak",
  payFromAccounts = [account()],
  showAmountInSubmitLabel,
  submitLabel,
}: {
  invoice: TenantInvoiceSummary;
  onReceiptResult?: (result: TenantPaymentReceiptResult) => void;
  onSuccess?: (message: string) => void;
  ownerLabel?: string;
  payFromAccounts?: FinanceAccountOption[];
  showAmountInSubmitLabel?: boolean;
  submitLabel?: string;
}) {
  return (
    <TenantInvoicePaymentForm
      invoice={invoiceValue}
      onReceiptResult={onReceiptResult}
      onSuccess={onSuccess}
      ownerLabel={ownerLabel}
      payFromAccounts={payFromAccounts}
      showAmountInSubmitLabel={showAmountInSubmitLabel}
      submitLabel={submitLabel}
    />
  );
}

function valueOfNamedInput(container: HTMLElement, name: string) {
  return (container.querySelector(`[name="${name}"]`) as HTMLInputElement).value;
}

function deferredActionResult() {
  let resolve!: (result: FinanceOperationsActionState) => void;
  const promise = new Promise<FinanceOperationsActionState>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function invoice(
  overrides: Partial<TenantInvoiceSummary> = {},
): TenantInvoiceSummary {
  return {
    balanceDue: 258,
    billingPeriodStart: "2026-08-01",
    collectedByOwner: 0,
    collectionRoute: "through_ips",
    dueDate: "2026-08-05",
    generationSource: "scheduled",
    id: "invoice-1",
    invoiceNumber: "INV-202608-001",
    isProrated: false,
    issueDate: "2026-08-01",
    leaseId: "lease-1",
    lines: [openLine("Rent", 258)],
    occupantLabels: ["Dara Tenant"],
    paidThroughIps: 0,
    paymentStatus: "unpaid",
    pdf: {
      artifactId: null,
      href: null,
      publicationStatus: "not_published",
      publishedAt: null,
    },
    propertyId: "property-1",
    propertyLabel: "HOME — Riverside Home",
    publicationSnapshot: null,
    recipientLabel: "Dara Tenant",
    settlements: [],
    totalAmount: 258,
    unitId: "unit-1",
    unitLabel: "HOME — Unit 01",
    ...overrides,
  };
}

function openLine(label: string, balanceDue: number) {
  return {
    amount: balanceDue,
    balanceDue,
    id: `line-${label.toLowerCase()}`,
    label,
    lineType: label.toLowerCase(),
  };
}

function account(): FinanceAccountOption {
  return {
    accountClass: "asset",
    accountSubtype: "bank",
    displayName: "Operating",
    id: "account-1",
    propertyId: "property-1",
  };
}
