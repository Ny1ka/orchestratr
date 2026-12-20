import type { Metadata } from "next";
import { setupProgress } from "@orchestratr/core";
import { SetupGuide } from "@/components/setup/SetupGuide";
import { getMyRole, getProjectSnapshot, getSetupFacts, requireUser } from "@/lib/data";
import { listMyRepos } from "@/lib/github-actions";
import { parseLinkResult } from "@/lib/github-link";
import { canSignInOrx, orxSignedInAs } from "@/lib/orx-signin";

export const metadata: Metadata = { title: "Setup" };

export default async function SetupPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ github?: string | string[] }>;
}) {
  const [{ slug }, { github }] = await Promise.all([params, searchParams]);
  const [user, snapshot] = await Promise.all([requireUser(), getProjectSnapshot(slug)]);
  const [role, facts] = await Promise.all([getMyRole(snapshot.project.id), getSetupFacts(snapshot, user.id)]);
  const myRole = role ?? "viewer";
  const needsRepo = myRole === "owner" && !(facts.githubLinked && facts.repoNamed);
  const repos = needsRepo ? await listMyRepos() : null;
  const orx = { signedIn: orxSignedInAs() === user.id, canSignIn: canSignInOrx() };
  return (
    <SetupGuide
      project={snapshot.project}
      role={myRole}
      progress={setupProgress(myRole, facts)}
      basePath={`/p/${slug}`}
      repos={repos}
      orx={orx}
      githubResult={parseLinkResult(github)}
    />
  );
}
