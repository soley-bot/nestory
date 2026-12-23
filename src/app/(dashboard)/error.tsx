"use client";

import * as Sentry from "@sentry/nextjs";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect } from "react";
import { ErrorState } from "@/components/ui/error-state";
import { useAutoRetry } from "@/components/ui/use-auto-retry";

export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const isDeploymentSkew = Boolean(
    unstable_isUnrecognizedActionError(error),
  );

  const loadingAgain = useAutoRetry(retry, !isDeploymentSkew);

  useEffect(() => {
    if (isDeploymentSkew) return;

    Sentry.captureException(error, {
      tags: {
        boundary: "dashboard",
        has_digest: error.digest ? "true" : "false",
        has_stack: error.stack ? "true" : "false",
      },
    });
  }, [error, isDeploymentSkew]);

  return (
    <main className="grid min-h-[60vh] place-items-center px-4 py-8 sm:px-6">
      <ErrorState
        className="w-full max-w-xl rounded-md border border-border bg-card"
        message={
          isDeploymentSkew
            ? "This tab is using an older version of Nestory. Reload the current version. If you were saving, check that it saved before you save again."
            : loadingAgain
              ? "The page is loading again by itself. If you were saving, check that it saved before you save again."
              : "This page didn't load. Try again. If you were saving, check that it saved before you save again."
        }
        onRetry={
          isDeploymentSkew ? () => window.history.go(0) : retry
        }
        retryLabel={
          isDeploymentSkew ? "Reload current version" : "Try again"
        }
        title={isDeploymentSkew ? "Nestory was updated" : loadingAgain ? "Loading again…" : "This page didn't load"}
      />
    </main>
  );
}
