import Link from "next/link";
import { ActivityFeed, ClaimRow, PhaseCard, QueueStack, StatCard, SyncPill, VersionTag } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { SetupBanner } from "@/components/setup/SetupBanner";
import { Spotlight } from "@/components/home/Spotlight";
import { TeamCreateBanner } from "@/components/home/TeamCreateBanner";
import type { HomeView } from "@/lib/views";

const CLAIM_COMMAND = "orx claim";

function progressSummary(view: HomeView): string {
  const parts = [view.spotlight.workNoun === "issue" ? `${view.doneCount} of ${view.taskCount} issues closed` : `${view.doneCount} of ${view.taskCount} tasks done`];
  const current = view.currentPhaseIndex >= 0 ? view.phases[view.currentPhaseIndex] : undefined;
  if (current) parts.push(`Phase ${view.currentPhaseIndex + 1} of ${view.phases.length}, ${current.name}`);
  else if (view.inProgressCount > 0) parts.push(`${view.inProgressCount} in progress`);
  return parts.join(" · ");
}

export function ProjectHome({ view, basePath }: { view: HomeView; basePath: string }) {
  const { project } = view;
  return (
    <div className="flex flex-col gap-6">
      <header className="orx-titleblock">
        <div className="min-w-0">
          <div className="orx-titleblock__eyebrow">{view.eyebrow}</div>
          <h1 className="orx-titleblock__name">{project.name}</h1>
        </div>
        <div className="orx-titleblock__aside">
          {project.current_version ? (
            <span aria-label={`Version ${project.current_version}`}>
              <VersionTag variant="latest">{project.current_version}</VersionTag>
            </span>
          ) : (
            <span className="mono-meta text-muted">No releases yet</span>
          )}
          <span aria-live="polite">
            <SyncPill health={view.headerHealth} detail={view.headerDetail ?? undefined} />
          </span>
        </div>
      </header>

      {view.setup && !view.setup.complete ? <SetupBanner progress={view.setup} href={`${basePath}/setup`} /> : null}
      {project.template === "roblox" ? <TeamCreateBanner projectId={project.id} /> : null}

      <div className="home-spotlight-row">
        <Spotlight view={view.spotlight} overall={view.overall} summary={progressSummary(view)} basePath={basePath} />
        <div className="flex min-w-0 flex-col gap-4">
          <QueueStack entry={view.queue} />
          <StatCard
            label="Open overlaps"
            icon="alert"
            value={String(view.overlaps.count)}
            foot={view.overlaps.count > 0 ? [view.overlaps.where, view.overlaps.who].filter(Boolean).join(" · ") : "Nobody is editing the same files."}
          />
        </div>
      </div>

      {view.phases.length === 0 ? (
        <section className="orx-card flex items-center justify-between gap-3 px-4 py-3" aria-label="Phases">
          <p className="caption m-0 text-muted">No phases yet. Phases give the project a shape, like Prototype, Core and Launch.</p>
          {view.canInvite ? (
            <Link href={`${basePath}/settings`} className="orx-btn">
              Add phases
            </Link>
          ) : null}
        </section>
      ) : (
        <section aria-label="Phases" className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(view.phases.length, 6)}, minmax(0, 1fr))` }}>
          {view.phases.map((phase) => (
            <Link
              key={phase.id}
              href={phase.id.startsWith("milestone:") ? `${basePath}/issues?milestone=${phase.id.slice("milestone:".length)}` : `${basePath}/board?phase=${phase.id}`}
              className="no-underline"
              aria-label={`${phase.name}: open its ${phase.id.startsWith("milestone:") ? "issues" : "tasks on the board"}`}
            >
              <PhaseCard
                name={phase.name}
                status={phase.status}
                fraction={phase.fraction}
                doneCount={phase.doneCount}
                taskCount={phase.taskCount}
                dateLabel={phase.dateLabel}
                overdue={phase.overdue}
              />
            </Link>
          ))}
        </section>
      )}

      <div className="grid grid-cols-2 gap-6">
        <section aria-labelledby="in-motion-heading">
          <div className="orx-panel-head">
            <span id="in-motion-heading">In motion</span>
            <span className="orx-num">{view.claims.length}</span>
          </div>
          <div className="orx-card px-4">
            {view.claims.length > 0 ? (
              view.claims.map((claim) => (
                <ClaimRow
                  key={claim.id}
                  person={claim.person}
                  taskTitle={claim.taskTitle}
                  agent={claim.agent}
                  branch={claim.branch}
                  durationLabel={claim.durationLabel}
                  health={claim.health}
                  queueLabel={claim.queueLabel}
                  queueTone={claim.queueTone}
                />
              ))
            ) : (
              <div className="flex items-center justify-between gap-3 py-3">
                <p className="caption m-0 text-muted">
                  No tasks in motion. Run <code className="code text-text">{CLAIM_COMMAND}</code> from your agent to start one.
                </p>
                <CopyButton value={CLAIM_COMMAND} />
              </div>
            )}
          </div>
        </section>

        <section aria-labelledby="activity-heading">
          <div className="orx-panel-head">
            <span id="activity-heading">Recent activity</span>
            <Link href={`${basePath}/timeline`} className="no-underline hover:text-text">
              View timeline
            </Link>
          </div>
          <div className="orx-card px-4 py-1">
            <ActivityFeed items={view.activity} emptyText="Nothing has happened yet. Claims, merges and releases show up here as they happen." />
          </div>
        </section>
      </div>

      {!project.repo_full_name ? (
        <p className="caption m-0 text-muted">
          No repository connected yet. Connect one in the <Link href={`${basePath}/setup`}>setup guide</Link>.
        </p>
      ) : null}
    </div>
  );
}
