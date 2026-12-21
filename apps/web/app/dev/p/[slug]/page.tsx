import { parseChartRange } from "@orchestratr/core";
import { ProjectHome } from "@/components/home/ProjectHome";
import { assertDevPreview } from "@/lib/dev";
import { demoChartMerges, demoChartReleases, demoPeopleActivity, demoSetupFacts, demoSnapshot } from "@/lib/fixtures";
import { withGitHubWork } from "@/lib/github-work";
import { buildHomeView } from "@/lib/views";

/** ?setup=partial previews the home before setup is finished. */
export default async function DevProjectHomePage({ searchParams }: { searchParams: Promise<{ range?: string; setup?: string }> }) {
  assertDevPreview();
  const { range, setup } = await searchParams;
  const now = new Date();
  const snapshot = demoSnapshot(now);
  const facts = setup === "partial" ? { ...demoSetupFacts(), githubLinked: false, boardSeen: false, invitesSeen: false, agentsReady: false, iClaimed: false } : demoSetupFacts();
  const view = buildHomeView(withGitHubWork(snapshot), "owner", now, {
    merges: demoChartMerges(now),
    releases: demoChartReleases(now),
    weekEvents: demoPeopleActivity(now).recentEvents,
    range: parseChartRange(range),
    setupFacts: facts,
  });
  return <ProjectHome view={view} basePath={`/dev/p/${snapshot.project.slug}`} />;
}
