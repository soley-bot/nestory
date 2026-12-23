/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardError from "./error";

const { captureException, isUnrecognizedActionError } = vi.hoisted(() => ({
  captureException: vi.fn(),
  isUnrecognizedActionError: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({ captureException }));
vi.mock("next/navigation", () => ({
  unstable_isUnrecognizedActionError: isUnrecognizedActionError,
}));
const autoRetry = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/components/ui/use-auto-retry", () => ({ useAutoRetry: autoRetry }));

describe("DashboardError", () => {
  beforeEach(() => {
    captureException.mockClear();
    isUnrecognizedActionError.mockReset();
    isUnrecognizedActionError.mockReturnValue(false);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("names the page failure and gives a safe retry instruction", () => {
    render(<DashboardError error={new Error("load failed")} retry={vi.fn()} />);
    expect(screen.getByText("This page didn't load", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("If you were saving, check that it saved before you save again.");
  });

  it("says the page is loading again while another try is coming", () => {
    autoRetry.mockReturnValueOnce(true);
    render(<DashboardError error={new Error("load failed")} retry={vi.fn()} />);
    expect(screen.getByText("Loading again…")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("check that it saved before you save again");
  });

  it("reports the failure and preserves the retry action", async () => {
    const error = Object.assign(new Error("dashboard exploded"), {
      digest: "dashboard-digest",
    });
    const retry = vi.fn();

    render(<DashboardError error={error} retry={retry} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This page didn't load. Try again. If you were saving, check that it saved before you save again.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("Your records were not changed");
    expect(captureException).toHaveBeenCalledWith(error, {
      tags: {
        boundary: "dashboard",
        has_digest: "true",
        has_stack: "true",
      },
    });
    screen.getByRole("button", { name: "Try again" }).click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers an explicit hard reload without reporting expected deployment skew", () => {
    const error = new Error("stale deployment action");
    const retry = vi.fn();
    const historyGo = vi.spyOn(window.history, "go").mockImplementation(() => {});
    isUnrecognizedActionError.mockImplementation(
      (candidate) => candidate === error,
    );

    render(<DashboardError error={error} retry={retry} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Reload the current version. If you were saving, check that it saved before you save again.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("Your records were not changed");
    expect(captureException).not.toHaveBeenCalled();
    expect(historyGo).not.toHaveBeenCalled();

    screen.getByRole("button", { name: "Reload current version" }).click();

    expect(historyGo).toHaveBeenCalledWith(0);
    expect(retry).not.toHaveBeenCalled();
  });
});
