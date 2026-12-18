// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FinancialForm, FinancialWriteProvider } from "./financial-write-provider";
import { requestSubmitWithAttempt } from "./native-submit-attempt";
import { reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";

vi.mock("@/lib/observability/blocked-attempt-client", () => ({ reportBlockedAttempt: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

it("groups native invalid controls on a save click without dispatching the action", async () => {
  const submit = vi.fn(event => event.preventDefault());
  render(<FinancialForm aria-label="Entry" onSubmit={submit}><input required /><input required /><button>Save</button></FinancialForm>);
  fireEvent.click(screen.getByRole("button"));
  await flush();
  expect(submit).not.toHaveBeenCalled();
  expect(reportBlockedAttempt).toHaveBeenCalledExactlyOnceWith({ operation: "form", reason: "required_field", stage: "validation" });
});

it("observes RecordForm's programmatic save and classifies non-required invalidity", async () => {
  render(<FinancialForm aria-label="Entry"><input type="email" defaultValue="invalid" /><button>Save</button></FinancialForm>);
  requestSubmitWithAttempt(screen.getByRole("form") as HTMLFormElement);
  await flush();
  expect(reportBlockedAttempt).toHaveBeenCalledExactlyOnceWith({ operation: "form", reason: "invalid_field", stage: "validation" });
});

it("observes keyboard submission", async () => {
  render(<FinancialForm><input aria-label="Name" required /><button>Save</button></FinancialForm>);
  await userEvent.setup().type(screen.getByRole("textbox"), "{Enter}");
  expect(reportBlockedAttempt).toHaveBeenCalledExactlyOnceWith({ operation: "form", reason: "required_field", stage: "validation" });
});

it("retains click intent across the browser's pre-default-action microtask checkpoint", async () => {
  render(<FinancialForm><input aria-label="Name" required /></FinancialForm>);
  const input = screen.getByRole("textbox");
  // jsdom does not perform Enter's default action. Model Chromium's ordering:
  // key handler, microtask checkpoint, then native constraint validation.
  fireEvent.keyDown(input, { key: "Enter" });
  await Promise.resolve();
  fireEvent.invalid(input);
  await flush();
  expect(reportBlockedAttempt).toHaveBeenCalledExactlyOnceWith({ operation: "form", reason: "required_field", stage: "validation" });
});

it("ignores ordinary validity checks, typing, and canceled validation-only clicks", async () => {
  render(<FinancialForm aria-label="Entry"><input aria-label="Name" required /><button onClick={event => { event.preventDefault(); event.currentTarget.form!.checkValidity(); }}>Review</button></FinancialForm>);
  const form = screen.getByRole("form") as HTMLFormElement;
  form.checkValidity(); form.reportValidity();
  fireEvent.input(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button"));
  await flush();
  expect(reportBlockedAttempt).not.toHaveBeenCalled();
});

it.each(["get", "pending", "review", "success"])("does not report %s", async mode => {
  render(<FinancialForm aria-label="Entry" method={mode === "get" ? "get" : undefined}
    draftGuard={mode === "pending" ? { pending: true, saved: false } : undefined}
    onSubmit={event => event.preventDefault()}>
    <input required defaultValue={mode === "review" || mode === "success" ? "valid" : ""} /><button>Save</button>
  </FinancialForm>);
  fireEvent.click(screen.getByRole("button"));
  await flush();
  expect(reportBlockedAttempt).not.toHaveBeenCalled();
});

it("reports a stale-session submit but not a background context check or pending/GET submit", async () => {
  const context = { generation: 1, status: "frozen" as const, financial_start_date: null, enforced: false };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ organizationId: "org", context }) }));
  const submit = vi.fn(event => event.preventDefault());
  render(<FinancialWriteProvider context={context} organizationId="org">
    <FinancialForm aria-label="Entry" onSubmit={submit}><button>Save</button></FinancialForm>
    <FinancialForm aria-label="Read" method="get" onSubmit={submit} />
    <FinancialForm aria-label="Pending" draftGuard={{ pending: true, saved: false }} />
  </FinancialWriteProvider>);
  await flush();
  expect(reportBlockedAttempt).not.toHaveBeenCalled();
  fireEvent.submit(screen.getByRole("form", { name: "Pending" }));
  fireEvent.submit(screen.getByRole("form", { name: "Read" }));
  expect(reportBlockedAttempt).not.toHaveBeenCalled();
  submit.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(submit).not.toHaveBeenCalled();
  expect(reportBlockedAttempt).toHaveBeenCalledExactlyOnceWith({ operation: "form", reason: "session_changed", stage: "validation" });
});
