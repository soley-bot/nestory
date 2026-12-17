// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BACKGROUND_CHECK_MS, FinancialDraftBoundary, FinancialForm, FinancialReportBoundary, FinancialReportLink, FinancialWriteProvider, useFinancialFormData } from "./financial-write-provider";
import { FINANCIAL_GENERATION_FIELD, type FinancialWriteContext } from "./financial-write-context";
const open = { generation: 2, status: "open" as const, financial_start_date: "2026-10-01", enforced: true };
const fetchContext = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetchContext); fetchContext.mockReset().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context: open }) }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });
describe("financial status poll recovery", () => {
  it("retains a disabled payment draft through automatic recovery without submitting it", async () => {
    vi.useFakeTimers();
    const submit = vi.fn(event => event.preventDefault());
    function PaymentDraft() {
      const [amount, setAmount] = useState("500");
      return <FinancialForm aria-label="payment draft" onSubmit={submit}>
        <input aria-label="Amount" value={amount} onChange={event => setAmount(event.target.value)} />
        <input aria-label="Reference" name="reference" defaultValue="" />
        <button>Record payment</button>
      </FinancialForm>;
    }
    await act(async () => {
      render(<FinancialWriteProvider context={open} organizationId="org">
        <FinancialDraftBoundary expectedGeneration={2}><PaymentDraft /></FinancialDraftBoundary>
      </FinancialWriteProvider>);
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "450" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Reference" }), { target: { value: "Unsaved bank reference" } });
    const originalForm = screen.getByRole("form", { name: "payment draft" });
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(screen.getByRole("form", { name: "payment draft" })).toBe(originalForm);
    expect(originalForm.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("textbox", { name: "Amount" }).matches(":disabled")).toBe(true);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.submit(originalForm);
    expect(submit).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    expect(submit).not.toHaveBeenCalled();
    expect(originalForm.closest("[inert]")).toBeNull();
    expect((screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement).value).toBe("450");
    expect((screen.getByRole("textbox", { name: "Reference" }) as HTMLInputElement).value).toBe("Unsaved bank reference");
    expect(screen.getByRole("form", { name: "payment draft" })).toBe(originalForm);
    expect(new FormData(originalForm as HTMLFormElement).get(FINANCIAL_GENERATION_FIELD)).toBe("2");
  });

  async function renderWorkspace(context: FinancialWriteContext = open) {
    const submit = vi.fn(event => event.preventDefault());
    await act(async () => {
      render(<FinancialWriteProvider context={context} organizationId="org">
        <FinancialForm aria-label="entry" onSubmit={submit}><input name="amount" defaultValue="25" /><button>Save</button></FinancialForm>
        <FinancialReportBoundary><p>USD 975.00</p></FinancialReportBoundary>
        <FinancialReportLink href="/report">Download report</FinancialReportLink>
      </FinancialWriteProvider>);
    });
    return { submit, form: screen.getByRole("form", { name: "entry" }) as HTMLFormElement };
  }

  it.each([
    ["network error", () => Promise.reject(new Error("offline"))],
    ["HTTP error", async () => ({ ok: false })],
    ["invalid JSON", async () => ({ ok: true, json: async () => { throw new Error("invalid JSON"); } })],
    ["invalid context", async () => ({ ok: true, json: async () => ({ organizationId: "org", context: {} }) })],
  ])("restores forms and reports after a %s and a matching healthy poll", async (_name, failure) => {
    fetchContext.mockImplementationOnce(failure);
    const { form, submit } = await renderWorkspace();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "42" } });
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByText("USD 975.00")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download report" })).toBeNull();

    await act(async () => { fireEvent.focus(window); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download report" }).getAttribute("href")).toBe("/report?financialGeneration=2");
    expect(new FormData(form).get("amount")).toBe("42");
    expect(new FormData(form).get(FINANCIAL_GENERATION_FIELD)).toBe("2");
    fireEvent.submit(form);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("hides a statement draft during recovery and only restores it in the original session", async () => {
    const submit = vi.fn(e => e.preventDefault());
    render(<FinancialWriteProvider organizationId="org" context={open}>
      <FinancialReportBoundary expectedGeneration={2} preserveDraft>
        <FinancialForm aria-label="Deduction" onSubmit={submit}><input aria-label="Reason" name="reason" /></FinancialForm>
      </FinancialReportBoundary>
    </FinancialWriteProvider>);
    const form = screen.getByRole("form", { name: "Deduction" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Rent received six days later" } });
    await act(async () => {});
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("focus")); });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(input.matches(":disabled")).toBe(true);
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByRole("textbox")).toBe(input);
    expect(input.value).toBe("Rent received six days later");
    expect(submit).not.toHaveBeenCalled();
    fetchContext.mockResolvedValueOnce({ ok: true, json: async () => ({ organizationId: "org", context: { ...open, generation: 3 } }) });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(input.isConnected).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it("uses bounded backoff, keeps one notice and only retries the status read", async () => {
    vi.useFakeTimers();
    fetchContext.mockRejectedValue(new Error("offline"));
    const { form, submit } = await renderWorkspace();
    const notice = screen.getByRole("alert");
    expect(screen.queryByText(/reload/i)).toBeNull();
    for (const [index, delay] of [1_000, 3_000, 8_000].entries()) {
      await act(async () => { await vi.advanceTimersByTimeAsync(delay - 1); });
      expect(fetchContext).toHaveBeenCalledTimes(index + 1);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(fetchContext).toHaveBeenCalledTimes(index + 2);
      expect(screen.getByRole("alert")).toBe(notice);
      fireEvent.submit(form);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(BACKGROUND_CHECK_MS - 12_001); });
    expect(fetchContext).toHaveBeenCalledTimes(4);
    expect(submit).not.toHaveBeenCalled();
    expect(fetchContext.mock.calls.every(([url]) => url === "/api/workspace/financial-context")).toBe(true);
    fetchContext.mockResolvedValueOnce({ ok: true, json: async () => ({ organizationId: "org", context: open }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it("rechecks on demand without overlapping requests or resubmitting money", async () => {
    vi.useFakeTimers();
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    const { form, submit } = await renderWorkspace();
    let resolve!: () => void;
    fetchContext.mockImplementationOnce(() => new Promise(done => {
      resolve = () => done({ ok: true, json: async () => ({ organizationId: "org", context: open }) });
    }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent(window, new Event("online"));
    fireEvent.focus(window);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("USD 975.00")).toBeNull();
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
    await act(async () => { resolve(); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.submit(form);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("cancels delayed checks and listeners when leaving the workspace", async () => {
    vi.useFakeTimers();
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await renderWorkspace();
    cleanup();
    fireEvent(window, new Event("online"));
    fireEvent.focus(window);
    await vi.advanceTimersByTimeAsync(BACKGROUND_CHECK_MS);
    expect(fetchContext).toHaveBeenCalledTimes(1);
  });

  it("times out a stalled check and recovers without another interaction", async () => {
    vi.useFakeTimers();
    fetchContext.mockImplementationOnce((_url, { signal }: RequestInit) => new Promise((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(new Error("timeout")));
    }));
    const { submit, form } = await renderWorkspace();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.queryByText("USD 975.00")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    fireEvent.submit(form);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["online", "visibility", "focus"])("recovers on the next %s check and cancels the scheduled retry", async (trigger) => {
    vi.useFakeTimers();
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await renderWorkspace();
    expect(screen.queryByText("USD 975.00")).toBeNull();
    await act(async () => {
      if (trigger === "online") fireEvent(window, new Event("online"));
      else if (trigger === "focus") fireEvent.focus(window);
      else fireEvent(document, new Event("visibilitychange"));
    });
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["generation", "org", { ...open, generation: 3 }],
    ["organization", "other-org", open],
    ["freeze", "org", { ...open, status: "frozen" }],
    ["start date", "org", { ...open, financial_start_date: "2026-11-01" }],
    ["rent setting", "org", { ...open, automatic_rent_enabled: false }],
  ])("keeps a confirmed %s change blocked after a matching poll", async (_name, organizationId, context) => {
    fetchContext.mockResolvedValueOnce({ ok: true, json: async () => ({ organizationId, context }) });
    const { form, submit } = await renderWorkspace();
    await act(async () => { fireEvent.focus(window); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("USD 975.00")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download report" })).toBeNull();
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([
    ["generation", "org", { ...open, generation: 3 }],
    ["organization", "other-org", open],
    ["freeze", "org", { ...open, status: "frozen" }],
  ])("discards paused content when a retry confirms a %s change", async (_name, organizationId, context) => {
    vi.useFakeTimers();
    await act(async () => {
      render(<FinancialWriteProvider context={open} organizationId="org">
        <FinancialDraftBoundary expectedGeneration={2}><FinancialForm aria-label="payment draft"><input aria-label="Reference" defaultValue="Unsaved" /></FinancialForm></FinancialDraftBoundary>
      </FinancialWriteProvider>);
    });
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(screen.getByRole("form", { name: "payment draft" }).closest("[inert]")).not.toBeNull();
    fetchContext.mockResolvedValueOnce({ ok: true, json: async () => ({ organizationId, context }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("form", { name: "payment draft" })).toBeNull();
    await act(async () => { fireEvent.focus(window); });
    expect(screen.queryByRole("form", { name: "payment draft" })).toBeNull();
  });

  it("discards a draft whose page generation changes during a failed poll", async () => {
    const view = (generation: number) => <FinancialWriteProvider context={open} organizationId="org">
      <FinancialDraftBoundary expectedGeneration={generation}><input aria-label="Reference" defaultValue="Unsaved" /></FinancialDraftBoundary>
    </FinancialWriteProvider>;
    let rerender!: ReturnType<typeof render>["rerender"];
    await act(async () => { ({ rerender } = render(view(2))); });
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(screen.getByRole("textbox", { name: "Reference" })).toBeTruthy();
    rerender(view(3));
    expect(screen.queryByRole("textbox", { name: "Reference" })).toBeNull();
    await act(async () => { fireEvent.focus(window); });
    expect(screen.queryByRole("textbox", { name: "Reference" })).toBeNull();
  });

  it("does not retain an uncertified draft during a failed poll", async () => {
    await act(async () => {
      render(<FinancialWriteProvider context={open} organizationId="org">
        <FinancialDraftBoundary><input aria-label="Reference" defaultValue="Unsaved" /></FinancialDraftBoundary>
      </FinancialWriteProvider>);
    });
    expect(screen.getByRole("textbox", { name: "Reference" })).toBeTruthy();
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { fireEvent.focus(window); });
    expect(screen.queryByRole("textbox", { name: "Reference" })).toBeNull();
  });

  it("keeps an initially frozen workspace blocked after poll recovery", async () => {
    fetchContext.mockRejectedValueOnce(new Error("offline"));
    const frozen = { ...open, status: "frozen" as const };
    const { form, submit } = await renderWorkspace(frozen);
    fetchContext.mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context: frozen }) });
    await act(async () => { fireEvent.focus(window); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("USD 975.00")).toBeNull();
    fireEvent.submit(form);
    expect(submit).not.toHaveBeenCalled();
  });
});
describe("original financial form intent", () => {
  it("hides a newer page payload under a retained layout before its status check completes", () => {
    fetchContext.mockImplementation(() => new Promise(() => {}));
    const view = (generation: number) => <FinancialWriteProvider context={open} organizationId="org">
      <FinancialReportBoundary expectedGeneration={generation}><p>USD 975.00</p></FinancialReportBoundary>
    </FinancialWriteProvider>;
    const { rerender } = render(view(2));
    expect(screen.getByText("USD 975.00")).toBeTruthy();
    rerender(view(3));
    expect(screen.queryByText("USD 975.00")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Reload the page");
  });
  it("retains the original generation and blocks submit after refreshed server props", async () => {
    const submit = vi.fn(event => event.preventDefault());
    const view = render(<FinancialWriteProvider context={open} organizationId="org"><FinancialForm aria-label="entry" onSubmit={submit}><button>Save</button></FinancialForm></FinancialWriteProvider>);
    await waitFor(() => expect(fetchContext).toHaveBeenCalled());
    const form = screen.getByRole("form", { name: "entry" }) as HTMLFormElement;
    expect(new FormData(form).get(FINANCIAL_GENERATION_FIELD)).toBe("2");
    view.rerender(<FinancialWriteProvider context={{ ...open, generation: 3 }} organizationId="org"><FinancialForm aria-label="entry" onSubmit={submit}><button>Save</button></FinancialForm></FinancialWriteProvider>);
    await act(async () => { fireEvent.focus(window); });
    expect(new FormData(form).get(FINANCIAL_GENERATION_FIELD)).toBe("2");
    fireEvent.submit(form); expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Reload");
  });
  it("checks in the background every 5 minutes, not every 30 seconds", async () => {
    vi.useFakeTimers();
    await act(async () => { render(<FinancialWriteProvider context={open} organizationId="org"><span>Workspace</span></FinancialWriteProvider>); });
    expect(fetchContext).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(BACKGROUND_CHECK_MS - 1); });
    expect(fetchContext).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetchContext).toHaveBeenCalledTimes(2);
  });
  it("invalidates an old tab when focus finds a different generation", async () => {
    render(<FinancialWriteProvider context={open} organizationId="org"><span>Workspace</span></FinancialWriteProvider>);
    await waitFor(() => expect(fetchContext).toHaveBeenCalledTimes(1));
    fetchContext.mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context: { ...open, generation: 3 } }) });
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Reload"));
  });
  it("pins button-created payloads even when context props change", async () => {
    let data: FormData | undefined;
    function Entry() { const createData = useFinancialFormData(); return <button onClick={() => { data = createData(); }}>Build</button>; }
    const view = render(<FinancialWriteProvider context={open} organizationId="org"><Entry /></FinancialWriteProvider>);
    await waitFor(() => expect(fetchContext).toHaveBeenCalled());
    view.rerender(<FinancialWriteProvider context={{ ...open, generation: 3 }} organizationId="org"><Entry /></FinancialWriteProvider>);
    fireEvent.click(screen.getByText("Build"));
    expect(data?.get(FINANCIAL_GENERATION_FIELD)).toBe("2");
  });
});
