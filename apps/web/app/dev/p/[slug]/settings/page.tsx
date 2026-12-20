import { previewPhaseAction } from "@/app/dev/actions";
import { GitHubSection } from "@/components/settings/GitHubSection";
import { PhaseEditor } from "@/components/settings/PhaseEditor";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";

export default function DevSettingsPage() {
  assertDevPreview();
  const snapshot = demoSnapshot();
  const taskCounts: Record<string, number> = {};
  for (const task of snapshot.tasks) if (task.phase_id) taskCounts[task.phase_id] = (taskCounts[task.phase_id] ?? 0) + 1;
  return (
    <div className="flex flex-col gap-7">
      <h1 className="heading m-0">Settings</h1>
      <GitHubSection project={snapshot.project} canEdit configured installHref="#github" result={null} />
      <section className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="phases-heading">
        <h2 id="phases-heading" className="label m-0">
          Phases
        </h2>
        <PhaseEditor
          phases={snapshot.phases}
          taskCounts={taskCounts}
          canEdit
          actions={{ addPhase: previewPhaseAction, updatePhase: previewPhaseAction, reorderPhases: previewPhaseAction, deletePhase: previewPhaseAction }}
        />
      </section>
    </div>
  );
}
