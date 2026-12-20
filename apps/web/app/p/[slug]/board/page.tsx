import type { Metadata } from "next";
import { Board } from "@/components/board/Board";
import { getMyRole, getProjectSnapshot } from "@/lib/data";
import { buildBoardView } from "@/lib/views";
import { moveTask, saveTask } from "./actions";

export const metadata: Metadata = { title: "Board" };

export default async function BoardPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ phase?: string }> }) {
  const [{ slug }, { phase }] = await Promise.all([params, searchParams]);
  const snapshot = await getProjectSnapshot(slug);
  const myRole = await getMyRole(snapshot.project.id);
  const view = buildBoardView(snapshot, myRole, phase ?? null);
  return (
    <Board
      key={view.phaseFilter ?? "all"}
      view={view}
      basePath={`/p/${slug}`}
      moveTask={moveTask.bind(null, slug)}
      saveTask={saveTask.bind(null, slug, snapshot.project.id)}
    />
  );
}
