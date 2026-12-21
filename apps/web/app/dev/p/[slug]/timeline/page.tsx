import { Timeline } from "@/components/history/Timeline";
import { assertDevPreview } from "@/lib/dev";
import { demoMergeEvents, demoReleases, demoSnapshot } from "@/lib/fixtures";
import { withGitHubWork } from "@/lib/github-work";
import { buildTimelineView } from "@/lib/history-views";

export default function DevTimelinePage() {
  assertDevPreview();
  const now = new Date();
  const snapshot = demoSnapshot(now);
  return <Timeline view={buildTimelineView(snapshot.project, withGitHubWork(snapshot).phases, demoReleases(now), demoMergeEvents(now), snapshot.members, now)} />;
}
