import {
  claimHealth,
  describeEvent,
  formatDuration,
  formatRelativeTime,
  isLive,
  overallProgress,
  phaseProgress,
  sortClaims,
  worstHealth,
  type ActivitySegment,
  type ActivityTone,
  type AgentKind,
  type ClaimHealth,
  type MemberRole,
  type PhaseStatus,
  type TaskStatus,
} from "@orchestratr/core";
import { formatCalendarDate, isPastCalendarDate } from "@/lib/format";
import type { ClaimRow, MergeQueueRow, ProjectRow, ProjectSnapshot, SyncReportRow } from "@/lib/types";

export interface PersonView {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  live: boolean;
  detail: string;
}

export interface PhaseView {
  id: string;
  name: string;
  status: PhaseStatus;
  fraction: number;
  doneCount: number;
  taskCount: number;
  dateLabel: string | null;
  overdue: boolean;
}

export interface ClaimView {
  id: string;
  taskId: string;
  taskTitle: string;
  person: PersonView;
  agent: AgentKind;
  branch: string;
  durationLabel: string;
  health: ClaimHealth;
  queueLabel: string | null;
  queueTone: "review" | "conflict";
}

export interface ActivityView {
  id: number;
  tone: ActivityTone;
  segments: ActivitySegment[];
  timeLabel: string;
  dateTime: string;
}

export interface HomeView {
  project: ProjectRow;
  people: PersonView[];
  canInvite: boolean;
  headerHealth: ClaimHealth;
  headerDetail: string | null;
  overall: number;
  doneCount: number;
  inProgressCount: number;
  taskCount: number;
  currentPhaseIndex: number;
  phases: PhaseView[];
  claims: ClaimView[];
  activity: ActivityView[];
}

export interface BoardTaskView {
  id: string;
  number: number;
  title: string;
  description: string;
  status: TaskStatus;
  order: number;
  phaseId: string | null;
  phaseName: string | null;
  areaIds: string[];
  areaNames: string[];
  assigneeId: string | null;
  assigneeName: string | null;
  updatedAt: string;
  claim: {
    branch: string;
    agent: AgentKind;
    ownerName: string;
    durationLabel: string;
    health: ClaimHealth;
    files: string[];
  } | null;
}

export interface BoardView {
  project: ProjectRow;
  canEdit: boolean;
  phases: { id: string; name: string; status: PhaseStatus }[];
  areas: { id: string; name: string }[];
  members: { id: string; displayName: string }[];
  tasks: BoardTaskView[];
  phaseFilter: string | null;
}

const HOME_ACTIVITY_LIMIT = 8;

export function latestReportsByClaim(reports: readonly SyncReportRow[]): Map<string, SyncReportRow> {
  const latest = new Map<string, SyncReportRow>();
  for (const report of reports) {
    const current = latest.get(report.claim_id);
    if (!current || report.created_at > current.created_at) latest.set(report.claim_id, report);
  }
  return latest;
}

export function healthOf(claim: ClaimRow, reports: Map<string, SyncReportRow>, now: Date): ClaimHealth {
  return claimHealth(reports.get(claim.id)?.result ?? null, new Date(claim.last_heartbeat), now);
}

function buildPeople(snapshot: ProjectSnapshot, now: Date): Map<string, PersonView> {
  const liveUserIds = new Set(snapshot.claims.filter((claim) => isLive(new Date(claim.last_heartbeat), now)).map((claim) => claim.user_id));
  const claimsByUser = new Map(snapshot.claims.map((claim) => [claim.user_id, claim]));
  const taskTitles = new Map(snapshot.tasks.map((task) => [task.id, task.title]));
  return new Map(
    snapshot.members.map((member) => {
      const claim = claimsByUser.get(member.user.id);
      const claimText = claim ? ` · on ${taskTitles.get(claim.task_id) ?? claim.branch}` : "";
      return [
        member.user.id,
        {
          id: member.user.id,
          displayName: member.user.display_name,
          avatarUrl: member.user.avatar_url,
          live: liveUserIds.has(member.user.id),
          detail: `${member.user.display_name} · ${member.role}${claimText}`,
        },
      ];
    }),
  );
}

export function latestQueueEntryByClaim(entries: readonly MergeQueueRow[]): Map<string, MergeQueueRow> {
  const latest = new Map<string, MergeQueueRow>();
  for (const entry of entries) {
    const seen = latest.get(entry.claim_id);
    if (!seen || entry.updated_at > seen.updated_at) latest.set(entry.claim_id, entry);
  }
  return latest;
}

/** What a claim row says about its place in the merge queue. A bounce stays until the claim is queued again. */
export function queueLabelFor(entry: MergeQueueRow | undefined): { queueLabel: string | null; queueTone: "review" | "conflict" } {
  switch (entry?.state) {
    case "queued":
      return { queueLabel: `Queue #${entry.position}`, queueTone: "review" };
    case "rebasing":
    case "checking":
      return { queueLabel: "Checks running", queueTone: "review" };
    case "bounced":
      return { queueLabel: "Bounced", queueTone: "conflict" };
    default:
      return { queueLabel: null, queueTone: "review" };
  }
}

function unknownPerson(userId: string): PersonView {
  return { id: userId, displayName: "Former member", avatarUrl: null, live: false, detail: "Former member" };
}

