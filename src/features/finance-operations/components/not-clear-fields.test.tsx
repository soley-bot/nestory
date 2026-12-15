// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DayOrMonthField, NotClearField } from "./not-clear-fields";

afterEach(() => { cleanup(); });

function PaymentDate({ onValue }: { onValue: (value: string) => void }) {
  const [value, setValue] = useState("2026-10-15");
  return (
    <form aria-label="payment">
      <DayOrMonthField dateName="settlementDate" label="Received date" onValueChange={(next) => { setValue(next); onValue(next); }} value={value}>
        <input aria-label="Received date" name="settlementDate" onChange={(event) => setValue(event.target.value)} type="date" value={value} />
      </DayOrMonthField>
      <NotClearField />
    </form>
  );
}

describe("month-only date and Not clear fields", () => {
  it("switches to the month and saves the 1st when the day is not known", async () => {
    const onValue = vi.fn();
    const user = userEvent.setup();
    render(<PaymentDate onValue={onValue} />);
    await user.click(screen.getByRole("checkbox", { name: "I don't know the day" }));
    expect(screen.queryByLabelText("Received date")).toBeNull();
    expect(onValue).toHaveBeenLastCalledWith("2026-10-01");
    const form = new FormData(screen.getByRole("form", { name: "payment" }) as HTMLFormElement);
    expect(form.get("settlementDate")).toBe("2026-10-01");
    expect(form.get("dayUnknown")).toBe("1");
    expect(screen.getByText(/Saved on the 1st of the month/)).toBeTruthy();
  });

  it("asks what is not clear only after the box is ticked", async () => {
    const user = userEvent.setup();
    render(<PaymentDate onValue={vi.fn()} />);
    expect(screen.queryByLabelText("What is not clear?")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Not clear, check later" }));
    await user.type(screen.getByLabelText("What is not clear?"), "Paid by owner?");
    const form = new FormData(screen.getByRole("form", { name: "payment" }) as HTMLFormElement);
    expect(form.get("notClear")).toBe("1");
    expect(form.get("notClearNote")).toBe("Paid by owner?");
    expect(form.get("dayUnknown")).toBeNull();
    (screen.getByRole("form", { name: "payment" }) as HTMLFormElement).reset();
    expect((screen.getByLabelText("What is not clear?") as HTMLInputElement).value).toBe("Paid by owner?");
  });
});
