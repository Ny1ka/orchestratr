import { previewAreaAction, previewPhaseAction } from "@/app/dev/actions";
import { AreaEditor } from "@/components/settings/AreaEditor";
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
      <GitHubSection project={snapshot.project} canEdit result={null} repos={{ configured: true, error: false, repos: [{ fullName: "example/blockstrike", defaultBranch: "main", private: true }] }} />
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
      <section className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="areas-heading">
        <h2 id="areas-heading" className="label m-0">
          File areas
        </h2>
        <AreaEditor
          areas={snapshot.areas}
          taskCounts={{}}
          canEdit
          showAssets
          actions={{ addArea: previewAreaAction, addAsset: previewAreaAction, updateArea: previewAreaAction, deleteArea: previewAreaAction }}
        />
      </section>
    </div>
  );
}
