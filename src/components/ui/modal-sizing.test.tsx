/* @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Modal, ModalFooter } from "@/components/ui/modal";

afterEach(cleanup);

describe("popup sizing", () => {
  it("lets a modal grow to the screen height before its body scrolls", () => {
    render(<Modal onClose={vi.fn()} open title="Add expenses from Excel"><p>Lines</p></Modal>);
    const dialog = screen.getByRole("dialog", { name: "Add expenses from Excel" });
    expect(dialog.className).toContain("max-h-[min(calc(100dvh-2rem),56rem)]");
    expect(dialog.className).not.toContain("82vh");
  });

  it("gives lists and imports a wide modal", () => {
    render(<Modal onClose={vi.fn()} open size="wide" title="Add rent from Excel"><p>Lines</p></Modal>);
    expect(screen.getByRole("dialog", { name: "Add rent from Excel" }).className).toContain("max-w-4xl");
  });

  it("keeps the modal action bar pinned to the bottom", () => {
    render(<Modal onClose={vi.fn()} open title="Generate past rent"><p>Lines</p><ModalFooter><button type="button">Review</button></ModalFooter></Modal>);
    const footer = screen.getByRole("button", { name: "Review" }).closest('[data-slot="modal-footer"]');
    expect(footer?.className).toContain("sticky");
    expect(footer?.className).toContain("bottom-0");
  });

  it("never lets a plain dialog run past the screen, and pins its footer", () => {
    render(<Dialog open><DialogContent><DialogTitle>Fix payment</DialogTitle><DialogFooter><button type="button">Save fix</button></DialogFooter></DialogContent></Dialog>);
    const dialog = screen.getByRole("dialog", { name: "Fix payment" });
    expect(dialog.className).toContain("max-h-[calc(100dvh-2rem)]");
    expect(dialog.className).toContain("overflow-y-auto");
    expect(screen.getByRole("button", { name: "Save fix" }).parentElement?.className).toContain("sticky");
  });
});
