import Link from "next/link";
import { overallProgress, phaseProgress, toPercent, type TaskStatus } from "@orchestratr/core";
import { AvatarStack, PhaseCard, ProgressBar } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { getLiveUserIds, getMembers, getMyRole, getPhasesWithTasks, getProjectBySlug } from "@/lib/data";
import { formatCalendarDate, isPastCalendarDate } from "@/lib/format";

const CLAIM_COMMAND = "orx claim";

export default async function ProjectHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  const [members, { phases, tasks }, liveUserIds, myRole] = await Promise.all([
    getMembers(project.id),
    getPhasesWithTasks(project.id),
    getLiveUserIds(project.id),
    getMyRole(project.id),
  ]);

  const statusesByPhase = new Map<string, TaskStatus[]>();
  for (const task of tasks) {
    if (!task.phase_id) continue;
    const list = statusesByPhase.get(task.phase_id) ?? [];
    list.push(task.status);
    statusesByPhase.set(task.phase_id, list);
  }

  const overall = overallProgress(phases.map((phase) => ({ weight: Number(phase.weight), taskStatuses: statusesByPhase.get(phase.id) ?? [] })));
  const doneCount = tasks.filter((task) => task.status === "done").length;
  const inProgressCount = tasks.filter((task) => task.status === "in_progress" || task.status === "in_review").length;
  const currentPhaseIndex = phases.findIndex((phase) => phase.status === "current");

  const people = members.map((member) => ({
    id: member.user.id,
    displayName: member.user.display_name,
    avatarUrl: member.user.avatar_url,
    live: liveUserIds.has(member.user.id),
    detail: `${member.user.display_name} · ${member.role}`,
  }));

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
        <span className="flex-1" />
        <AvatarStack people={people} />
        {myRole === "owner" ? (
          <Link href={`/p/${project.slug}/settings#invites`} className="orx-btn">
            Invite
          </Link>
        ) : null}
      </header>

      <section className="orx-card orx-hero" aria-label="Overall progress">
        <div>
          <div className="orx-hero__label">Overall progress</div>
          <div className="orx-hero__num">
            {toPercent(overall)}
            <small>%</small>
          </div>
        </div>
        <div>
          <ProgressBar fraction={overall} label="Overall progress" large />
          <div className="orx-hero__summary">
            <span>
              {doneCount} of {tasks.length} tasks done · {inProgressCount} in progress
            </span>
            {currentPhaseIndex >= 0 ? (
              <span className="orx-num">
                Phase {currentPhaseIndex + 1} of {phases.length}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {phases.length > 0 ? (
        <section aria-label="Phases" className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(phases.length, 6)}, minmax(0, 1fr))` }}>
          {phases.map((phase) => {
            const statuses = statusesByPhase.get(phase.id) ?? [];
            const overdue = phase.status !== "done" && phase.target_date !== null && isPastCalendarDate(phase.target_date);
            const dateLabel = phase.target_date
              ? `${phase.status === "done" ? "Done" : "Due"} ${formatCalendarDate(phase.target_date)}`
              : null;
            return (
              <PhaseCard
                key={phase.id}
                name={phase.name}
                status={phase.status}
                fraction={phaseProgress(statuses)}
                doneCount={statuses.filter((status) => status === "done").length}
                taskCount={statuses.length}
                dateLabel={dateLabel}
                overdue={overdue}
              />
            );
          })}
        </section>
      ) : null}

      {tasks.length === 0 ? (
        <section className="orx-card flex items-center justify-between gap-4 p-4">
          <p className="body m-0 text-muted">
            No tasks yet. Run <code className="code text-text">{CLAIM_COMMAND}</code> from your agent to start one.
          </p>
          <CopyButton value={CLAIM_COMMAND} />
        </section>
      ) : null}

      {!project.repo_full_name ? (
        <p className="caption m-0 text-muted">
          No GitHub repo linked yet. Add one in <Link href={`/p/${project.slug}/settings`}>Settings</Link>.
        </p>
      ) : null}
    </div>
  );
}
