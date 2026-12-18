"use client";

import { useEffect, useEffectEvent, useTransition } from "react";
import { useRouter } from "next/navigation";

/** Re-read an open report when returning from edits in another tab/window. */
export function ReportAutoRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const refresh = useEffectEvent(() => {
    if (!pending && document.visibilityState === "visible") {
      // Merge new server data while retaining report filters and selections.
      startTransition(() => router.refresh());
    }
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        // Browsers commonly fire visibilitychange and focus together.
        timer = setTimeout(() => refresh(), 150);
      }
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) schedule();
    };
    window.addEventListener("focus", schedule);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", schedule);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, []);

  return null;
}
