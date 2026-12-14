// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TenantInvoiceSummary } from "@/features/finance-operations/finance-operations.types";

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("../rent-bill-route-actions", () => ({
  correctRentBillRouteAction: mocks.action,
}));

import { TenantInvoiceRouteControl } from "./tenant-invoice-route-control";

const successMessage = "Saved. You can now record the payment on this bill.";

beforeAll(() => {
  if (!globalThis.crypto?.randomUUID) {
    vi.stubGlobal("crypto", {
      randomUUID: () => "11111111-1111-4111-8111-111111111111",
    });
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function invoice(
  overrides: Partial<TenantInvoiceSummary> = {},
): TenantInvoiceSummary {
  return {
    balanceDue: 1700,
    billingPeriodStart: "2026-09-01",
    collectedByOwner: 0,
    collectionRoute: "through_ips",
    dueDate: "2026-09-07",
    generationSource: "scheduled",
    id: "00000000-0000-4000-8000-000000000001",
    invoiceNumber: "INV-202609-5008",
    isProrated: false,
    issueDate: "2026-09-01",
    leaseId: "00000000-0000-4000-8000-000000000002",
    lines: [
      {
        amount: 1700,
        balanceDue: 1700,
        id: "00000000-0000-4000-8000-000000000003",
        label: "Rent",
        lineType: "rent",
      },
    ],
    occupantLabels: ["Tenant"],
    paidThroughIps: 0,
    paymentStatus: "unpaid",
    pdf: {
      artifactId: null,
      href: null,
      publicationStatus: "not_published",
      publishedAt: null,
    },
    propertyId: "00000000-0000-4000-8000-000000000004",
    propertyLabel: "The Peak",
    publicationSnapshot: null,
    recipientLabel: "Tenant",
    settlements: [],
    totalAmount: 1700,
    unitId: "00000000-0000-4000-8000-000000000005",
    unitLabel: "The Peak #5008",
    ...overrides,
  };
}

describe("TenantInvoiceRouteControl", () => {
  it("shows the bill, the collector now and the new collector, then saves", async () => {
    mocks.action.mockResolvedValue({ message: successMessage, status: "success" });
    const onSuccess = vi.fn();
    const user = userEvent.setup();

    render(
      <TenantInvoiceRouteControl
        canCorrectFinance
        collectorLabel="IPS"
        invoice={invoice({ collectionRoute: "direct_to_owner" })}
        onSuccess={onSuccess}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Change who collects" }));
    const dialog = screen.getByRole("dialog", { name: "Change who collects this rent" });
    expect(within(dialog).getByText("INV-202609-5008")).not.toBeNull();
    expect(within(dialog).getByText("The Peak #5008")).not.toBeNull();
    expect(within(dialog).getByText("Collected by owner")).not.toBeNull();
    expect(within(dialog).getByText("Collected by IPS")).not.toBeNull();
    expect(within(dialog).getByText(/changes only this bill/)).not.toBeNull();

    const save = within(dialog).getByRole("button", { name: "Save change" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await user.type(within(dialog).getByLabelText("Why are you changing it?"), "IPS collects this rent");
    await user.click(save);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(successMessage));
    const sent = mocks.action.mock.calls[0][1] as FormData;
    expect(sent.get("expectedRoute")).toBe("direct_to_owner");
    expect(sent.get("newRoute")).toBe("through_ips");
    expect(sent.get("invoiceId")).toBe("00000000-0000-4000-8000-000000000001");
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("keeps the window open and shows the reason when the change is refused", async () => {
    mocks.action.mockResolvedValue({ message: "This month is closed. Reopen it before changing this rent bill.", status: "error" });
    const onSuccess = vi.fn();
    const user = userEvent.setup();

    render(<TenantInvoiceRouteControl canCorrectFinance collectorLabel="IPS" invoice={invoice()} onSuccess={onSuccess} />);

    await user.click(screen.getByRole("button", { name: "Change who collects" }));
    const dialog = screen.getByRole("dialog", { name: "Change who collects this rent" });
    await user.type(within(dialog).getByLabelText("Why are you changing it?"), "Owner collects this rent");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));

    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toMatch(/month is closed/));
    expect(onSuccess).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("is hidden when money is recorded, the bill is void, it has no lease, or the user cannot correct finance", () => {
    const settlement = {
      amount: 100,
      date: "2026-09-10",
      id: "00000000-0000-4000-8000-000000000006",
      isReversed: false,
      receipt: null,
      receiptNumber: null,
      reference: null,
      reversalReason: null,
      route: "through_ips" as const,
    };
    const hidden: Array<[boolean, Partial<TenantInvoiceSummary>]> = [
      [true, { paymentStatus: "voided" }],
      [true, { paymentStatus: "paid", paidThroughIps: 1700 }],
      [true, { paymentStatus: "partly_paid", settlements: [settlement] }],
      [true, { collectedByOwner: 1700 }],
      [true, { leaseId: "" }],
      [false, {}],
    ];
    for (const [canCorrectFinance, overrides] of hidden) {
      const view = render(
        <TenantInvoiceRouteControl canCorrectFinance={canCorrectFinance} collectorLabel="IPS" invoice={invoice(overrides)} onSuccess={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: "Change who collects" })).toBeNull();
      view.unmount();
    }
  });
});
