// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { ExpenseDeductionForm } from "./expense-deduction-form";
import type { TimingCharge } from "../payment-timing";

const blocked = vi.hoisted(() => vi.fn());
vi.mock("@/lib/observability/blocked-attempt-client", async original => ({
  ...await original<typeof import("@/lib/observability/blocked-attempt-client")>(),
  reportBlockedAttempt: blocked,
}));

const save = vi.hoisted(() => vi.fn());
vi.mock("../expense-deduction-action", () => ({ saveExpenseDeduction: save }));

const scope = { propertyId: "property", ownerPersonId: "owner", monthStart: "2026-10-01", expectedGeneration: 3 };
const charge: TimingCharge = {
  id: "deduction", lineId: "bill", amount: 17300, label: "Repair", date: "2026-10-05",
  expenseDate: "2026-10-02", kind: "expense", canCorrect: true,
};
const context = { generation: 3, status: "open" as const, enforced: true, financial_start_date: "2026-10-01" };
const reason = "Checked the payment record";

function mount(item = charge, expectedGeneration = 3, suggestedDate?: string, monthStart = scope.monthStart) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  const check = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) });
  vi.stubGlobal("fetch", check);
  render(<FinancialWriteProvider context={context} organizationId="org">
    <BusinessDateProvider businessDate="2026-12-17" serverTime="2026-12-17T03:00:00Z" timeZone="Asia/Phnom_Penh">
      <ExpenseDeductionForm charge={item} scope={{ ...scope, expectedGeneration, monthStart }} suggestedDate={suggestedDate}
        onSaved={onSaved} onCancel={onCancel} />
    </BusinessDateProvider>
  </FinancialWriteProvider>);
  return { onSaved, onCancel, check };
}
const dateOption = () => screen.getByRole("radio", { name: "Change deduction date" });
const owedOption = () => screen.getByRole("radio", { name: "Leave owed to IPS" });
const datePicker = () => screen.getByRole("combobox", { name: "New deduction date" });
const reasonField = () => screen.getByRole("textbox", { name: "Reason" }) as HTMLInputElement;
const form = () => screen.getByRole("form", { name: "Correct owner deduction" });
const setReason = (value: string) => fireEvent.change(reasonField(), { target: { value } });
function setDate(value: string) {
  fireEvent.input(form().querySelector('input[name="newDate"]')!, { target: { value } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("correct one pending expense deduction", () => {
  it("focuses an empty date picker and requires a deliberate date before saving", () => {
    const { onCancel } = mount();
    expect(document.activeElement).toBe(datePicker());
    expect(screen.getByRole("radio", { checked: true })).toBe(dateOption());
    expect(datePicker().textContent).toContain("Select date");
    expect(screen.getByRole("button", { name: "Save date" }).matches(":disabled")).toBe(true);
    expect(blocked).not.toHaveBeenCalled();
    fireEvent.submit(form());
    expect(blocked).toHaveBeenCalledWith({ operation: "owner_deduction", stage: "validation", reason: "required_field" });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("uses the rent date by keyboard only when chosen and saves the visible date once", async () => {
    const user = userEvent.setup();
    const { onSaved } = mount(charge, 3, "2026-10-09");
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    expect(datePicker().textContent).toContain("Select date");
    await user.tab();
    const suggestion = screen.getByRole("button", { name: "Use 09 Oct 2026 rent date" });
    expect(document.activeElement).toBe(suggestion);
    expect(form().textContent).toMatch(/rent arrived.*may not cover/i);
    await user.keyboard("{Enter}");
    expect(datePicker().textContent).toContain("09 Oct 2026");
    expect(screen.getByRole("status").textContent).toContain("09 Oct 2026");
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledOnce();
    expect(Object.fromEntries(save.mock.calls[0][0])).toMatchObject({
      newDate: "2026-10-09", mode: "date", reason: "Correct owner deduction date",
    });
  });

  it("lets staff override a rent date using the calendar", async () => {
    const { onSaved } = mount(charge, 3, "2026-10-09");
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    fireEvent.click(screen.getByRole("button", { name: "Use 09 Oct 2026 rent date" }));
    fireEvent.click(datePicker());
    fireEvent.click(screen.getByRole("grid").querySelector('[data-day="2026-10-12"] button')!);
    expect(datePicker().textContent).toContain("12 Oct 2026");
    fireEvent.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].get("newDate")).toBe("2026-10-12");
  });

  it.each(["2026-10-02", "2026-10-05", "2026-10-32", "2026-11-03"])("hides unusable rent date %s", value => {
    mount(charge, 3, value);
    expect(datePicker().textContent).toContain("Select date");
    expect(screen.queryByRole("button", { name: /rent date/ })).toBeNull();
  });

  it("never offers a rent date in the future or before payment of the expense", () => {
    mount({ ...charge, date: "2026-12-05" }, 3, "2026-12-18", "2026-12-01");
    expect(datePicker().textContent).toContain("Select date");
    expect(screen.queryByRole("button", { name: /rent date/ })).toBeNull();
    cleanup();
    mount({ ...charge, expenseDate: "2026-10-08" }, 3, "2026-10-07");
    expect(datePicker().textContent).toContain("Select date");
    expect(screen.queryByRole("button", { name: /rent date/ })).toBeNull();
  });

  it("uses a separate next-month date without changing the original bill", async () => {
    const { onSaved } = mount(charge, 3, "2026-10-09");
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    fireEvent.click(screen.getByRole("radio", { name: "Use next month’s rent" }));
    expect(screen.queryByRole("button", { name: /rent date/ })).toBeNull();
    setDate("2026-10-09");
    expect(screen.getByRole("button", { name: "Save date" }).matches(":disabled")).toBe(true);
    setDate("2026-11-08");
    expect(screen.getByRole("status").textContent).toContain("05 Oct 2026 to 08 Nov 2026");
    fireEvent.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(Object.fromEntries(save.mock.calls[0][0])).toMatchObject({
      mode: "carry", originalDate: "2026-10-05", newDate: "2026-11-08", amountCents: "17300",
    });
  });

  it("keeps each choice and its reason separate for keyboard users", async () => {
    // jsdom lacks CSS.escape, which user-event uses for the plain radio name "mode".
    vi.stubGlobal("CSS", { escape: (name: string) => name });
    const user = userEvent.setup();
    mount(charge, 3, "2026-10-09");
    setReason(reason);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(dateOption());
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { checked: true })).toBe(owedOption());
    expect(screen.queryByRole("button", { name: /rent date/ })).toBeNull();
    expect(reasonField().value).toBe("Owner reimbursement still due to IPS");
    await user.keyboard("{ArrowLeft}");
    expect(reasonField().value).toBe(reason);
    expect(save).not.toHaveBeenCalled();
  });

  it("preserves and pauses the draft and calendar during an outage, then resumes the original session", async () => {
    const { check, onSaved } = mount(charge, 3, "2026-10-09");
    await act(async () => {});
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    fireEvent.click(screen.getByRole("button", { name: "Use 09 Oct 2026 rent date" }));
    setReason(reason);
    const picker = datePicker();
    fireEvent.click(picker);
    const calendar = screen.getByRole("grid");
    const saveButton = screen.getByRole("button", { name: "Save date" });
    check.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(calendar.closest("[inert]")).not.toBeNull();
    expect(saveButton.matches(":disabled")).toBe(true);
    expect(reasonField().matches(":disabled")).toBe(true);
    expect(reasonField().value).toBe(reason);
    expect(datePicker()).toBe(picker);
    fireEvent.submit(form());
    expect(save).not.toHaveBeenCalled();
    await act(async () => { fireEvent.focus(window); });
    expect(saveButton.matches(":disabled")).toBe(false);
    expect(datePicker().textContent).toContain("09 Oct 2026");
    fireEvent.click(saveButton);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(Object.fromEntries(save.mock.calls[0][0])).toMatchObject({
      [FINANCIAL_GENERATION_FIELD]: "3", newDate: "2026-10-09", reason,
    });
  });

  it("retires an old edit if verification resumes in a different generation", async () => {
    const { check } = mount();
    await act(async () => {});
    setDate("2026-10-09");
    check.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    check.mockResolvedValueOnce({ ok: true, json: async () => ({ organizationId: "org", context: { ...context, generation: 4 } }) });
    await act(async () => { fireEvent.focus(window); });
    await act(async () => { fireEvent.focus(window); });
    expect(screen.queryByRole("button", { name: "Save date" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("opens the right month and confirms one deduction without changing the vendor bill", async () => {
    const { onSaved } = mount();
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    fireEvent.click(dateOption());
    fireEvent.click(datePicker());
    const grid = screen.getByRole("grid");
    expect(grid.querySelector('[data-day="2026-10-01"] button')?.matches(":disabled")).toBe(true);
    fireEvent.click(grid.querySelector('[data-day="2026-10-09"] button')!);
    setReason("  " + reason + "  ");
    const text = screen.getByRole("status").textContent;
    expect(text).toContain("USD 173.00");
    expect(text).toContain("05 Oct 2026");
    expect(text).toContain("09 Oct 2026");
    expect(form().textContent).toMatch(/vendor bill stays unchanged/i);
    fireEvent.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Date saved"));
    expect(save).toHaveBeenCalledOnce();
    const sent = Object.fromEntries(save.mock.calls[0][0]);
    expect(sent).toEqual({
      [FINANCIAL_GENERATION_FIELD]: "3", propertyId: "property", ownerPersonId: "owner", allocationId: "deduction",
      amountCents: "17300", originalDate: charge.date, mode: "date", newDate: "2026-10-09",
      reason, idempotencyKey: expect.any(String),
    });
  });

  it("can save without typing and keeps the suggested reason tied to the selected correction", async () => {
    const { onSaved } = mount();
    save.mockResolvedValue({ status: "success", message: "Date saved" });
    fireEvent.click(owedOption());
    expect(reasonField().value).toBe("Owner reimbursement still due to IPS");
    fireEvent.click(dateOption());
    setDate("2026-10-09");
    fireEvent.click(screen.getByRole("button", { name: "Save date" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].get("reason")).toBe("Correct owner deduction date");
  });

  it("blocks missing, invalid, unchanged, earlier than paid or out-of-month dates and focuses the calendar", () => {
    mount();
    fireEvent.click(dateOption());
    setReason(reason);
    for (const date of ["", "2026-10-7", "2026-10-05", "2026-10-01", "2026-11-01"]) {
      setDate(date);
      fireEvent.submit(form());
      expect(datePicker().getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(datePicker());
      expect(screen.getByRole("alert").textContent).toBeTruthy();
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("requires a trimmed reason and omits a previously selected date when leaving the cost owed", async () => {
    const { onSaved } = mount();
    save.mockResolvedValue({ status: "success", message: "Left owed" });
    fireEvent.click(dateOption());
    setDate("2026-10-09");
    fireEvent.click(owedOption());
    expect(screen.getByRole("status").textContent).toMatch(/no automatic deduction/i);
    for (const bad of ["", "  short  ", "x".repeat(401)]) {
      setReason(bad);
      fireEvent.submit(form());
      expect(document.activeElement).toBe(reasonField());
      expect(reasonField().getAttribute("aria-invalid")).toBe("true");
      expect(save).not.toHaveBeenCalled();
    }
    setReason(reason);
    fireEvent.click(screen.getByRole("button", { name: "Confirm owed to IPS" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Left owed"));
    const sent = save.mock.calls[0][0] as FormData;
    expect(sent.get("mode")).toBe("owed");
    expect(sent.has("newDate")).toBe(false);
  });

  it("blocks simultaneous submits, keeps failed edits and reuses the key only for an unchanged retry", async () => {
    const { onSaved } = mount();
    let rejectSave!: () => void;
    save.mockImplementationOnce(() => new Promise(resolve => {
      rejectSave = () => resolve({ status: "error", message: "Check the available balance." });
    })).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ status: "success", message: "Saved" });
    fireEvent.click(dateOption());
    setDate("2026-10-09");
    setReason(reason);
    act(() => { fireEvent.submit(form()); fireEvent.submit(form()); });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Cancel" }).matches(":disabled")).toBe(true);
    await act(async () => rejectSave());
    expect(document.activeElement).toBe(await screen.findByRole("alert"));
    expect(screen.getByRole("alert").textContent).toContain("Check the available balance.");
    expect(reasonField().value).toBe(reason);
    expect(datePicker().textContent).toContain("09 Oct 2026");
    fireEvent.submit(form());
    await screen.findByText(/check whether/i);
    expect(onSaved).not.toHaveBeenCalled();
    setDate("2026-10-10");
    fireEvent.submit(form());
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const keys = save.mock.calls.map(([data]) => data.get("idempotencyKey"));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("refuses stale financial sessions and ineligible charges", () => {
    mount(charge, 4);
    expect(screen.getByRole("alert").textContent).toMatch(/reload/i);
    expect(screen.queryByRole("radio")).toBeNull();
    cleanup();
    mount({ ...charge, kind: "fee" });
    expect(screen.queryByRole("radio")).toBeNull();
    cleanup();
    mount({ ...charge, canCorrect: false });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});
