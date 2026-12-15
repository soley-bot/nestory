/* @vitest-environment jsdom */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaseDepositContext, LeaseDepositEventContext } from "@/features/leases/lease.types";
import { DepositEntryHistory } from "./deposit-entry-history";

const actions = vi.hoisted(() => ({ fix: vi.fn(), remove: vi.fn() }));
vi.mock("@/features/leases/deposit-correction-actions", () => ({
  fixLeaseDepositEventAction: (...args: unknown[]) => actions.fix(...args),
  removeLeaseDepositEventAction: (...args: unknown[]) => actions.remove(...args),
}));

function entry(overrides: Partial<LeaseDepositEventContext> = {}): LeaseDepositEventContext {
  return {
    id: "event-received",
    eventDate: "2026-10-04",
    eventType: "received",
    amountCents: 50000,
    amountDisplay: { primary: "USD 500.00" },
    reference: "RCPT-1",
    reversible: true,
    reversalOfId: null,
    cancelledNote: null,
    ...overrides,
  };
}

function deposit(events: LeaseDepositEventContext[], overrides: Partial<LeaseDepositContext> = {}): LeaseDepositContext {
  return {
    typeValue: "security",
    amount: 500,
    amountCents: 50000,
    amountDisplay: { primary: "USD 500.00" },
    amountLabel: "USD 500.00",
    id: "deposit-1",
    currency: "USD",
    heldBalance: 500,
    heldBalanceCents: 50000,
    heldBalanceDisplay: { primary: "USD 500.00" },
    receivedAmount: 500,
    events,
    statusLabel: "Held",
    typeLabel: "Security",
    ...overrides,
  } as LeaseDepositContext;
}

const accounts = [{ id: "account-deposits", displayName: "Security deposits" }];

function renderHistory(props: Partial<Parameters<typeof DepositEntryHistory>[0]> = {}) {
  const onSaved = vi.fn();
  const onDraftChange = vi.fn();
  render(
    <DepositEntryHistory
      accounts={accounts}
      canCorrect
      closedMonths={[]}
      defaultAccountId="account-deposits"
      deposit={deposit([entry()])}
      isArchived={false}
      onDraftChange={onDraftChange}
      onSaved={onSaved}
      {...props}
    />,
  );
  return { onSaved, onDraftChange };
}

