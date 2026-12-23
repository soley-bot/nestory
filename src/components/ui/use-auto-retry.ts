"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const RETRY_DELAYS_MS = [1_000, 4_000];
const RETRY_WINDOW_MS = 60_000;

// Each failed load mounts a new error screen, so the count lives outside it.
const attempts = new Map<string, { count: number; startedAt: number }>();

/**
 * Loads a failed page again up to two times. Most failures come from two
 * people saving at the same moment, or from a busy database, and pass by
 * themselves. Returns true while another try is coming.
 */
export function useAutoRetry(retry: (() => void) | undefined, enabled = true) {
  const path = usePathname() ?? "";
  const latestRetry = useRef(retry);
  useEffect(() => { latestRetry.current = retry; }, [retry]);
  const [delay] = useState(() => {
    if (!enabled || !retry) return null;
    const seen = attempts.get(path);
    const current = seen && Date.now() - seen.startedAt < RETRY_WINDOW_MS ? seen.count : 0;
    return RETRY_DELAYS_MS[current] ?? null;
  });
  const [waiting, setWaiting] = useState(delay !== null);

  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(() => {
      const seen = attempts.get(path);
      attempts.set(path, seen && Date.now() - seen.startedAt < RETRY_WINDOW_MS
        ? { ...seen, count: seen.count + 1 }
        : { count: 1, startedAt: Date.now() });
      latestRetry.current?.();
      setWaiting(false);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, path]);

  return waiting;
}
