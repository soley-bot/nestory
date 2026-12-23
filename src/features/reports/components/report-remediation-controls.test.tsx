/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
const telemetry = vi.hoisted(() => ({ failure: vi.fn(), blocked: vi.fn(), prepare: vi.fn() }));
vi.mock("@/lib/observability/blocked-attempt-client", async original => ({
  ...await original<typeof import("@/lib/observability/blocked-attempt-client")>(),
  reportActionFailure: telemetry.failure, reportBlockedAttempt: telemetry.blocked,
}));
vi.mock("@/features/reports/remediation-actions", () => ({ prepareReportDraftAction: telemetry.prepare }));
import { PrepareStatementDraft } from "@/features/owner-close/components/prepare-statement-draft";
const { refresh, lock } = vi.hoisted(() => ({ refresh: vi.fn(), lock: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/features/ledger/actions", () => ({ setLedgerPeriodLockAction: lock }));
import { LockReportMonth, ReportActionForm, ReportRemediation } from "./report-remediation-controls";
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("report remediation", () => {
  it("retains the same retry key across refresh but gives changed input a new command", async () => {
    const action = vi.fn().mockRejectedValue(new Error("unknown outcome"));
    const content = (key: string) => <ReportActionForm action={action}><input type="hidden" name="idempotencyKey" value={key} /><input aria-label="Reason" name="reason" defaultValue="first" /><button>Save</button></ReportActionForm>;
    const { rerender } = render(content("server-key-one"));
    const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    submit(); await screen.findByRole("alert");
    const firstKey = action.mock.calls[0][0].get("idempotencyKey");
    rerender(content("server-key-after-refresh"));
    submit(); await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    expect(action.mock.calls[1][0].get("idempotencyKey")).toBe(firstKey);
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "different" } });
    submit(); await waitFor(() => expect(action).toHaveBeenCalledTimes(3));
    await screen.findByRole("alert");
    expect(action.mock.calls[2][0].get("idempotencyKey")).not.toBe(firstKey);
  });

  it("requires an explicit new correction after success and uses a fresh key for it", async () => {
    const action = vi.fn().mockResolvedValue({ status: "success" });
    render(<ReportActionForm action={action} newCommandLabel="Record another correction"><input name="idempotencyKey" type="hidden" value="initial-key" /><input name="amount" defaultValue="25" /><button>Save</button></ReportActionForm>);
    const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    submit(); await screen.findByText(/Saved/);
    submit(); expect(action).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Record another correction" }));
    submit(); await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action.mock.calls[1][0].get("idempotencyKey")).not.toBe(action.mock.calls[0][0].get("idempotencyKey"));
  });

  it("preserves a cancelled draft and submits only the selected company month with an explicit reason", async () => {
    lock.mockResolvedValue({ status: "success" });
    const user = userEvent.setup();
    render(<LockReportMonth month="2026-08" />);
    await user.click(screen.getByRole("button", { name: "Lock financial month" }));
    expect(screen.getByText(/entire company/)).toBeTruthy();
    await user.type(screen.getByLabelText("Lock reason"), "August review complete");
    await user.click(screen.getByRole("button", { name: "Back to report" }));
    expect(lock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Lock financial month" }));
    expect((screen.getByLabelText("Lock reason") as HTMLInputElement).value).toBe("August review complete");
    await user.click(screen.getByRole("button", { name: "Lock 2026-08" }));
    await waitFor(() => expect(lock).toHaveBeenCalledOnce());
    expect(Object.fromEntries(lock.mock.calls[0][1])).toEqual({ periodStart: "2026-08", lockState: "locked", reason: "August review complete" });
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps validation errors and field values without claiming success", async () => {
    const action = vi.fn().mockResolvedValue({ status: "error", fieldErrors: { reason: ["Enter a reason."] } });
    render(<ReportActionForm action={action}><input aria-label="Reason" name="reason" defaultValue="draft" /><button>Save</button></ReportActionForm>);
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    await screen.findByText("Enter a reason.");
    expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe("draft");
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("prevents duplicate pending commands and handles an unconfirmed result honestly", async () => {
    let reject!: (reason: Error) => void;
    const action = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    render(<ReportRemediation label="Resolve"><ReportActionForm action={action}><input name="reason" defaultValue="keep" /><button>Save</button></ReportActionForm></ReportRemediation>);
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    const form = screen.getByRole("button", { name: "Save" }).closest("form")!;
    fireEvent.submit(form); fireEvent.submit(form);
    expect(action).toHaveBeenCalledOnce();
    expect(screen.getByText("Saving…")).toBeTruthy();
    reject(new Error("internal database detail"));
    await screen.findByText(/update could not be confirmed/);
    expect(screen.queryByText("internal database detail")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
});


describe("owner draft attempt diagnostics", () => {
  const scope = { propertyId: "private-property", ownerPersonId: "private-owner", monthStart: "2026-10-01" };
  const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Prepare draft" }).closest("form")!);
  it("reports terminal errors only after an attempt", async () => {
    telemetry.prepare.mockResolvedValue({ status: "error", message: "Month is closed" });
    render(<PrepareStatementDraft {...scope} />);
    expect(telemetry.failure).not.toHaveBeenCalled();
    submit();
    await screen.findByRole("alert");
    expect(telemetry.failure).toHaveBeenCalledExactlyOnceWith("owner_statement", "Month is closed");
  });
  it("does not report the normal handoff to deduction review", async () => {
    const review = vi.fn();
    telemetry.prepare.mockResolvedValue({ status: "error", nextStep: "reviewDeductions" });
    render(<PrepareStatementDraft {...scope} onReviewDeductions={review} />);
    submit();
    await waitFor(() => expect(review).toHaveBeenCalledOnce());
    expect(telemetry.failure).not.toHaveBeenCalled();
    expect(telemetry.blocked).not.toHaveBeenCalled();
  });
  it("reports unconfirmed saves without the thrown detail", async () => {
    telemetry.prepare.mockRejectedValue(new Error("private server information"));
    render(<PrepareStatementDraft {...scope} />);
    submit();
    await screen.findByRole("alert");
    expect(telemetry.blocked).toHaveBeenCalledExactlyOnceWith({ operation: "owner_statement", stage: "save", reason: "save_unconfirmed" });
  });
});
