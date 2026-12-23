/* @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const path = vi.hoisted(() => ({ current: "/balances" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

import { useAutoRetry } from "./use-auto-retry";

function Failed({ retry, enabled }: { retry: () => void; enabled?: boolean }) {
  return <p>{useAutoRetry(retry, enabled) ? "loading again" : "failed"}</p>;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("tries twice, then leaves the error for the person", () => {
  path.current = "/twice";
  const retry = vi.fn();
  for (const wait of [1_000, 4_000]) {
    const view = render(<Failed retry={retry} />);
    expect(screen.getByText("loading again")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(wait); });
    view.unmount();
  }
  render(<Failed retry={retry} />);
  expect(screen.getByText("failed")).toBeTruthy();
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(retry).toHaveBeenCalledTimes(2);
});

it("starts again after a minute and never runs when it is off", () => {
  path.current = "/later";
  const retry = vi.fn();
  render(<Failed enabled={false} retry={retry} />).unmount();
  act(() => { vi.advanceTimersByTime(5_000); });
  expect(retry).not.toHaveBeenCalled();
  for (const wait of [1_000, 4_000]) {
    const view = render(<Failed retry={retry} />);
    act(() => { vi.advanceTimersByTime(wait); });
    view.unmount();
  }
  act(() => { vi.advanceTimersByTime(60_000); });
  render(<Failed retry={retry} />);
  expect(screen.getByText("loading again")).toBeTruthy();
});
