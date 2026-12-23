// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReasonButton } from "@/components/ui/reason-button";

afterEach(cleanup);

it("greys out the button and links the reason to it", () => {
  render(<ReasonButton reason="Nothing to pay: the owner balance is 0.">Pay owner</ReasonButton>);
  const button = screen.getByRole("button", { name: "Pay owner" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe("Nothing to pay: the owner balance is 0.");
});

it("is a normal button when there is no reason", () => {
  render(<ReasonButton reason={null}>Pay owner</ReasonButton>);
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
});
