import { AGENT_KINDS, formatDuration, isLive, MEMBER_ROLE_LABELS, type AgentKind, type ClaimHealth, type MemberRole } from "@orchestratr/core";
import type { PeopleActivity, ProjectRow, ProjectSnapshot } from "@/lib/types";
import { healthOf, latestQueueEntryByClaim, latestReportsByClaim, queueLabelFor } from "@/lib/views";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface PersonClaimView {
  id: string;
  number: number | null;
  title: string;
  branch: string;
  agent: AgentKind;
  durationLabel: string;
  health: ClaimHealth;
  queueLabel: string | null;
  queueTone: "review" | "conflict";
}

export interface PersonCardView {
  id: string;
  displayName: string;
  login: string | null;
  avatarUrl: string | null;
  role: MemberRole;
  roleLabel: string;
  live: boolean;
  claims: PersonClaimView[];
  doneThisWeek: number;
  agents: AgentKind[];
}

export interface PeopleView {
  project: ProjectRow;
  canInvite: boolean;
  people: PersonCardView[];
}

const ROLE_ORDER: Record<MemberRole, number> = { owner: 0, builder: 1, viewer: 2 };

/** Tasks a person finished in the last week: merged through the queue, or moved to Done by hand. Each task counts once. */
function doneThisWeekByUser(events: PeopleActivity["recentEvents"], now: Date): Map<string, number> {
  const tasksByUser = new Map<string, Set<string>>();
  for (const event of events) {
    if (!event.actor_id || now.getTime() - Date.parse(event.created_at) > WEEK_MS) continue;
    const payload = event.payload_json;
    const finished = event.type === "merged" || (event.type === "task_moved" && payload.to === "done");
    if (!finished) continue;
    const key = String(payload.task_id ?? payload.task_number ?? event.id);
    const set = tasksByUser.get(event.actor_id) ?? new Set<string>();
    set.add(key);
    tasksByUser.set(event.actor_id, set);
  }
  return new Map([...tasksByUser].map(([userId, tasks]) => [userId, tasks.size]));
}

export function buildPeopleView(snapshot: ProjectSnapshot, activity: PeopleActivity, myRole: MemberRole | null, now: Date = new Date()): PeopleView {
  const reports = latestReportsByClaim(snapshot.syncReports);
  const queue = latestQueueEntryByClaim(snapshot.mergeQueue);
  const tasks = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const done = doneThisWeekByUser(activity.recentEvents, now);
  const agentsByUser = new Map<string, Set<AgentKind>>();
  for (const { user_id, agent } of [...activity.agentHistory, ...snapshot.claims]) {
    const set = agentsByUser.get(user_id) ?? new Set<AgentKind>();
    set.add(agent);
    agentsByUser.set(user_id, set);
  }

  const people = snapshot.members.map((member): PersonCardView => {
    const claims = snapshot.claims
      .filter((claim) => claim.user_id === member.user.id)
      .sort((a, b) => a.started_at.localeCompare(b.started_at))
      .map((claim) => {
        const task = tasks.get(claim.task_id);
        return {
          id: claim.id,
          number: task?.number ?? null,
          title: task?.title ?? claim.branch,
          branch: claim.branch,
          agent: claim.agent,
          durationLabel: formatDuration(now.getTime() - Date.parse(claim.started_at)),
          health: healthOf(claim, reports, now),
          ...queueLabelFor(queue.get(claim.id)),
        };
      });
    const used = agentsByUser.get(member.user.id) ?? new Set<AgentKind>();
    return {
      id: member.user.id,
      displayName: member.user.display_name,
      login: member.user.github_login,
      avatarUrl: member.user.avatar_url,
      role: member.role,
      roleLabel: MEMBER_ROLE_LABELS[member.role],
      live: snapshot.claims.some((claim) => claim.user_id === member.user.id && isLive(new Date(claim.last_heartbeat), now)),
      claims,
      doneThisWeek: done.get(member.user.id) ?? 0,
      agents: AGENT_KINDS.filter((agent) => used.has(agent)),
    };
  });

  people.sort(
    (a, b) =>
      Number(b.live) - Number(a.live) ||
      b.claims.length - a.claims.length ||
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      a.displayName.localeCompare(b.displayName),
  );
  return { project: snapshot.project, canInvite: myRole === "owner", people };
}
