/* @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ costs: vi.fn(), owners: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/reports/remediation-actions", () => ({ prepareReportDraftAction: vi.fn() }));
vi.mock("@/features/owner-balances/waiting-costs", () => ({ getWaitingCosts: mocks.costs }));
vi.mock("@/lib/db/server", () => {
  const query = { eq: () => query, lte: () => query, or: () => mocks.owners(), select: () => query };
  return { createSupabaseServerClient: async () => ({ from: () => query }) };
});

import { ProfitLossWaitingCosts } from "./profit-loss-waiting-costs";

const scope = { canPrepareDraft: true, from: "2026-10-01", organizationId: "org", propertyId: "property", to: "2026-10-31", unitId: "unit" };
const cost = { amountCents: 49800, date: "2026-10-05", id: "cost", label: "Other: Cleaning", unit: "8F-D2", unitId: "unit" };
beforeEach(() => {
  mocks.costs.mockResolvedValue([cost]);
  mocks.owners.mockResolvedValue({ data: [{ person_id: "owner" }] });
});
afterEach(cleanup);

it("names the missing cost and offers one button", async () => {
  const { container } = render(await ProfitLossWaitingCosts(scope));
  expect(screen.getByText("1 cost is not in the owner statement yet")).toBeTruthy();
  expect(screen.getByText(/8F-D2 · Other: Cleaning/)).toBeTruthy();
  expect(screen.getByText("USD 498.00")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add to October 2026 owner statement" })).toBeTruthy();
  expect(Object.fromEntries(new FormData(container.querySelector("form")!))).toMatchObject({ monthStart: "2026-10-01", ownerPersonId: "owner", propertyId: "property" });
});

it("tells people without that permission who to ask", async () => {
  render(await ProfitLossWaitingCosts({ ...scope, canPrepareDraft: false }));
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("Ask a finance admin to add it.")).toBeTruthy();
});

it("offers the statement, not a guess, when the property has two owners", async () => {
  mocks.owners.mockResolvedValue({ data: [{ person_id: "owner" }, { person_id: "other" }] });
  render(await ProfitLossWaitingCosts(scope));
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("link", { name: "Open October 2026 owner statement" })).toBeTruthy();
});

it("stays hidden with nothing waiting or when the check fails", async () => {
  mocks.costs.mockResolvedValue([]);
  expect(await ProfitLossWaitingCosts(scope)).toBeNull();
  mocks.costs.mockRejectedValue(new Error("timeout"));
  expect(await ProfitLossWaitingCosts(scope)).toBeNull();
});
