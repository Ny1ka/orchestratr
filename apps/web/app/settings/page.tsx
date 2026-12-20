import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AccountSettings } from "@/components/account/AccountSettings";
import { getMyDeletedProjects, getMyGitHubConnections, getMyProjectRoles, requireUser } from "@/lib/data";
import { parseLinkResult } from "@/lib/github-link";
import { canSignInOrx, orxSignedInAs } from "@/lib/orx-signin";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export const metadata: Metadata = { title: "Settings" };

export default async function AccountSettingsPage({ searchParams }: { searchParams: Promise<{ deleted?: string; github?: string | string[] }> }) {
  const user = await requireUser();
  const [projects, deleted, connections, params, cookieStore] = await Promise.all([
    getMyProjectRoles(),
    getMyDeletedProjects(),
    getMyGitHubConnections(),
    searchParams,
    cookies(),
  ]);
  const orxUser = orxSignedInAs();
  return (
    <AccountSettings
      user={user}
      theme={parseTheme(cookieStore.get(THEME_COOKIE)?.value)}
      projects={projects}
      deleted={deleted}
      connections={connections}
      orx={{ state: orxUser === user.id ? "me" : orxUser ? "other" : "none", canSignIn: canSignInOrx() }}
      justDeleted={Boolean(params.deleted)}
      githubResult={parseLinkResult(params.github)}
    />
  );
}
