// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({ apply: vi.fn(), refresh: vi.fn(), applied: vi.fn(), generation: "7" }));
vi.mock("../move-out-correction-actions", () => ({ correctPreopeningMoveOut: mocks.apply }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/finance/financial-write-provider", () => ({ useFinancialFormData: () => () => { const data = new FormData(); data.set("__financialGeneration", mocks.generation); return data; } }));
import { MoveOutCorrectionControl } from "./move-out-correction-control";
const flagId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { vi.clearAllMocks(); mocks.generation = "7"; });
afterEach(cleanup);
async function open() {
  const user = userEvent.setup(); render(<MoveOutCorrectionControl flagId={flagId} expectedDate="2026-10-04" unitLabel="Unit 12" onApplied={mocks.applied} />);
  await user.click(screen.getByRole("button", { name: "Correct move-out" }));
  const dialog = within(screen.getByRole("dialog")); return { user, dialog };
}
async function fill(dialog: ReturnType<typeof within>, user: ReturnType<typeof userEvent.setup>) {
  fireEvent.change(dialog.getByLabelText("Correct move-out date"), { target: { value: "2026-09-18" } });
  await user.type(dialog.getByLabelText("Reason for correction"), "Confirmed by operations");
  await user.click(dialog.getByRole("checkbox"));
}
describe("move-out correction control", () => {
  it("shows the existing unit and date, requires confirmation, and cancels without writing", async () => {
    const { user, dialog } = await open(); expect(dialog.getByText("Unit 12")).toBeTruthy();
    expect((dialog.getByRole("button", { name: "Save correction" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(dialog.getByRole("button", { name: "Cancel" })); expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("captures generation on opening and submits once on double click", async () => {
    let resolve!: (result: unknown) => void; mocks.apply.mockImplementation(() => new Promise(r => { resolve = r; }));
    const { user, dialog } = await open(); mocks.generation = "8"; await fill(dialog, user);
    await user.dblClick(dialog.getByRole("button", { name: "Save correction" }));
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    expect(mocks.apply.mock.calls[0][0]).toEqual({ flagId, expectedDate: "2026-10-04", newDate: "2026-09-18", reason: "Confirmed by operations" });
    expect((mocks.apply.mock.calls[0][1] as FormData).get("__financialGeneration")).toBe("7");
    resolve({ status: "success", message: "Corrected" }); await screen.findByRole("button", { name: "Move-out corrected" });
    expect(mocks.refresh).toHaveBeenCalledTimes(1); expect(mocks.applied).toHaveBeenCalledWith("Corrected");
  });
  it("keeps failure visible and clears confirmation when a date changes", async () => {
    mocks.apply.mockResolvedValue({ status: "error", message: "The lease changed" });
    const { user, dialog } = await open(); await fill(dialog, user); await user.click(dialog.getByRole("button", { name: "Save correction" }));
    expect((await dialog.findByRole("alert")).textContent).toBe("The lease changed"); expect(mocks.refresh).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Correct move-out date"), { target: { value: "2026-09-17" } });
    expect((dialog.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });
});
