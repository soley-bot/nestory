// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(), apply: vi.fn(), refresh: vi.fn(), onApplied: vi.fn(),
  generation: "7",
}));
vi.mock("@/features/finance-operations/retained-deposit-actions", () => ({
  previewRetainedDepositCredit: mocks.preview,
  applyRetainedDepositCredit: mocks.apply,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/finance/financial-write-provider", () => ({
  useFinancialFormData: () => () => {
    const data = new FormData();
    data.set("__financialGeneration", mocks.generation);
    return data;
  },
}));

import { RetainedDepositControl } from "./retained-deposit-control";

const flagId = "11111111-1111-4111-8111-111111111111";
const preview = {
  owner_name: "Ms. Owner", owner_person_id: "22222222-2222-4222-8222-222222222222",
  unit_label: "Xavier E1", amount: 615.38, event_date: "2026-10-15",
  currency: "USD", fingerprint: "verified-fingerprint",
};
function renderControl(expectedAmount: number | null = 615.38) {
  return render(<RetainedDepositControl flagId={flagId} expectedAmount={expectedAmount} onApplied={mocks.onApplied} />);
}
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Apply to owner statement" }));
  return screen.findByRole("dialog", { name: "Does the owner get this full amount?" });
}

beforeEach(() => {
  mocks.preview.mockReset(); mocks.apply.mockReset(); mocks.refresh.mockReset(); mocks.onApplied.mockReset();
  mocks.generation = "7";
  mocks.preview.mockResolvedValue({ status: "success", preview });
});
afterEach(cleanup);

describe("retained deposit control", () => {
  it("requires a checked split and posts only its nested fingerprint", async () => {
    const split = { ...preview, amount: 1000, rent_split: {
      fingerprint: "f".repeat(64), rental_month: "2026-10-01",
      key_income: 100, management_fee: 100, owner_net: 1000,
    } };
    mocks.preview.mockResolvedValue({ status: "success", preview: split });
    mocks.apply.mockResolvedValue({ status: "success", message: "Applied" });
    const user = userEvent.setup(); renderControl(1000);
    await user.click(screen.getByRole("button", { name: "Apply to owner statement" }));
    const dialog = await screen.findByRole("dialog", { name: "Apply deposit to rent and fee?" });
    expect(within(dialog).getByText("Existing deposit for rent")).toBeTruthy();
    expect(within(dialog).getByText("IPS management fee")).toBeTruthy();
    const button = within(dialog).getByRole("button", { name: "Apply rent and fee" });
    expect(button.hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox"));
    expect(button.hasAttribute("disabled")).toBe(false);
    await user.click(button);
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    expect(mocks.apply.mock.calls[0][1]).toBe(split.rent_split.fingerprint);
    expect(mocks.apply.mock.calls[0][2].get("__financialGeneration")).toBe("7");
    expect(mocks.onApplied).toHaveBeenCalledExactlyOnceWith("Rent and fee applied. Check the owner statement draft.");
  });

  it("opens the exact confirmation and cancels without posting", async () => {
    const user = userEvent.setup(); renderControl();
    const dialog = await open(user);
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith(flagId);
    expect(within(dialog).getByText("Xavier E1")).toBeTruthy();
    expect(within(dialog).getByText("Ms. Owner")).toBeTruthy();
    expect(within(dialog).getByText("USD 615.38")).toBeTruthy();
    expect(within(dialog).getByText(/No new payment is recorded/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("posts one captured intent on double click, then refreshes and reports success", async () => {
    let resolveApply!: (value: unknown) => void;
    mocks.apply.mockImplementation(() => new Promise((resolve) => { resolveApply = resolve; }));
    const user = userEvent.setup(); renderControl();
    const dialog = await open(user);
    const button = within(dialog).getByRole("button", { name: "Yes, apply" });
    await user.dblClick(button);
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    const [actualFlag, fingerprint, intent] = mocks.apply.mock.calls[0] as [string, string, FormData];
    expect(actualFlag).toBe(flagId);
    expect(fingerprint).toBe(preview.fingerprint);
    expect(intent.get("__financialGeneration")).toBe("7");
    mocks.generation = "8";
    expect(intent.get("__financialGeneration")).toBe("7");
    resolveApply({ status: "success", message: "Deposit applied to the owner statement. No new cash was recorded." });
    expect(await screen.findByRole("button", { name: "Applied" })).toBeTruthy();
    expect(mocks.onApplied).toHaveBeenCalledExactlyOnceWith("Deposit applied to the owner statement. No new cash was recorded.");
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("blocks a preview whose amount differs from the row", async () => {
    const user = userEvent.setup(); renderControl(500);
    await user.click(screen.getByRole("button", { name: "Apply to owner statement" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The deposit amount changed. Refresh before applying it.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("shows preview errors without opening confirmation", async () => {
    mocks.preview.mockResolvedValue({ status: "error", message: "This deposit may already have an owner credit." });
    const user = userEvent.setup(); renderControl();
    await user.click(screen.getByRole("button", { name: "Apply to owner statement" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already have an owner credit");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the dialog open and shows apply errors inside it", async () => {
    mocks.apply.mockResolvedValue({ status: "error", message: "The deposit changed. Refresh and preview it again." });
    const user = userEvent.setup(); renderControl();
    const dialog = await open(user);
    await user.click(within(dialog).getByRole("button", { name: "Yes, apply" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("The deposit changed");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.onApplied).not.toHaveBeenCalled();
  });
});
