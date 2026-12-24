"use client";

import { useId, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";

type ReasonButtonProps = ComponentProps<typeof Button> & {
  /** Why the button cannot be used now, in one plain line. Greys out the button and shows the line under it. */
  reason?: string | false | null;
};

export function ReasonButton({ disabled, reason, ...props }: ReasonButtonProps) {
  const reasonId = useId();
  // The button keeps its place in the tree when the reason comes and goes, so it keeps focus.
  return (
    <span className={reason ? "inline-flex flex-col items-end gap-1" : "contents"}>
      <Button {...props} aria-describedby={reason ? reasonId : props["aria-describedby"]} disabled={disabled || Boolean(reason)} />
      {reason ? (
        <span className="max-w-64 text-right text-xs text-muted-foreground" id={reasonId}>{reason}</span>
      ) : null}
    </span>
  );
}
