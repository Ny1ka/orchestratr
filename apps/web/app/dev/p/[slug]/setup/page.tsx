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
  const done = Number(step ?? "4");
  const facts: SetupFacts = {
    repoNamed: true,
    githubLinked: done >= 4,
    memberCount: done >= 6 ? 3 : 1,
    taskCount: done >= 5 ? 29 : 0,
    anyoneClaimed: done >= 7,
    iClaimed: done >= 7,
  };
  return (
    <SetupGuide
      project={snapshot.project}
      role={role}
      progress={setupProgress(role, facts)}
      basePath={`/dev/p/${snapshot.project.slug}`}
      downloadUrl="https://github.com/example/orchestratr/releases/latest"
    />
  );
}
