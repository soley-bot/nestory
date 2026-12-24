import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { requireWorkspaceContext } from "@/lib/auth/context";
import { readNoPermissionArea } from "@/lib/auth/no-permission";
import { WORKSPACE_ENTRY_PATH } from "@/lib/auth/workspace-entry";

type NoPermissionPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function NoPermissionPage({ searchParams }: NoPermissionPageProps) {
  await requireWorkspaceContext();
  const area = readNoPermissionArea((await searchParams)?.area);

  return (
    <>
      <PageHeader help={false} title="You can't open this page" />
      <div className="workspace-gutter-x max-w-xl space-y-4 text-sm leading-6">
        <p>
          {area ? `Your login does not include this part of ${area}.` : "Your login does not include this page."}
          {" "}An admin can add it in Settings, then Access.
        </p>
        <Button asChild>
          <Link href={WORKSPACE_ENTRY_PATH}>Go to my first page</Link>
        </Button>
      </div>
    </>
  );
}

export const metadata: Metadata = { title: "You can't open this page" };