describe("DepositEntryHistory", () => {
  afterEach(() => {
    cleanup();
    for (const key of ["hasPointerCapture", "releasePointerCapture", "scrollIntoView", "setPointerCapture"]) {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
    }
  });
  beforeEach(() => {
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: () => false },
      releasePointerCapture: { configurable: true, value: () => undefined },
      scrollIntoView: { configurable: true, value: () => undefined },
      setPointerCapture: { configurable: true, value: () => undefined },
    });
    actions.fix.mockReset().mockResolvedValue({ status: "success", message: "Deposit entry fixed." });
    actions.remove.mockReset().mockResolvedValue({ status: "success", message: "Deposit entry removed." });
  });

  it("opens one prefilled form and keeps Save fix off until something changes", async () => {
    const user = userEvent.setup();
    renderHistory();
    await user.click(screen.getByRole("button", { name: /^Fix deposit received/ }));
    const form = screen.getByRole("form", { name: "Fix deposit entry" });
    expect((within(form).getByLabelText("Amount") as HTMLInputElement).value).toBe("500");
    expect((within(form).getByLabelText("Receipt or note") as HTMLInputElement).value).toBe("RCPT-1");
    expect(within(form).queryByText("Deposit account")).toBeNull();
    const save = within(form).getByRole("button", { name: "Save fix" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(within(form).getByText("Change the date, amount, type or note first.")).not.toBeNull();
    await user.clear(within(form).getByLabelText("Amount"));
    await user.type(within(form).getByLabelText("Amount"), "450");
    expect(save.disabled).toBe(false);
  });

  it("sends the change with a reason built from what changed", async () => {
    const user = userEvent.setup();
    const { onSaved } = renderHistory();
    await user.click(screen.getByRole("button", { name: /^Fix deposit received/ }));
    const form = screen.getByRole("form", { name: "Fix deposit entry" });
    await user.clear(within(form).getByLabelText("Amount"));
    await user.type(within(form).getByLabelText("Amount"), "450");
    await user.click(within(form).getByRole("button", { name: "Save fix" }));
    await waitFor(() => expect(actions.fix).toHaveBeenCalledOnce());
    const sent = Object.fromEntries((actions.fix.mock.calls[0]![1] as FormData).entries());
    expect(sent).toMatchObject({
      eventId: "event-received", eventType: "received", eventDate: "2026-10-04", amount: "450",
      reference: "RCPT-1", reason: "Wrong amount", liabilityAccountId: "account-deposits",
    });
    expect(sent.idempotencyKey).toMatch(/^deposit-fix:/);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Deposit entry fixed."));
  });

  it("explains an amount that would leave the deposit over its required amount", async () => {
    const user = userEvent.setup();
    renderHistory();
    await user.click(screen.getByRole("button", { name: /^Fix deposit received/ }));
    const form = screen.getByRole("form", { name: "Fix deposit entry" });
    await user.clear(within(form).getByLabelText("Amount"));
    await user.type(within(form).getByLabelText("Amount"), "600");
    expect(within(form).getByText(/more than the deposit amount on the lease/)).not.toBeNull();
    expect((within(form).getByRole("button", { name: "Save fix" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("allows a note fix on a deposit that was refunded and paid again", async () => {
    const user = userEvent.setup();
    renderHistory({
      deposit: deposit(
        [
          entry(),
          entry({ id: "event-refund", eventType: "refunded", eventDate: "2026-10-10", amountCents: 20000, reference: "Refund" }),
          entry({ id: "event-again", eventDate: "2026-10-20", amountCents: 20000, reference: "Paid again" }),
        ],
        { receivedAmount: 700, heldBalanceCents: 50000 },
      ),
    });
    await user.click(screen.getByRole("button", { name: "Fix deposit received on 20 Oct 2026" }));
    const form = screen.getByRole("form", { name: "Fix deposit entry" });
    await user.type(within(form).getByLabelText("Receipt or note"), " (cash)");
    expect((within(form).getByRole("button", { name: "Save fix" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the entry's own deposit account when fixing it", async () => {
    const user = userEvent.setup();
    renderHistory({
      accounts: [...accounts, { id: "account-other", displayName: "Other liability" }],
      deposit: deposit([entry({ liabilityAccountId: "account-other" })]),
    });
    await user.click(screen.getByRole("button", { name: /^Fix deposit received/ }));
    const form = screen.getByRole("form", { name: "Fix deposit entry" });
    expect(form.querySelector<HTMLInputElement>('input[name="liabilityAccountId"]')?.value).toBe("account-other");
    const save = within(form).getByRole("button", { name: "Save fix" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(within(form).getByRole("combobox", { name: "Deposit account" }));
    await user.click(screen.getByRole("option", { name: "Security deposits" }));
    expect(save.disabled).toBe(false);
    expect(form.querySelector<HTMLInputElement>('input[name="reason"]')?.value).toBe("Wrong account");
  });

  it("removes only after a reason is picked", async () => {
    const user = userEvent.setup();
    const { onSaved } = renderHistory();
    await user.click(screen.getByRole("button", { name: /^Remove deposit received/ }));
    const form = screen.getByRole("form", { name: "Remove deposit entry" });
    expect(within(form).getByText("Remove this deposit entry?")).not.toBeNull();
    const remove = within(form).getByRole("button", { name: "Remove entry" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(within(form).getByText("Choose a reason first.")).not.toBeNull();
    await user.click(within(form).getByRole("combobox", { name: "Why remove it?" }));
    await user.click(screen.getByRole("option", { name: "Entered twice" }));
    expect(remove.disabled).toBe(false);
    await user.click(remove);
    await waitFor(() => expect(actions.remove).toHaveBeenCalledOnce());
    const sent = Object.fromEntries((actions.remove.mock.calls[0]![1] as FormData).entries());
    expect(sent).toMatchObject({ eventId: "event-received", reason: "Entered twice" });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Deposit entry removed."));
  });

  it("does not offer removing a receipt that later refunds depend on", async () => {
    const user = userEvent.setup();
    renderHistory({
      deposit: deposit(
        [entry(), entry({ id: "event-refund", eventType: "refunded", eventDate: "2026-11-02", amountCents: 40000, reference: "Refund" })],
        { heldBalanceCents: 10000, heldBalance: 100 },
      ),
    });
    await user.click(screen.getByRole("button", { name: /^Remove deposit received/ }));
    const form = screen.getByRole("form", { name: "Remove deposit entry" });
    expect(within(form).getByText(/Remove that later entry first/)).not.toBeNull();
    expect((within(form).getByRole("button", { name: "Remove entry" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("greys out an entry in a closed month and says why", () => {
    renderHistory({ closedMonths: ["2026-10"] });
    expect((screen.getByRole("button", { name: /^Fix deposit received/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /^Remove deposit received/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("October 2026 is closed. Ask a finance admin to reopen it first.")).not.toBeNull();
  });

  it("shows a cancelled entry with its reason and hides the cancel row", () => {
    renderHistory({
      deposit: deposit([
        entry({ reversible: false, cancelledNote: "Removed: Entered twice" }),
        entry({ id: "event-cancel", eventType: "reversed", reversalOfId: "event-received", reversible: false, reference: "Removed: Entered twice" }),
      ]),
    });
    expect(screen.getByText("Cancelled · Removed: Entered twice")).not.toBeNull();
    expect(screen.queryByText(/Deposit updated/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Fix / })).toBeNull();
  });

  it("does not offer fixing deposit used for rent", () => {
    renderHistory({ deposit: deposit([entry({ eventType: "applied" })]) });
    expect(screen.queryByRole("button", { name: /^Fix / })).toBeNull();
  });

  it("asks for the deposit account only when there is more than one", async () => {
    const user = userEvent.setup();
    renderHistory({ accounts: [...accounts, { id: "account-other", displayName: "Other liability" }] });
    await user.click(screen.getByRole("button", { name: /^Fix deposit received/ }));
    expect(screen.getByText("Deposit account")).not.toBeNull();
  });
});
