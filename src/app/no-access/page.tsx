import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signOutAction } from "@/features/auth/actions";
import { AuthPageShell } from "@/features/auth/components/auth-page-shell";
import { requireUser } from "@/lib/auth/context";
import { WORKSPACE_ENTRY_PATH } from "@/lib/auth/workspace-entry";

/**
 * For an account with no membership at all, or a membership that could not be
 * read. A member who only lacks one page goes to /no-permission instead.
 *
 * `reason` is a presentation hint only and never grants access.
 */
type NoAccessPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function NoAccessPage({ searchParams }: NoAccessPageProps) {
  await requireUser();
  const params = (await searchParams) ?? {};
  const reason = Array.isArray(params.reason) ? params.reason[0] : params.reason;

  if (reason === "busy") {
    return (
      <AuthPageShell
        description="The system was busy and could not load your workspace."
        title="Please try again"
      >
        <div className="space-y-4">
          <p className="text-sm leading-6 text-muted-foreground">
            Your access has not changed. Wait a minute, then open your workspace again.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              className="inline-flex h-9 items-center rounded-md border border-primary bg-primary px-3 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              href={WORKSPACE_ENTRY_PATH}
            >
              Try again
            </Link>
          </div>
        </div>
      </AuthPageShell>
    );
  }

  // Old links and open tabs: a member who lacks one page now stays inside the app.
  if (reason === "capability") redirect("/no-permission");

  return (
    <AuthPageShell
      description="This account is signed in, but it is not linked to this app."
      title="No app access"
    >
      <div className="space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">
          An admin must add this email first, in Settings, then Access. Or sign in with another email.
        </p>
        <div className="flex flex-wrap gap-2">
          <form action={signOutAction}>
            <button
              className="inline-flex h-9 items-center rounded-md border border-primary bg-primary px-3 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              type="submit"
            >
              Use another account
            </button>
          </form>
          <Link
            className="inline-flex h-9 items-center rounded-md px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            href="/"
          >
            Return home
          </Link>
        </div>
      </div>
    </AuthPageShell>
  );
}

export const metadata: Metadata = { title: "No app access" };