export function buildHomeView(snapshot: ProjectSnapshot, myRole: MemberRole | null, now: Date = new Date()): HomeView {
  const { project, phases, tasks } = snapshot;
  const people = buildPeople(snapshot, now);
  const reports = latestReportsByClaim(snapshot.syncReports);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const queueByClaim = latestQueueEntryByClaim(snapshot.mergeQueue);

  const statusesByPhase = new Map<string, TaskStatus[]>();
  for (const task of tasks) {
    if (!task.phase_id) continue;
    const list = statusesByPhase.get(task.phase_id) ?? [];
    list.push(task.status);
    statusesByPhase.set(task.phase_id, list);
  }

  const phaseViews: PhaseView[] = phases.map((phase) => {
    const statuses = statusesByPhase.get(phase.id) ?? [];
    return {
      id: phase.id,
      name: phase.name,
      status: phase.status,
      fraction: phaseProgress(statuses),
      doneCount: statuses.filter((status) => status === "done").length,
      taskCount: statuses.length,
      dateLabel: phase.target_date ? formatCalendarDate(phase.target_date) : null,
      overdue: phase.status !== "done" && phase.target_date !== null && isPastCalendarDate(phase.target_date, now),
    };
  });

  const claimViews = sortClaims(
    snapshot.claims.map((claim) => ({
      id: claim.id,
      taskId: claim.task_id,
      taskTitle: taskById.get(claim.task_id)?.title ?? claim.branch,
      person: people.get(claim.user_id) ?? unknownPerson(claim.user_id),
      agent: claim.agent,
      branch: claim.branch,
      startedAt: new Date(claim.started_at),
      durationLabel: formatDuration(now.getTime() - new Date(claim.started_at).getTime()),
      health: healthOf(claim, reports, now),
      ...queueLabelFor(queueByClaim.get(claim.id)),
    })),
  ).map(({ startedAt: _startedAt, ...claim }) => claim);

  const headerHealth = worstHealth(claimViews.map((claim) => claim.health));
  const worstClaim = snapshot.claims.find((claim) => healthOf(claim, reports, now) === headerHealth);
  const worstFiles = worstClaim ? (reports.get(worstClaim.id)?.details_json.files ?? []) : [];
  const headerDetail =
    (headerHealth === "overlap" || headerHealth === "conflict") && worstFiles.length > 0
      ? `${worstFiles.length} ${worstFiles.length === 1 ? "file" : "files"}`
      : null;

  const activity = [...snapshot.events]
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    .slice(0, HOME_ACTIVITY_LIMIT)
    .map((event) => {
      const line = describeEvent({
        type: event.type,
        actorName: event.actor_id ? (people.get(event.actor_id)?.displayName ?? null) : null,
        payload: event.payload_json,
      });
      return {
        id: event.id,
        tone: line.tone,
        segments: line.segments,
        timeLabel: formatRelativeTime(new Date(event.created_at), now),
        dateTime: event.created_at,
      };
    });

  return {
    project,
    people: [...people.values()],
    canInvite: myRole === "owner",
    headerHealth,
    headerDetail,
    overall: overallProgress(phases.map((phase) => ({ weight: Number(phase.weight), taskStatuses: statusesByPhase.get(phase.id) ?? [] }))),
    doneCount: tasks.filter((task) => task.status === "done").length,
    inProgressCount: tasks.filter((task) => task.status === "in_progress" || task.status === "in_review").length,
    taskCount: tasks.length,
    currentPhaseIndex: phases.findIndex((phase) => phase.status === "current"),
    phases: phaseViews,
    claims: claimViews,
    activity,
  };
}

export function buildBoardView(
  snapshot: ProjectSnapshot,
  myRole: MemberRole | null,
  phaseFilter: string | null,
  now: Date = new Date(),
): BoardView {
  const reports = latestReportsByClaim(snapshot.syncReports);
  const phaseNames = new Map(snapshot.phases.map((phase) => [phase.id, phase.name]));
  const areaNames = new Map(snapshot.areas.map((area) => [area.id, area.name]));
  const memberNames = new Map(snapshot.members.map((member) => [member.user.id, member.user.display_name]));
  const claimByTask = new Map(snapshot.claims.map((claim) => [claim.task_id, claim]));
  const validFilter = phaseFilter && phaseNames.has(phaseFilter) ? phaseFilter : null;

  const tasks = snapshot.tasks
    .filter((task) => !validFilter || task.phase_id === validFilter)
    .map((task): BoardTaskView => {
      const claim = claimByTask.get(task.id);
      return {
        id: task.id,
        number: task.number,
        title: task.title,
        description: task.description,
        status: task.status,
        order: task.order,
        phaseId: task.phase_id,
        phaseName: task.phase_id ? (phaseNames.get(task.phase_id) ?? null) : null,
        areaIds: task.area_ids,
        areaNames: task.area_ids.map((id) => areaNames.get(id)).filter((name): name is string => Boolean(name)),
        assigneeId: task.assignee_id,
        assigneeName: task.assignee_id ? (memberNames.get(task.assignee_id) ?? null) : null,
        updatedAt: task.updated_at,
        claim: claim
          ? {
              branch: claim.branch,
              agent: claim.agent,
              ownerName: memberNames.get(claim.user_id) ?? "Former member",
              durationLabel: formatDuration(now.getTime() - new Date(claim.started_at).getTime()),
              health: healthOf(claim, reports, now),
              files: reports.get(claim.id)?.details_json.files ?? [],
            }
          : null,
      };
    })
    .sort((a, b) => a.order - b.order || a.number - b.number);

  return {
    project: snapshot.project,
    canEdit: myRole === "owner" || myRole === "builder",
    phases: snapshot.phases.map((phase) => ({ id: phase.id, name: phase.name, status: phase.status })),
    areas: snapshot.areas.map((area) => ({ id: area.id, name: area.name })),
    members: snapshot.members.map((member) => ({ id: member.user.id, displayName: member.user.display_name })),
    tasks,
    phaseFilter: validFilter,
  };
}
