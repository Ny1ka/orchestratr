import { parseChartRange } from "@orchestratr/core";
import { ProjectHome } from "@/components/home/ProjectHome";
import { getMergeTimes, getMyRole, getPeopleActivity, getProjectSnapshot, getReleases, getSetupFacts, requireUser } from "@/lib/data";
import { withGitHubWork } from "@/lib/github-work";
import { buildHomeView } from "@/lib/views";

export default async function ProjectHomePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ slug }, { range }] = await Promise.all([params, searchParams]);
  const [user, snapshot] = await Promise.all([requireUser(), getProjectSnapshot(slug)]);
  const projectId = snapshot.project.id;
  const weeks = parseChartRange(range);
  const now = new Date();
  const [myRole, merges, releases, week, setupFacts] = await Promise.all([
    getMyRole(projectId),
    getMergeTimes(projectId, new Date(now.getTime() - (weeks * 7 + 1) * 24 * 60 * 60 * 1000)),
    getReleases(projectId),
    getPeopleActivity(projectId),
    getSetupFacts(snapshot, user.id),
  ]);
  const view = buildHomeView(withGitHubWork(snapshot), myRole, now, {
    merges,
    releases,
    weekEvents: week.recentEvents,
    range: weeks,
    setupFacts,
  });
  return <ProjectHome view={view} basePath={`/p/${slug}`} />;
}
