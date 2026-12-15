"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/select-control";
import { OTHER_REASON } from "../reason-options";

export const OTHER_REASON_MIN_LENGTH = 8;

/**
 * A reason staff pick from a short list instead of typing. "Other" opens a
 * text box. Writes the final reason into a hidden "reason" field and reports
 * "" until it is complete, so the caller can explain a disabled button.
 */
export function ReasonChoice({ label, onChange, options }: {
  label: string;
  onChange: (reason: string) => void;
  options: readonly string[];
}) {
  const [choice, setChoice] = useState("");
  const [other, setOther] = useState("");
  const otherId = useId();
  const reason = choice === OTHER_REASON
    ? other.trim().length >= OTHER_REASON_MIN_LENGTH ? other.trim() : ""
    : choice;
  return (
    <div className="space-y-3">
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">{label}</span>
        <SelectControl
          ariaLabel={label}
          onValueChange={value => { setChoice(value); onChange(value === OTHER_REASON ? (other.trim().length >= OTHER_REASON_MIN_LENGTH ? other.trim() : "") : value); }}
          options={[...options, OTHER_REASON].map(option => ({ label: option, value: option }))}
          placeholder="Choose a reason"
          value={choice}
        />
      </label>
      {choice === OTHER_REASON ? (
        <div className="space-y-1.5 text-sm">
          <label className="block font-medium" htmlFor={otherId}>Write the reason</label>
          <Input id={otherId} maxLength={500} onChange={event => { setOther(event.target.value); onChange(event.target.value.trim().length >= OTHER_REASON_MIN_LENGTH ? event.target.value.trim() : ""); }} value={other} />
          {other.trim().length < OTHER_REASON_MIN_LENGTH ? <p className="text-xs text-muted-foreground">Write a few words (at least {OTHER_REASON_MIN_LENGTH} letters).</p> : null}
        </div>
      ) : null}
      <input name="reason" type="hidden" value={reason} />
    </div>
  );
}
