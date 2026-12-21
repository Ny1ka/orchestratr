import type { Metadata } from "next";
import { Timeline } from "@/components/history/Timeline";
import { getMergeEvents, getProjectSnapshot, getReleases } from "@/lib/data";
import { withGitHubWork } from "@/lib/github-work";
import { buildTimelineView } from "@/lib/history-views";

export const metadata: Metadata = { title: "Timeline" };

export default async function TimelinePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const snapshot = await getProjectSnapshot(slug);
  const [releases, merges] = await Promise.all([getReleases(snapshot.project.id), getMergeEvents(snapshot.project.id)]);
  // A project on GitHub plans with milestones: they're its phases here.
  return <Timeline view={buildTimelineView(snapshot.project, withGitHubWork(snapshot).phases, releases, merges, snapshot.members)} />;
}
