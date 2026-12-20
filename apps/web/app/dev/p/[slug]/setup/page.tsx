import { setupProgress, type SetupFacts, type SetupRole } from "@orchestratr/core";
import { SetupGuide } from "@/components/setup/SetupGuide";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";

/** ?role=builder previews a teammate's guide; ?step=n shows an owner part way through. */
export default async function DevSetupPage({ searchParams }: { searchParams: Promise<{ role?: string; step?: string }> }) {
  assertDevPreview();
  const { role: roleParam, step } = await searchParams;
  const snapshot = demoSnapshot();
  const role: SetupRole = roleParam === "builder" || roleParam === "viewer" ? roleParam : "owner";
  const done = Number(step ?? "2");
  const facts: SetupFacts = {
    repoNamed: true,
    githubLinked: done >= 2,
    repoSetUp: done >= 2,
    boardSeen: done >= 3,
    invitesSeen: done >= 4,
    agentsReady: done >= 5,
    iClaimed: done >= 5,
  };
  return (
    <SetupGuide
      project={done >= 2 ? snapshot.project : { ...snapshot.project, repo_full_name: null, github_installation_id: null, repo_setup_at: null }}
      role={role}
      progress={setupProgress(role, facts)}
      basePath={`/dev/p/${snapshot.project.slug}`}
      repos={{ configured: true, error: false, repos: [{ fullName: "ny1ka/skyrun", defaultBranch: "main", private: true, shared: false }, { fullName: "sam/coop-game", defaultBranch: "main", private: true, shared: true }], appSlug: "orchestratr-app" }}
      orx={{ signedIn: done >= 5, canSignIn: true }}
      githubResult={null}
      specState={{
        spec: done >= 3 ? { source: "repo", path: "docs/SPEC.md", imported_at: "2026-12-18T15:00:00Z" } : null,
        board: done >= 3
          ? { phases: snapshot.phases.map((phase) => ({ name: phase.name, specKey: null, taskCount: snapshot.tasks.filter((task) => task.phase_id === phase.id).length })), tasks: snapshot.tasks.map((task) => ({ title: task.title, specKey: null, status: task.status })) }
          : { phases: snapshot.phases.map((phase) => ({ name: phase.name, specKey: null, taskCount: 0 })), tasks: [] },
      }}
    />
  );
}
