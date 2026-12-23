// @vitest-environment jsdom

import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { OpeningBalanceAuthorityData } from "../owner-balance.types";
import {
  canonicalizeOwnerOpeningAmount,
  canonicalizeSignedOwnerOpeningAmount,
} from "../owner-balance.money";

const mocks = vi.hoisted(() => ({
  createDocument: vi.fn(),
  correction: vi.fn(),
  initial: vi.fn(),
  refresh: vi.fn(),
  review: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/documents/actions", () => ({
  createDocumentAction: mocks.createDocument,
}));
vi.mock("@/features/owner-balances/actions", () => ({
  reviewOwnerOpeningBalanceAction: mocks.review,
  submitOwnerOpeningBalanceAction: mocks.initial,
  submitOwnerOpeningBalanceCorrectionAction: mocks.correction,
}));

import { OpeningBalanceScreen } from "./opening-balance-screen";

const organizationId = "00000000-0000-4000-8000-000000000001";
const propertyId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000003";
const actorId = "00000000-0000-4000-8000-000000000004";
const otherUserId = "00000000-0000-4000-8000-000000000005";
const openingEntryId = "00000000-0000-4000-8000-000000000006";
const replacementEntryId = "00000000-0000-4000-8000-000000000007";
const rejectedRequestId = "00000000-0000-4000-8000-000000000008";
const pendingRequestId = "00000000-0000-4000-8000-000000000009";
const ownPendingRequestId = "00000000-0000-4000-8000-000000000010";
const documentId = "00000000-0000-4000-8000-000000000011";
const fingerprint = "a".repeat(64);

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  vi.stubGlobal("crypto", {
    randomUUID: vi.fn(() => "00000000-0000-4000-8000-000000000099"),
    subtle: globalThis.crypto?.subtle,
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.initial.mockResolvedValue({
    entryIds: [],
    message: "Starting balance submitted for review.",
    requestId: pendingRequestId,
    status: "success",
  });
  mocks.correction.mockResolvedValue({
    entryIds: [],
    message: "Opening-balance correction submitted for review.",
    requestId: pendingRequestId,
    status: "success",
  });
  mocks.review.mockResolvedValue({
    entryIds: [openingEntryId],
    message: "Starting balance approved.",
    requestId: pendingRequestId,
    status: "success",
  });
  mocks.createDocument.mockResolvedValue({
    contentSha256: fingerprint,
    documentId,
    fileName: "opening.pdf",
    message: "Document uploaded.",
    status: "success",
  });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("OpeningBalanceScreen", () => {
  it.each([0, 2])("hides starting balance controls from generation %s under a retained generation one layout", generation => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    render(<FinancialWriteProvider organizationId={organizationId} context={{ generation: 1, status: "open", financial_start_date: "2026-08-01", enforced: true }}>
      <OpeningBalanceScreen {...superAdminProps()} data={{ ...freshOwnerData(), financialGeneration: generation }} />
    </FinancialWriteProvider>);
    expect(screen.queryByRole("button", { name: "Start at zero" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Enter existing balances" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Owner account starting point" })).toBeTruthy();
    expect(screen.getByText(/Reload the page to verify the financial session/)).toBeTruthy();
  });
  it("removes an open starting balance dialog and cached authority when the session changes", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    const context = { generation: 1, status: "open" as const, financial_start_date: "2026-08-01", enforced: true };
    const view = (generation: number) => <FinancialWriteProvider organizationId={organizationId} context={{ ...context, generation }}>
      <OpeningBalanceScreen {...superAdminProps()} data={freshOwnerData()} />
    </FinancialWriteProvider>;
    const { rerender } = render(view(1));
    await user.click(screen.getByRole("button", { name: "Enter existing balances" }));
    expect(screen.getByRole("dialog", { name: "Enter existing balances" })).toBeTruthy();
    rerender(view(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start at zero" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Owner account starting point" })).toBeTruthy();
    expect(screen.getByText(/Reload the page to verify the financial session/)).toBeTruthy();
    expect(mocks.initial).not.toHaveBeenCalled();
  });

  it("uses contextual labels when names are missing while retaining the submitted identities", async () => {
    const user = userEvent.setup();
    const { container } = renderScreen({ ...superAdminProps(), data: freshOwnerData(), ownerOptions: [], propertyOptions: [] });
    expect(screen.getAllByText("Property unavailable").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Owner unavailable").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain(propertyId);
    expect(container.textContent).not.toContain(ownerId);
    await user.click(screen.getByRole("button", { name: "Start at zero" }));
    const dialog = screen.getByRole("dialog", { name: "Start owner account at zero" });
    expect(dialog.textContent).not.toContain(propertyId);
    expect(dialog.textContent).not.toContain(ownerId);
    await user.click(within(dialog).getByRole("button", { name: "Confirm zero starting balances" }));
    await waitFor(() => expect(mocks.initial).toHaveBeenCalledTimes(4));
    for (const call of mocks.initial.mock.calls) {
      const submitted = call[1] as FormData;
      expect(submitted.get("propertyId")).toBe(propertyId);
      expect(submitted.get("ownerPersonId")).toBe(ownerId);
    }
  });
  it("starts a new owner account at zero with one confirmation", async () => {
    const user = userEvent.setup();
    renderScreen({
      ...superAdminProps(),
      data: freshOwnerData(),
    });

    expect(
      screen.getByRole("heading", { name: "Owner account starting point" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Start at zero" }));

    const dialog = screen.getByRole("dialog", {
      name: "Start owner account at zero",
    });
    expect(
      within(dialog).getByText(
        /security deposits held[.] All four starting balances will be set to USD 0[.]00/i,
      ),
    ).toBeTruthy();
    await user.click(
      within(dialog).getByRole("button", {
        name: "Confirm zero starting balances",
      }),
    );

    await waitFor(() => expect(mocks.initial).toHaveBeenCalledTimes(4));
    expect(
      mocks.initial.mock.calls.map((call) => {
        const submitted = call[1] as FormData;
        return [submitted.get("component"), submitted.get("amount")];
      }),
    ).toEqual([
      ["ips_held_owner_cash", "0.00"],
      ["owner_due_to_ips", "0.00"],
      ["ips_due_to_owner", "0.00"],
      ["security_deposit_custody", "0.00"],
    ]);
  });

  it("approves a zero start at once when no second person is needed", async () => {
    const user = userEvent.setup();
    renderScreen({ ...superAdminProps(), canApproveOwnZero: true, data: freshOwnerData() });
    await user.click(screen.getByRole("button", { name: "Start at zero" }));
    await user.click(screen.getByRole("button", { name: "Confirm zero starting balances" }));

    await waitFor(() => expect(mocks.review).toHaveBeenCalledTimes(4));
    expect((mocks.review.mock.calls[0]![1] as FormData).get("decision")).toBe("approve");
    expect(await screen.findByText("Owner account started at zero.")).toBeTruthy();
  });

  it("lets the submitter approve, but not reject, their own first zero balance", async () => {
    const user = userEvent.setup();
    const data = authorityData();
    const component = data.groups[0]!.components.find((row) =>
      row.requests.some((request) => request.status === "submitted"))!;
    component.requests[0] = {
      ...component.requests[0]!,
      proposedAmount: "0.00" as typeof component.requests[0]["proposedAmount"],
      requestKind: "initial",
    };
    renderScreen({ ...superAdminProps(), canApproveOwnZero: true, data });
    const dialog = await openOpeningDetails(user, "Owner funds held by IPS");
    expect(within(dialog).getByRole("button", { name: "Approve starting balance" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Reject starting balance" })).toBeNull();
  });

  it("collects existing owner balances in one form", async () => {
    const user = userEvent.setup();
    renderScreen({
      ...superAdminProps(),
      organizationName: "Riverside Management",
      data: freshOwnerData(),
    });

    await user.click(
      screen.getByRole("button", { name: "Enter existing balances" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Enter existing balances",
    });
    expect(within(dialog).getByLabelText("Riverside Management owes owner")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Owner funds held by Riverside Management"), {
      target: { value: "120.00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Owner owes Riverside Management"), {
      target: { value: "15.00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Evidence reference"), {
      target: { value: "Migration workbook row 12" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit starting balances" }),
    );

    await waitFor(() => expect(mocks.initial).toHaveBeenCalledTimes(4));
    expect(
      mocks.initial.mock.calls.map((call) => {
        const submitted = call[1] as FormData;
        return [submitted.get("component"), submitted.get("amount")];
      }),
    ).toEqual([
      ["ips_held_owner_cash", "120.00"],
      ["owner_due_to_ips", "15.00"],
      ["ips_due_to_owner", "0.00"],
      ["security_deposit_custody", "0.00"],
    ]);
  });

  it("keeps request history and evidence behind one details action per component", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(["Property / owner", "Component", "Balance", "Action"]);
    expect(screen.queryByText("opening.pdf")).toBeNull();
    expect(screen.queryByText("Resubmission of rejected request")).toBeNull();

    await user.click(
      screen.getByRole("button", {
        name: "View starting balance details for IPS owes owner",
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Starting balance details",
    });
    expect(within(dialog).getByText("opening.pdf")).toBeTruthy();
    expect(within(dialog).getByText("100.000%")).toBeTruthy();
    expect(
      within(dialog).getByText("Resubmission of rejected request"),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Correct starting balance" }),
    ).toBeTruthy();
  });

  it("renders the four fixed components and distinguishes Unknown from Known zero", () => {
    renderScreen(superAdminProps());

    expect(
      screen.getByRole("heading", { name: "Owner account starting point" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
    expect(screen.getByText("Approved zero")).toBeTruthy();
    expect(screen.getByText("$0.00")).toBeTruthy();
    for (const label of [
      "Owner funds held by IPS",
      "Owner owes IPS",
      "IPS owes owner",
      "Security deposits held",
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it("shows exact ownership, evidence, review, and append-only correction lineage", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    let dialog = await openOpeningDetails(user, "IPS owes owner");
    expect(within(dialog).getByText("100.000%")).toBeTruthy();
    expect(within(dialog).getByText("opening.pdf")).toBeTruthy();
    expect(within(dialog).getAllByText(fingerprint).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText("Audit details").length).toBeGreaterThan(
      0,
    );
    expect(within(dialog).getByText("Reversal of starting balance")).toBeTruthy();
    expect(within(dialog).getByText("Current replacement")).toBeTruthy();
    expect(
      within(dialog).getByText("Resubmission of rejected request"),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));

    dialog = await openOpeningDetails(user, "Security deposits held");
    expect(within(dialog).getByText("Evidence did not reconcile")).toBeTruthy();
  });

  it("applies capability controls and never offers self-review", async () => {
    const user = userEvent.setup();
    const admin = renderScreen(superAdminProps());
    let dialog = await openOpeningDetails(user, "Owner owes IPS");
    expect(
      within(dialog).getByRole("button", { name: "Submit starting balance" }),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    dialog = await openOpeningDetails(user, "IPS owes owner");
    expect(
      within(dialog).getByRole("button", { name: "Correct starting balance" }),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    dialog = await openOpeningDetails(user, "Owner funds held by IPS");
    expect(
      within(dialog).getByText("Independent review required"),
    ).toBeTruthy();
    admin.unmount();

    const reviewable = authorityData();
    const reviewableRequest = reviewable.groups[0]!.components[2]!.requests[0]!;
    reviewable.groups[0]!.components[2]!.requests[0] = {
      ...reviewableRequest,
      reviewedAt: null,
      reviewedBy: null,
      status: "submitted",
    };
    const review = renderScreen({ ...superAdminProps(), data: reviewable });
    dialog = await openOpeningDetails(user, "IPS owes owner");
    expect(
      within(dialog).getByRole("button", { name: "Approve starting balance" }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Reject starting balance" }),
    ).toBeTruthy();
    review.unmount();

    const financeManager = renderScreen({
      ...baseProps(),
      canSubmitCorrection: true,
    });
    dialog = await openOpeningDetails(user, "IPS owes owner");
    expect(
      within(dialog).queryByRole("button", { name: "Submit starting balance" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Correct starting balance" }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /Approve starting balance/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Resolve ownership" }),
    ).toBeNull();
    expect(
      screen.getByText("Ask a Super Admin to correct the ownership facts."),
    ).toBeTruthy();
    financeManager.unmount();

    renderScreen({
      ...baseProps(),
      canSubmitCorrection: true,
      canSubmitInitial: true,
    });
    dialog = await openOpeningDetails(user, "Owner owes IPS");
    expect(
      within(dialog).getByRole("button", { name: "Submit starting balance" }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /Approve starting balance/ }),
    ).toBeNull();
  });

  it("links rejected resubmission to its predecessor and withholds stale correction", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    const details = await openOpeningDetails(user, "Security deposits held");
    expect(
      within(details).getByRole("button", {
        name: "Resubmit rejected opening",
      }),
    ).toBeTruthy();
    expect(
      within(details).queryByRole("button", { name: "Correct starting balance" }),
    ).toBeNull();

    await user.click(
      within(details).getByRole("button", {
        name: "Resubmit rejected opening",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByDisplayValue(rejectedRequestId).getAttribute("name"),
    ).toBe("resubmissionOfRequestId");
  });

  it("offers only Resubmit for an unresolved rejected leaf", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    const dialog = await openOpeningDetails(user, "Security deposits held");
    expect(
      within(dialog).getByRole("button", { name: "Resubmit rejected opening" }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Submit starting balance" }),
    ).toBeNull();
  });

  it("uses only the newest request as current workflow, evidence, ownership, and action", async () => {
    const user = userEvent.setup();
    const data = authorityData();
    const component = data.groups[0]!.components[3]!;
    const rejected = component.requests[0]!;
    component.requests = [
      {
        ...rejected,
        id: pendingRequestId,
        ownershipPercentSnapshot: "88.000",
        ownershipRosterHash: "e".repeat(64),
        resubmissionOfRequestId: rejected.id,
        sourceReference: "Current successor evidence",
        status: "submitted",
        submittedAt: "2026-08-04T00:00:00Z",
      },
      {
        ...rejected,
        ownershipPercentSnapshot: "50.000",
        sourceReference: "Older rejected evidence",
        submittedAt: "2026-08-02T00:00:00Z",
      },
    ];

    renderScreen({ ...superAdminProps(), data });

    const dialog = await openOpeningDetails(user, "Security deposits held");
    expect(within(dialog).getByText("88.000%")).toBeTruthy();
    expect(within(dialog).getByText("Current successor evidence")).toBeTruthy();
    expect(within(dialog).queryByText("Older rejected evidence")).toBeNull();
    expect(
      within(dialog).queryByRole("button", {
        name: "Resubmit rejected opening",
      }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Approve starting balance" }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Reject starting balance" }),
    ).toBeTruthy();
  });

  it("does not fabricate a selected property-owner pair when the roster is invalid", () => {
    const data = authorityData();
    data.groups = [];

    renderScreen({ ...superAdminProps(), data });

    expect(screen.getByText("Ownership setup required")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Submit starting balance" }),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Resolve ownership" }),
    ).toBeTruthy();
  });

  it("uses exact text amounts, stable intent IDs, and real-byte evidence controls", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    const amount = within(dialog).getByLabelText("Starting balance");
    expect(amount.getAttribute("type")).toBe("text");
    expect(amount.getAttribute("inputmode")).toBe("decimal");
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')
        ?.value,
    ).toBe("owner-opening-initial-00000000-0000-4000-8000-000000000099");
    expect(
      within(dialog).getByLabelText("Evidence file").getAttribute("type"),
    ).toBe("file");
    expect(within(dialog).getByText("Existing eligible evidence")).toBeTruthy();
  });

  it("submits exact opening FormData and exposes action errors through a live region", async () => {
    mocks.initial.mockResolvedValueOnce({
      errorCode: "ownership_roster",
      message: "Resolve the ownership roster before continuing.",
      status: "error",
    });
    const user = userEvent.setup();
    renderScreen(superAdminProps());
    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Starting balance"), {
      target: { value: "999999999999.99" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Reconciled opening evidence" },
    });
    fireEvent.change(within(dialog).getByLabelText("Source reference"), {
      target: { value: "IPS workbook row 8" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit for review" }),
    );

    expect(mocks.initial).toHaveBeenCalledOnce();
    const submitted = mocks.initial.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(submitted)).toMatchObject({
      amount: "999999999999.99",
      component: "owner_due_to_ips",
      effectiveDate: "2026-08-01",
      ownerPersonId: ownerId,
      propertyId,
      resubmissionOfRequestId: "",
    });
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Resolve the ownership roster",
      );
    });
    expect(
      screen
        .getByRole("dialog")
        .querySelector<HTMLInputElement>('input[name="idempotencyKey"]')?.value,
    ).toBe("owner-opening-initial-00000000-0000-4000-8000-000000000099");
    expect(
      within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(
        "Starting balance",
      ).value,
    ).toBe("999999999999.99");
    expect(
      within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(
        "Reason",
      ).value,
    ).toBe("Reconciled opening evidence");
    expect(
      within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(
        "Source reference",
      ).value,
    ).toBe("IPS workbook row 8");
  });

  it("keeps a new evidence file local until final submission", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());
    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );

    const dialog = screen.getByRole("dialog");
    const file = new File([new Uint8Array([1, 2, 3])], "opening.pdf", {
      type: "application/pdf",
    });
    await user.upload(within(dialog).getByLabelText("Evidence file"), file);

    expect(
      within(dialog).queryByRole("button", { name: "Register file" }),
    ).toBeNull();
    expect(
      within(dialog).getByText("opening.pdf ready for final submission"),
    ).toBeTruthy();
    expect(mocks.createDocument).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });

  it("submits the current entry for correction without numeric coercion", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());

    const details = await openOpeningDetails(user, "IPS owes owner");
    await user.click(
      within(details).getByRole("button", { name: "Correct starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Replacement amount"), {
      target: { value: "999999999999.99" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Corrected from reconciled evidence" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit for review" }),
    );

    const submitted = mocks.correction.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(submitted)).toMatchObject({
      entryId: replacementEntryId,
      replacementAmount: "999999999999.99",
      resubmissionOfRequestId: "",
      supportingDocumentId: documentId,
    });
  });

  it("uses the selected contribution and its evidence in a single correction", async () => {
    const user = userEvent.setup();
    const data = authorityData();
    const cash = data.groups[0]!.components[0]!;
    data.readiness = [];
    cash.requests[0] = { ...cash.requests[0]!, status: "approved", reviewedBy: otherUserId };
    renderScreen({ ...superAdminProps(), data, carryovers: [{ id: documentId, label: "Unit E1", amount: "615.38", fingerprint }] });
    await user.click(screen.getByRole("button", { name: "Move a contribution to the starting balance" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.selectOptions(dialog.getByLabelText("Move a contribution to the starting balance"), documentId);
    const amount = dialog.getByLabelText("Replacement amount") as HTMLInputElement;
    expect(amount.readOnly).toBe(true);
    expect(amount.value).toBe("615.38");
    expect(dialog.queryByLabelText("Evidence file")).toBeNull();
    await user.type(dialog.getByLabelText("Reason"), "Prior month balance per owner worksheet");
    await user.click(dialog.getByRole("button", { name: "Submit for review" }));
    await waitFor(() => expect(mocks.correction).toHaveBeenCalledOnce());
    expect(Object.fromEntries(mocks.correction.mock.calls[0][1])).toMatchObject({
      entryId: openingEntryId, replacementAmount: "615.38", evidenceSha256: fingerprint,
      sourceReference: `urn:nestory:owner-contribution:${documentId}`, supportingDocumentId: "",
    });
  });

  it("puts the pending replacement amount ahead of approved history", async () => {
    const user = userEvent.setup();
    const data = authorityData();
    const component = data.groups[0]!.components[2]!;
    component.requests[0] = { ...component.requests[0]!, status: "submitted", proposedAmount: canonicalizeOwnerOpeningAmount("42.50"), reviewedAt: null, reviewedBy: null };
    renderScreen({ ...superAdminProps(), organizationName: "Riverside Management", data });
    expect(screen.getByRole("button", { name: "View starting balance details for Riverside Management owes owner" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Review Riverside Management owes owner" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Proposed replacement balance")).toBeTruthy();
    expect(within(dialog).getByText("$42.50")).toBeTruthy();
    expect(within(dialog).getByText("Awaiting review")).toBeTruthy();
    expect(within(dialog).queryByText("Approved", { exact: true })).toBeNull();
    expect(within(dialog).getByText("Request history").closest("details")?.open).toBe(false);
  });

  it("sends an independent review decision with its stable intent key", async () => {
    const user = userEvent.setup();
    const data = authorityData();
    const reviewableRequest = data.groups[0]!.components[2]!.requests[0]!;
    data.groups[0]!.components[2]!.requests[0] = {
      ...reviewableRequest,
      reviewedAt: null,
      reviewedBy: null,
      status: "submitted",
    };
    renderScreen({ ...superAdminProps(), data });

    const details = await openOpeningDetails(user, "IPS owes owner");
    await user.click(
      within(details).getByRole("button", { name: "Approve starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    const key = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    )?.value;
    expect(key).toBe(
      "owner-opening-review-00000000-0000-4000-8000-000000000099",
    );
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    const submitted = mocks.review.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(submitted)).toMatchObject({
      decision: "approve",
      idempotencyKey: key,
      requestId: pendingRequestId,
    });
  });

  it("submits the selected file through the final opening command", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());
    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    const file = new File([new Uint8Array([1, 2, 3])], "opening.pdf", {
      type: "application/pdf",
    });
    const input =
      within(dialog).getByLabelText<HTMLInputElement>("Evidence file");
    await user.upload(input, file);
    expect(input.files?.[0]).toBe(file);
    fireEvent.change(within(dialog).getByLabelText("Starting balance"), {
      target: { value: "10.00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Reconciled uploaded evidence" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit for review" }),
    );

    await waitFor(() => expect(mocks.initial).toHaveBeenCalledOnce());
    const submitted = mocks.initial.mock.calls[0]?.[1] as FormData;
    expect(submitted.get("evidenceFile")).toBe(file);
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });

  it("retains a selected file, its fingerprint, source, amount, reason, and key after a network error", async () => {
    mocks.initial.mockResolvedValueOnce({
      errorCode: "database",
      message:
        "We could not save the starting balance. Review it and try again.",
      status: "error",
    });
    const user = userEvent.setup();
    renderScreen(superAdminProps());
    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    const key = dialog.querySelector<HTMLInputElement>(
      'input[name="idempotencyKey"]',
    )!.value;
    const file = new File([new Uint8Array([1, 2, 3])], "recoverable.pdf", {
      type: "application/pdf",
    });
    await user.upload(within(dialog).getByLabelText("Evidence file"), file);
    fireEvent.change(within(dialog).getByLabelText("Starting balance"), {
      target: { value: "19.50" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Recover after network failure" },
    });
    fireEvent.change(within(dialog).getByLabelText("Source reference"), {
      target: { value: "IPS workbook row 19" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit for review" }),
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    const recovered = screen.getByRole("dialog");
    expect(
      within(recovered).getByText("recoverable.pdf ready for final submission"),
    ).toBeTruthy();
    expect(within(recovered).getByText(/039058c6f2c0/)).toBeTruthy();
    expect(
      within(recovered).getByLabelText<HTMLInputElement>("Starting balance")
        .value,
    ).toBe("19.50");
    expect(
      within(recovered).getByLabelText<HTMLInputElement>("Reason").value,
    ).toBe("Recover after network failure");
    expect(
      within(recovered).getByLabelText<HTMLInputElement>("Source reference")
        .value,
    ).toBe("IPS workbook row 19");
    expect(
      recovered.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')!
        .value,
    ).toBe(key);
  });

  it("announces success persistently and moves focus away from the removed dialog", async () => {
    const user = userEvent.setup();
    renderScreen(superAdminProps());
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    const details = await openOpeningDetails(user, "Owner owes IPS");
    await user.click(
      within(details).getByRole("button", { name: "Submit starting balance" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Starting balance"), {
      target: { value: "10.00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Reconciled opening evidence" },
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Submit for review" }),
    );

    await waitFor(() => {
      expect(status.textContent).toContain(
        "Starting balance submitted for review.",
      );
      expect(document.activeElement).toBe(status);
    });
    expect(document.activeElement).not.toBe(document.body);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("keeps its table usable as a labelled keyboard-scroll region at narrow widths", () => {
    renderScreen(superAdminProps());

    const region = screen.getByRole("region", {
      name: "Starting balance components",
    });
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.className).toContain("overflow-x-auto");
    expect(within(region).getByRole("table")).toBeTruthy();
  });
});

function renderScreen(
  overrides: Partial<React.ComponentProps<typeof OpeningBalanceScreen>>,
) {
  return render(<OpeningBalanceScreen {...baseProps()} {...overrides} />);
}

async function openOpeningDetails(
  user: ReturnType<typeof userEvent.setup>,
  componentLabel: string,
) {
  await user.click(
    screen.getByRole("button", {
      name: `View starting balance details for ${componentLabel}`,
    }),
  );
  return screen.getByRole("dialog", { name: "Starting balance details" });
}

function baseProps(): React.ComponentProps<typeof OpeningBalanceScreen> {
  return {
    actorUserId: actorId,
    organizationName: "IPS",
    canReview: false,
    canSubmitCorrection: false,
    canSubmitInitial: false,
    data: authorityData(),
    isSuperAdmin: false,
    ownerOptions: [{ id: ownerId, label: "Nora Owner" }],
    propertyOptions: [{ id: propertyId, label: "Riverside / RS-01" }],
    selectedMonth: "2026-08",
    selectedOwnerPersonId: ownerId,
    selectedPropertyId: propertyId,
  };
}

function superAdminProps(): React.ComponentProps<typeof OpeningBalanceScreen> {
  return {
    ...baseProps(),
    canReview: true,
    canSubmitCorrection: true,
    canSubmitInitial: true,
    isSuperAdmin: true,
  };
}

function authorityData(): OpeningBalanceAuthorityData {
  const requestBase = {
    createdAt: "2026-08-02T00:00:00Z",
    evidence: null,
    evidenceSha256: fingerprint,
    ownershipPercentSnapshot: "100.000",
    ownershipRosterHash: "c".repeat(64),
    payloadHash: "d".repeat(64),
    propertyOwnerId: "00000000-0000-4000-8000-000000000012",
    reason: "Reconciled opening evidence",
    resubmissionOfRequestId: null,
    reviewReason: null,
    reviewedAt: null,
    reviewedBy: null,
    sourceReference: "IPS workbook row 8",
    submittedAt: "2026-08-02T00:00:00Z",
    submittedBy: otherUserId,
  } as const;
  const entryBase = {
    createdAt: "2026-08-03T00:00:00Z",
    createdBy: otherUserId,
    ownershipPercentSnapshot: "100.000",
    ownershipRosterHash: "c".repeat(64),
    propertyOwnerId: requestBase.propertyOwnerId,
  } as const;
  return {
    effectiveDate: "2026-08-01",
    readiness: [
      {
        activeOwnerCount: 1,
        boundaryDate: "2026-08-01",
        canonicalRoster: null,
        issueCode: "owner_share_total_not_100",
        nextBoundaryDate: null,
        organizationId,
        ownershipPercentTotal: "99.999",
        ownershipRosterHash: null,
        propertyId,
        propertyOwnerIds: [requestBase.propertyOwnerId],
        setupPath: `/properties/${propertyId}`,
      },
    ],
    groups: [
      {
        components: [
          {
            authority: {
              amount: canonicalizeOwnerOpeningAmount("0.00"),
              entryCount: 1,
              knownZero: true,
              latestEntryAt: "2026-08-03T00:00:00Z",
              state: "known",
            },
            component: "ips_held_owner_cash",
            currentAuthorityEntryId: openingEntryId,
            entries: [
              {
                ...entryBase,
                entryKind: "opening",
                id: openingEntryId,
                requestId: ownPendingRequestId,
                reversalOfEntryId: null,
                signedAmount: canonicalizeOwnerOpeningAmount("0.00"),
              },
            ],
            requests: [
              {
                ...requestBase,
                correctionOfEntryId: null,
                id: ownPendingRequestId,
                proposedAmount: canonicalizeOwnerOpeningAmount("0.00"),
                requestKind: "initial",
                status: "submitted",
                submittedBy: actorId,
              },
            ],
          },
          {
            authority: { state: "unknown" },
            component: "owner_due_to_ips",
            currentAuthorityEntryId: null,
            entries: [],
            requests: [],
          },
          {
            authority: {
              amount: canonicalizeOwnerOpeningAmount("12.34"),
              entryCount: 3,
              knownZero: false,
              latestEntryAt: "2026-08-05T00:00:00Z",
              state: "known",
            },
            component: "ips_due_to_owner",
            currentAuthorityEntryId: replacementEntryId,
            entries: [
              {
                ...entryBase,
                entryKind: "opening",
                id: "00000000-0000-4000-8000-000000000013",
                requestId: pendingRequestId,
                reversalOfEntryId: null,
                signedAmount: canonicalizeOwnerOpeningAmount("10.00"),
              },
              {
                ...entryBase,
                entryKind: "correction_reversal",
                id: "00000000-0000-4000-8000-000000000014",
                requestId: pendingRequestId,
                reversalOfEntryId: "00000000-0000-4000-8000-000000000013",
                signedAmount: canonicalizeSignedOwnerOpeningAmount("-10.00"),
              },
              {
                ...entryBase,
                entryKind: "correction_replacement",
                id: replacementEntryId,
                requestId: pendingRequestId,
                reversalOfEntryId: null,
                signedAmount: canonicalizeOwnerOpeningAmount("12.34"),
              },
            ],
            requests: [
              {
                ...requestBase,
                correctionOfEntryId: openingEntryId,
                evidence: {
                  archivedAt: null,
                  category: "owner_opening_balance_evidence",
                  contentSha256: fingerprint,
                  fileName: "opening.pdf",
                  hashMatchesRequest: true,
                  id: documentId,
                  storagePath: `${organizationId}/${propertyId}/opening.pdf`,
                },
                id: pendingRequestId,
                proposedAmount: canonicalizeOwnerOpeningAmount("12.34"),
                requestKind: "correction",
                resubmissionOfRequestId: rejectedRequestId,
                reviewedAt: "2026-08-03T00:00:00Z",
                reviewedBy: actorId,
                status: "approved",
              },
            ],
          },
          {
            authority: { state: "unknown" },
            component: "security_deposit_custody",
            currentAuthorityEntryId: null,
            entries: [],
            requests: [
              {
                ...requestBase,
                correctionOfEntryId: null,
                id: rejectedRequestId,
                proposedAmount: canonicalizeOwnerOpeningAmount("5.00"),
                requestKind: "initial",
                reviewReason: "Evidence did not reconcile",
                reviewedAt: "2026-08-03T00:00:00Z",
                reviewedBy: actorId,
                status: "rejected",
              },
            ],
          },
        ],
        currency: "USD",
        effectiveDate: "2026-08-01",
        organizationId,
        ownerPersonId: ownerId,
        propertyId,
        rosterState: "ready",
      },
    ],
  };
}

function freshOwnerData(): OpeningBalanceAuthorityData {
  const data = authorityData();
  data.readiness = [];
  data.groups[0]!.components = data.groups[0]!.components.map((component) => ({
    ...component,
    authority: { state: "unknown" },
    currentAuthorityEntryId: null,
    entries: [],
    requests: [],
  }));
  return data;
}
