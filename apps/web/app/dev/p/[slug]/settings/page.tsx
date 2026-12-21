import { previewAreaAction, previewPhaseAction } from "@/app/dev/actions";
import { AreaEditor } from "@/components/settings/AreaEditor";
import { DeletionBanner } from "@/components/project/DeletionBanner";
import { DeleteProjectSection } from "@/components/settings/DeleteProjectSection";
import { GitHubSection } from "@/components/settings/GitHubSection";
import { LeaveProjectButton } from "@/components/settings/LeaveProjectButton";
import { PhaseEditor } from "@/components/settings/PhaseEditor";
import { SpecImport } from "@/components/spec/SpecImport";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";

/**
 * ?deleting=1 shows the notice while the team decides on deleting the project. ?earlier=1 adds what an older reader
 * made of the spec (one phase from a checklist heading), to read it again.
 */
export default async function DevSettingsPage({ searchParams }: { searchParams: Promise<{ deleting?: string; earlier?: string }> }) {
  assertDevPreview();
  const { deleting, earlier } = await searchParams;
  const snapshot = demoSnapshot();
  const [owner, builder] = snapshot.members;
  const project = deleting
    ? { ...snapshot.project, deletion_requested_at: new Date().toISOString(), deletion_requested_by: owner!.user.id }
    : snapshot.project;
  const taskCounts: Record<string, number> = {};
  for (const task of snapshot.tasks) if (task.phase_id) taskCounts[task.phase_id] = (taskCounts[task.phase_id] ?? 0) + 1;
  return (
    <div className="flex flex-col gap-7">
      {deleting ? <DeletionBanner project={project} members={snapshot.members} approvals={new Set([owner!.user.id])} me={builder!.user.id} /> : null}
      <h1 className="heading m-0">Settings</h1>
      <GitHubSection project={snapshot.project} canEdit result={null} repos={{ configured: true, error: false, repos: [{ fullName: "example/blockstrike", defaultBranch: "main", private: true, shared: false }], appSlug: "orchestratr-app" }} />
      <section id="spec" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="spec-heading">
        <h2 id="spec-heading" className="label m-0">
          Spec
        </h2>
        <SpecImport
          projectId={snapshot.project.id}
          slug={snapshot.project.slug}
          basePath={`/dev/p/${snapshot.project.slug}`}
          repo={null}
          canImport
          spec={{ source: "repo", path: "docs/SPEC.md", imported_at: "2026-12-18T15:00:00Z" }}
          board={{
            phases: [
              ...snapshot.phases.map((phase) => ({ name: phase.name, specKey: null, taskCount: taskCounts[phase.id] ?? 0 })),
              ...(earlier ? [{ name: "First sprint: checklist", specKey: "first-sprint-checklist", taskCount: 3 }] : []),
            ],
            tasks: [
              ...snapshot.tasks.map((task) => ({ title: task.title, specKey: null, status: task.status })),
              ...(earlier
                ? [
                    { title: "Build the test track and car handling", specKey: "build-the-test-track-and-car-handling", status: "ready" as const, phase: "First sprint: checklist", touched: false },
                    { title: "Lap timer, results screen", specKey: "lap-timer-results-screen", status: "backlog" as const, phase: "First sprint: checklist", touched: false },
                    { title: "Tune drift", specKey: "tune-drift", status: "in_progress" as const, phase: "First sprint: checklist", touched: true },
                  ]
                : []),
            ],
          }}
        />
      </section>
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
      <section id="leave" className="settings-section" aria-labelledby="leave-heading">
        <h2 id="leave-heading" className="label m-0">
          Leave project
        </h2>
        <LeaveProjectButton
          projectId={project.id}
          slug={project.slug}
          name={project.name}
          blocker="last-owner"
          others={snapshot.members.slice(1).map((member) => ({ id: member.user.id, name: member.user.display_name }))}
        />
      </section>
      <DeleteProjectSection projectId={project.id} slug={project.slug} name={project.name} othersToAsk={2} pending={Boolean(deleting)} />
    </div>
  );
}
