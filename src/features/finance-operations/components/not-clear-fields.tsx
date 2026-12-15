"use client";

import { useState, type ReactNode } from "react";

import { Input } from "@/components/ui/input";
import { MonthPickerField } from "@/components/ui/month-picker-field";
import { useBusinessDate } from "@/lib/dates/business-date-provider";

/**
 * A date field with an "I don't know the day" choice. Staff then pick only the
 * month; the entry is saved on the 1st of that month and listed as "Not clear"
 * so the real day can be added later. Only the month decides the owner
 * statement, so the books stay right.
 */
export function DayOrMonthField({
  children,
  dateName,
  label,
  onValueChange,
  value,
}: {
  children: ReactNode;
  /** When set, the month's 1st is posted under this name while the day is unknown. */
  dateName?: string;
  label: string;
  onValueChange: (value: string) => void;
  value: string;
}) {
  const { getBusinessMonthValue } = useBusinessDate();
  const [dayUnknown, setDayUnknown] = useState(false);
  const month = /^\d{4}-\d{2}/.test(value) ? value.slice(0, 7) : "";
  return (
    <div className="block space-y-1.5 text-sm">
      <span className="font-medium">{dayUnknown ? `${label} (month only)` : label}</span>
      {dayUnknown ? (
        <>
          <MonthPickerField
            ariaLabel={`${label} month`}
            defaultValue={month || undefined}
            name="entryMonth"
            onValueChange={(nextMonth) => onValueChange(`${nextMonth}-01`)}
            required
          />
          {dateName ? <input name={dateName} type="hidden" value={month ? `${month}-01` : ""} /> : null}
          <input name="dayUnknown" type="hidden" value="1" />
        </>
      ) : children}
      <label className="flex items-center gap-2 text-sm font-normal">
        <input
          checked={dayUnknown}
          onChange={(event) => {
            const unknown = event.target.checked;
            setDayUnknown(unknown);
            if (unknown) onValueChange(`${month || getBusinessMonthValue()}-01`);
          }}
          type="checkbox"
        />
        I don&apos;t know the day
      </label>
      {dayUnknown ? (
        <p className="text-xs text-muted-foreground">
          Saved on the 1st of the month. It will show in &quot;Not clear&quot; so you can add the day later.
        </p>
      ) : null}
    </div>
  );
}

/** "Not clear" tick box with a short optional note about what to check. */
export function NotClearField() {
  const [notClear, setNotClear] = useState(false);
  // Controlled, so the note survives a failed submit that resets the form.
  const [note, setNote] = useState("");
  return (
    <div className="space-y-2 text-sm sm:col-span-2">
      <label className="flex items-center gap-2">
        <input
          checked={notClear}
          name="notClear"
          onChange={(event) => setNotClear(event.target.checked)}
          type="checkbox"
          value="1"
        />
        Not clear, check later
      </label>
      {notClear ? (
        <Input
          aria-label="What is not clear?"
          maxLength={300}
          name="notClearNote"
          onChange={(event) => setNote(event.target.value)}
          placeholder="What is not clear? (optional)"
          value={note}
        />
      ) : null}
    </div>
  );
}
