import { IssuesBoard } from "@/components/issues/IssuesBoard";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";
import { buildIssuesView, milestoneParam } from "@/lib/issues-view";

/** ?state=waiting shows a project connected but not synced yet; ?state=unlinked one with no repository. */
export default async function DevIssuesPage({ searchParams }: { searchParams: Promise<{ milestone?: string; state?: string }> }) {
  assertDevPreview();
  const { milestone, state } = await searchParams;
  const demo = demoSnapshot();
  const snapshot =
    state === "waiting"
      ? { ...demo, project: { ...demo.project, github_synced_at: null }, issues: [], pulls: [], milestones: [] }
      : state === "unlinked"
        ? { ...demo, project: { ...demo.project, repo_full_name: null } }
        : demo;
  return <IssuesBoard view={buildIssuesView(snapshot, milestoneParam(milestone))} projectId={snapshot.project.id} slug={snapshot.project.slug} basePath={`/dev/p/${snapshot.project.slug}`} />;
}
