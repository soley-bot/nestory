/* @vitest-environment jsdom */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FinanceWorkspaceNavigation } from "@/features/finance/components/finance-workspace-navigation";

afterEach(cleanup);

describe("FinanceWorkspaceNavigation", () => {
  it("remains a complete mobile fallback and stays hidden on desktop", () => {
    render(
      <FinanceWorkspaceNavigation
        activeRoute="/finance/advanced"
        canClosePeriods
        canCorrectFinance
        canRecordPayments
        canReviewExpense
        canSubmitExpense
      />,
    );

    const navigation = screen.getByRole("navigation", {
      name: "Finance workspace",
    });
    expect(navigation.className).toContain("md:hidden");

    for (const label of [
      "Portfolio review",
      "Rent & collections",
      "Expenses",
      "Owner accounts",
      "Chart of Accounts",
      "Petty cash & accounts",
    ]) {
      expect(within(navigation).getByRole("link", { name: label })).toBeTruthy();
    }
    expect(within(navigation).queryByRole("link", { name: "Leases" })).toBeNull();
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Portfolio review",
      "Rent & collections",
      "Expenses",
      "Owner accounts",
      "Chart of Accounts",
      "Petty cash & accounts",
    ]);
    expect(
      within(navigation).getByRole("link", { name: "Petty cash & accounts" }).getAttribute(
        "aria-current",
      ),
    ).toBe("page");
  });

  it("adds the mobile Reports destination only when report authority is present", () => {
    const { rerender } = render(
      <FinanceWorkspaceNavigation
        activeRoute="/ledger"
        canReadFinanceReports
      />,
    );
    const navigation = screen.getByRole("navigation", { name: "Finance workspace" });
    expect(within(navigation).getByRole("link", { name: "Reports" })).toBeTruthy();

    rerender(
      <FinanceWorkspaceNavigation
        activeRoute="/ledger"
        canReadFinanceReports={false}
      />,
    );
    expect(within(navigation).queryByRole("link", { name: "Reports" })).toBeNull();
  });

  it("derives the ordinary mobile fallback from exact authority", () => {
    render(
      <FinanceWorkspaceNavigation
        activeRoute="/finance"
        canSubmitExpense
      />,
    );

    const navigation = screen.getByRole("navigation", {
      name: "Finance workspace",
    });
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Portfolio review",
      "Rent & collections",
      "Expenses",
      "Owner accounts",
      "Chart of Accounts",
      "Petty cash & accounts",
    ]);
    expect(within(navigation).queryByRole("link", { name: "Petty cash" })).toBeNull();
  });
});
