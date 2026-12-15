/** @vitest-environment jsdom */

import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MoneyHiddenMessage } from "./money-hidden-message";

it("explains why the amounts are hidden", () => {
  render(<MoneyHiddenMessage />);
  expect(screen.getByText("To see money amounts, confirm it's you.")).toBeTruthy();
});
