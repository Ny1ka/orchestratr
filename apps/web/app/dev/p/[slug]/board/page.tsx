import { Board } from "@/components/board/Board";
import { previewMoveTask, previewSaveTask } from "@/app/dev/actions";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";
import { buildBoardView } from "@/lib/views";

export default async function DevBoardPage({ searchParams }: { searchParams: Promise<{ phase?: string }> }) {
  assertDevPreview();
  const { phase } = await searchParams;
  const snapshot = demoSnapshot();
  const view = buildBoardView(snapshot, "owner", phase ?? null);
  return <Board key={view.phaseFilter ?? "all"} view={view} basePath={`/dev/p/${snapshot.project.slug}`} moveTask={previewMoveTask} saveTask={previewSaveTask} />;
}
