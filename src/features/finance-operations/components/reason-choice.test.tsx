// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("@/components/ui/select-control", () => ({ SelectControl: (props: { ariaLabel: string; value: string; options: { value: string; label: string }[]; onValueChange: (value: string) => void }) => <select aria-label={props.ariaLabel} value={props.value} onChange={(event) => props.onValueChange(event.target.value)}><option value="" />{props.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));
import { ReasonChoice } from "./reason-choice";

afterEach(cleanup);
const hidden = (container: HTMLElement) => (container.querySelector('input[name="reason"]') as HTMLInputElement).value;

describe("ReasonChoice", () => {
  it("uses a picked reason as is", () => {
    const onChange = vi.fn();
    const { container } = render(<ReasonChoice label="Why remove it?" onChange={onChange} options={["Entered twice", "Wrong bill or unit"]} />);
    expect(hidden(container)).toBe("");
    fireEvent.change(screen.getByLabelText("Why remove it?"), { target: { value: "Entered twice" } });
    expect(onChange).toHaveBeenLastCalledWith("Entered twice");
    expect(hidden(container)).toBe("Entered twice");
  });

  it("asks for a few words when Other is picked and explains why it is not ready", () => {
    const onChange = vi.fn();
    const { container } = render(<ReasonChoice label="Why remove it?" onChange={onChange} options={["Entered twice"]} />);
    fireEvent.change(screen.getByLabelText("Why remove it?"), { target: { value: "Other" } });
    expect(onChange).toHaveBeenLastCalledWith("");
    fireEvent.change(screen.getByLabelText("Write the reason"), { target: { value: "typo" } });
    expect(screen.getByText("Write a few words (at least 8 letters).")).toBeTruthy();
    expect(hidden(container)).toBe("");
    fireEvent.change(screen.getByLabelText("Write the reason"), { target: { value: "Tenant paid cash to owner" } });
    expect(onChange).toHaveBeenLastCalledWith("Tenant paid cash to owner");
    expect(hidden(container)).toBe("Tenant paid cash to owner");
  });
});
