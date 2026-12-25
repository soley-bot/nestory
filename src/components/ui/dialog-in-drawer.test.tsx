/* @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SelectControl } from "@/components/ui/select-control";
import { SideDrawer } from "@/components/ui/side-drawer";

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("opens a list above a dialog that was opened from a drawer", async () => {
  const user = userEvent.setup();
  render(
    <SideDrawer onClose={() => undefined} open title="Invoice">
      <p data-testid="drawer-body">Invoice details</p>
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Void invoice</DialogTitle>
          <SelectControl
            ariaLabel="Reason"
            name="reason"
            options={[{ label: "Bill made twice", value: "duplicate" }]}
            placeholder="Choose a reason"
          />
        </DialogContent>
      </Dialog>
    </SideDrawer>,
  );

  await user.click(screen.getByRole("combobox", { name: "Reason" }));
  const list = screen.getByRole("listbox");
  const drawer = screen
    .getByTestId("drawer-body")
    .closest('[role="dialog"]');
  expect(drawer).not.toBeNull();
  expect(drawer?.contains(list)).toBe(false);

  await user.click(screen.getByRole("option", { name: "Bill made twice" }));
  expect(screen.getByRole("combobox", { name: "Reason" }).textContent).toContain("Bill made twice");
});
