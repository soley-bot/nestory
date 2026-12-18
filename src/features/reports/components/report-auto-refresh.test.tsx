/* @vitest-environment jsdom */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportAutoRefresh } from "./report-auto-refresh";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => { vi.useFakeTimers(); refresh.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const flush = () => act(() => { vi.advanceTimersByTime(150); });

describe("open report refresh", () => {
  it("refreshes once for paired focus and visibility events without refreshing on mount", () => {
    render(<ReportAutoRefresh />);
    expect(refresh).not.toHaveBeenCalled();
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.focus(window);
    flush();
    expect(refresh).toHaveBeenCalledOnce();
    fireEvent.focus(window);
    flush();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("waits until the report is visible and cancels a pending refresh when hidden", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(<ReportAutoRefresh />);
    fireEvent.focus(window);
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.focus(window);
    flush();
    expect(refresh).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    flush();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("refreshes a report restored from browser history", () => {
    render(<ReportAutoRefresh />);
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: false }));
    flush();
    expect(refresh).not.toHaveBeenCalled();
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    flush();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("cancels scheduled refreshes and listeners on leaving the report", () => {
    const { unmount } = render(<ReportAutoRefresh />);
    fireEvent.focus(window);
    unmount();
    flush();
    fireEvent.focus(window);
    flush();
    expect(refresh).not.toHaveBeenCalled();
  });
});
