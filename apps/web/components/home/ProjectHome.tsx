import Link from "next/link";
import { PROGRESS_RULE_TEXT, toPercent } from "@orchestratr/core";
import { ActivityFeed, AvatarStack, ClaimRow, PhaseCard, ProgressBar, SyncPill } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { TeamCreateBanner } from "@/components/home/TeamCreateBanner";
import type { HomeView } from "@/lib/views";

const CLAIM_COMMAND = "orx claim";

export function ProjectHome({ view, basePath }: { view: HomeView; basePath: string }) {
  const { project } = view;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center gap-3">
        <h1 className="heading m-0">{project.name}</h1>
        {project.current_version ? (
          <span className="metric-lg text-signal-text" aria-label={`Version ${project.current_version}`}>
            {project.current_version}
          </span>
        ) : (
          <span className="mono-meta text-muted">No releases yet</span>
        )}
        <span aria-live="polite">
          <SyncPill health={view.headerHealth} detail={view.headerDetail ?? undefined} />
        </span>
        <span className="flex-1" />
        <AvatarStack people={view.people} />
        {view.canInvite ? (
          <Link href={`${basePath}/settings#invites`} className="orx-btn">
            Invite
          </Link>
        ) : null}
      </header>

      {project.template === "roblox" ? <TeamCreateBanner projectId={project.id} /> : null}

      <section className="orx-card orx-hero" aria-label="Overall progress" title={PROGRESS_RULE_TEXT}>
        <div>
          <div className="orx-hero__label">Overall progress</div>
          <div className="orx-hero__num">
            {toPercent(view.overall)}
            <small>%</small>
          </div>
        </div>
        <div>
          <ProgressBar fraction={view.overall} label="Overall progress" large />
          <div className="orx-hero__summary">
            <span>
              {view.doneCount} of {view.taskCount} tasks done · {view.inProgressCount} in progress
            </span>
            {view.currentPhaseIndex >= 0 ? (
              <span className="orx-num">
                Phase {view.currentPhaseIndex + 1} of {view.phases.length}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {view.phases.length === 0 ? (
        <section className="orx-card flex items-center justify-between gap-3 px-4 py-3" aria-label="Phases">
          <p className="caption m-0 text-muted">No phases yet. Phases give the project a shape, like Prototype, Core and Launch.</p>
          {view.canInvite ? (
            <Link href={`${basePath}/settings`} className="orx-btn">
              Add phases
            </Link>
          ) : null}
        </section>
      ) : null}

      {view.phases.length > 0 ? (
        <section aria-label="Phases" className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(view.phases.length, 6)}, minmax(0, 1fr))` }}>
          {view.phases.map((phase) => (
            <Link key={phase.id} href={`${basePath}/board?phase=${phase.id}`} className="no-underline" aria-label={`${phase.name}: open on the board`}>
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
      ) : null}

      <div className="grid grid-cols-2 gap-6">
        <section aria-labelledby="in-motion-heading">
          <div className="orx-column__head mb-2">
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
                  Nobody is working on a task. Run <code className="code text-text">{CLAIM_COMMAND}</code> from your agent to start one.
                </p>
                <CopyButton value={CLAIM_COMMAND} />
              </div>
            )}
          </div>
        </section>

        <section aria-labelledby="activity-heading">
          <div className="orx-column__head mb-2">
            <span id="activity-heading">Recent activity</span>
            <Link href={`${basePath}/timeline`}>View timeline</Link>
          </div>
          <div className="orx-card px-4 py-1">
            <ActivityFeed items={view.activity} emptyText="Nothing has happened yet. Claims, merges and releases show up here as they happen." />
          </div>
        </section>
      </div>

      {!project.repo_full_name ? (
        <p className="caption m-0 text-muted">
          No GitHub repo linked yet. Add one in <Link href={`${basePath}/settings`}>Settings</Link>.
        </p>
      ) : null}
    </div>
  );
}
