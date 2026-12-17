// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FinancialWriteProvider } from "@/lib/finance/financial-write-provider";
import { FINANCIAL_GENERATION_FIELD } from "@/lib/finance/financial-write-context";
import { BusinessDateProvider } from "@/lib/dates/business-date-provider";
import { ExpenseDeductionForm } from "./expense-deduction-form";
import type { TimingCharge } from "../payment-timing";

const save = vi.hoisted(() => vi.fn());
vi.mock("../expense-deduction-action", () => ({ saveExpenseDeduction: save }));

const scope = { propertyId: "property", ownerPersonId: "owner", monthStart: "2026-10-01", expectedGeneration: 3 };
const charge: TimingCharge = {
  id: "deduction", lineId: "bill", amount: 17300, label: "Repair", date: "2026-10-05",
  expenseDate: "2026-10-02", kind: "expense", canCorrect: true,
};
const context = { generation: 3, status: "open" as const, enforced: true, financial_start_date: "2026-10-01" };
const reason = "Checked the payment record";

function mount(item = charge, expectedGeneration = 3) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) }));
  render(<FinancialWriteProvider context={context} organizationId="org">
    <BusinessDateProvider businessDate="2026-12-17" serverTime="2026-12-17T03:00:00Z" timeZone="Asia/Phnom_Penh">
      <ExpenseDeductionForm charge={item} scope={{ ...scope, expectedGeneration }} onSaved={onSaved} onCancel={onCancel} />
    </BusinessDateProvider>
  </FinancialWriteProvider>);
  return { onSaved, onCancel };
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
  it("focuses the first option without choosing for staff and lets them cancel", () => {
    const { onCancel } = mount();
    expect(document.activeElement).toBe(dateOption());
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    fireEvent.submit(form());
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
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
