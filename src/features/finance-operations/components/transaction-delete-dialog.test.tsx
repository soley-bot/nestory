// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({ action: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("../transaction-delete-actions", () => ({ deleteTransactionAction: mocks.action }));
vi.mock("@/components/ui/select-control", () => ({ SelectControl: (props: { ariaLabel: string; value: string; options: { value: string; label: string }[]; onValueChange: (value: string) => void }) => <select aria-label={props.ariaLabel} value={props.value} onChange={(event) => props.onValueChange(event.target.value)}><option value="" />{props.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));
import { TransactionDeleteDialog } from "./transaction-delete-dialog";
const entry = { kind: "distribution" as const, id: "source", propertyId: "property", date: "2026-08-31", amount: 454.4, label: "Owner distribution" };
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe("delete transaction confirmation", () => {
  it("hides controls without permission", () => {
    render(<TransactionDeleteDialog open canDelete={false} entry={entry} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("shows date and amount and cancels without writing", async () => {
    const close = vi.fn(); const user = userEvent.setup();
    render(<TransactionDeleteDialog open canDelete entry={entry} onOpenChange={close} />);
    expect(screen.getByText("31 Aug 2026")).toBeTruthy(); expect(screen.getByText("USD 454.40")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reverse distribution" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Choose a reason to continue.")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Why reverse it?"), "Entered twice");
    expect(screen.getByRole("button", { name: "Reverse distribution" }).hasAttribute("disabled")).toBe(false);
    expect(mocks.action).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" })); expect(close).toHaveBeenCalledWith(false);
    expect(mocks.action).not.toHaveBeenCalled();
  });
  it("retains readable server rejection without closing", async () => {
    mocks.action.mockResolvedValue({ status: "error", message: "This money is used by another transaction." });
    const close = vi.fn(); const user = userEvent.setup();
    render(<TransactionDeleteDialog open canDelete entry={entry} onOpenChange={close} />);
    await user.selectOptions(screen.getByLabelText("Why reverse it?"), "Other");
    expect(screen.getByRole("button", { name: "Reverse distribution" }).hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Write the reason"), "Duplicate transaction");
    await user.click(screen.getByRole("button", { name: "Reverse distribution" }));
    expect((await screen.findByRole("alert")).textContent).toContain("used by another");
    expect(mocks.action).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled();
    expect((mocks.action.mock.calls[0][1] as FormData).get("reason")).toBe("Duplicate transaction");
  });
});
