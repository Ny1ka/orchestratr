import type { Metadata } from "next";
import { IssuesBoard } from "@/components/issues/IssuesBoard";
import { SeenMarker } from "@/components/setup/SeenMarker";
import { getMyRole, getMySetupMarks, getProjectSnapshot } from "@/lib/data";
import { buildIssuesView, milestoneParam } from "@/lib/issues-view";

export const metadata: Metadata = { title: "Issues" };

export default async function IssuesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ milestone?: string }> }) {
  const [{ slug }, { milestone }] = await Promise.all([params, searchParams]);
  const snapshot = await getProjectSnapshot(slug);
  const [myRole, marks] = await Promise.all([getMyRole(snapshot.project.id), getMySetupMarks(snapshot.project.id)]);
  return (
    <>
      {/* The setup guide's "look at the board" step: for a project on GitHub, its issues are the board. */}
      {myRole && myRole !== "viewer" ? <SeenMarker projectId={snapshot.project.id} slug={slug} which="board" already={marks.has("board")} /> : null}
      <IssuesBoard view={buildIssuesView(snapshot, milestoneParam(milestone))} projectId={snapshot.project.id} slug={slug} basePath={`/p/${slug}`} />
    </>
  );
}
