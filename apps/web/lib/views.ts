import {
  chartAxisDates,
  claimHealth,
  describeArea,
  DEFAULT_CHART_RANGE,
  mergesPerDay,
  setupProgress,
  splitPercent,
  tasksDoneSince,
  weekAgo,
  type ChartDay,
  type ChartRangeWeeks,
  type SetupFacts,
  type SetupProgress,
  describeEvent,
  formatDuration,
  formatRelativeTime,
  isLive,
  CLOSED_ONLY_SCORES,
  overallProgress,
  phaseProgress,
  TASK_STATUS_SCORES,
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
import type { ClaimRow, EventRow, MergeQueueRow, ProjectRow, ProjectSnapshot, SyncReportRow } from "@/lib/types";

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

export interface ChartDayView extends ChartDay {
  /** "Sat, Dec 12" */
  label: string;
}

export interface SpotlightView {
  figure: { whole: string; frac: string; text: string };
  doneThisWeek: number;
  /** What the work is called: GitHub issues, or Orchestratr's own tasks. */
  workNoun: "issue" | "task";
  range: ChartRangeWeeks;
  days: ChartDayView[];
  axis: { date: string; label: string }[];
  totalMerges: number;
}

export interface QueueCardView {
  taskTitle: string;
  taskNumber: number | null;
  position: number;
  branch: string;
  ownerName: string;
  ownerInitials: string;
  /** Rebase, Checks, Merge: how many steps this entry has reached. */
  stepsDone: number;
  status: string;
  bounced: boolean;
  waiting: number;
}

export interface OverlapsView {
  count: number;
  where: string | null;
  who: string | null;
}

/** What the home needs beyond the snapshot: history for the chart, the week's finished work, and setup facts. */
export interface HomeExtras {
  merges: readonly { created_at: string }[];
  releases: readonly { created_at: string; tag: string }[];
  weekEvents: readonly EventRow[];
  range: ChartRangeWeeks;
  setupFacts: SetupFacts | null;
}

export interface HomeView {
  project: ProjectRow;
  eyebrow: string;
  spotlight: SpotlightView;
  queue: QueueCardView | null;
  overlaps: OverlapsView;
  setup: SetupProgress | null;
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

/** What the top bar shows on every project page. */
export function buildShellView(snapshot: ProjectSnapshot, myRole: MemberRole | null, now: Date = new Date()) {
  return {
    people: [...buildPeople(snapshot, now).values()],
    counts: {
      issues: snapshot.project.repo_full_name ? snapshot.issues.filter((issue) => issue.state === "open").length : null,
      board: snapshot.tasks.filter((task) => task.status !== "done").length,
      people: snapshot.members.length,
    },
    canInvite: myRole === "owner",
  };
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

const DAY_LABEL = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const AXIS_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const STARTED_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function buildSpotlight(
  overall: number,
  extras: Pick<HomeExtras, "merges" | "releases" | "weekEvents" | "range">,
  now: Date,
  closedIssues: readonly { closed_at: string | null }[] | null = null,
): SpotlightView {
  const since = weekAgo(now);
  const days = mergesPerDay({ merges: extras.merges, releases: extras.releases, weeks: extras.range, now }).map((day) => ({
    ...day,
    label: DAY_LABEL.format(dateOnly(day.date)),
  }));
  return {
    figure: splitPercent(overall),
    // For a project on GitHub: issues closed in the last seven days.
    doneThisWeek: closedIssues
      ? closedIssues.filter((issue) => issue.closed_at !== null && new Date(issue.closed_at) >= since).length
      : tasksDoneSince(extras.weekEvents, since),
    workNoun: closedIssues ? "issue" : "task",
    range: extras.range,
    days,
    axis: chartAxisDates(days).map((date) => ({ date, label: AXIS_LABEL.format(dateOnly(date)) })),
    totalMerges: days.reduce((sum, day) => sum + day.merges, 0),
  };
}

const QUEUE_STATUS: Record<string, { stepsDone: number; status: string }> = {
  rebasing: { stepsDone: 1, status: "Rebasing onto main" },
  checking: { stepsDone: 2, status: "Rebased · checks running" },
  queued: { stepsDone: 0, status: "Waiting for its turn" },
};

/** The merge queue as one card: the entry being merged now (or next), plus how many wait behind it. A bounce shows only when nothing else is moving. */
export function buildQueueCard(snapshot: ProjectSnapshot, people: Map<string, PersonView>): QueueCardView | null {
  const claims = new Map(snapshot.claims.map((claim) => [claim.id, claim]));
  const tasks = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const latest = [...latestQueueEntryByClaim(snapshot.mergeQueue).values()].filter((entry) => claims.has(entry.claim_id));
  const active = latest
    .filter((entry) => entry.state === "queued" || entry.state === "rebasing" || entry.state === "checking")
    .sort((a, b) => Number(b.state !== "queued") - Number(a.state !== "queued") || a.position - b.position);
  const bounced = latest.filter((entry) => entry.state === "bounced").sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const top = active[0] ?? bounced[0];
  if (!top) return null;
  const claim = claims.get(top.claim_id)!;
  const task = tasks.get(claim.task_id);
  const owner = people.get(claim.user_id) ?? unknownPerson(claim.user_id);
  const isBounced = top.state === "bounced";
  const progress = QUEUE_STATUS[top.state] ?? { stepsDone: 0, status: "" };
  return {
    taskTitle: task?.title ?? claim.branch,
    taskNumber: task?.number ?? null,
    position: top.position,
    branch: claim.branch,
    ownerName: owner.displayName,
    ownerInitials: initialsOf(owner.displayName),
    stepsDone: isBounced ? 3 : progress.stepsDone,
    status: isBounced ? `Bounced to ${firstName(owner.displayName)}` : progress.status,
    bounced: isBounced,
    waiting: Math.max(0, active.length - (isBounced ? 0 : 1)),
  };
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/[\s_-]+/).filter(Boolean);
  return (parts.length >= 2 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

function commonDirectory(files: readonly string[]): string | null {
  if (files.length === 0) return null;
  const split = files.map((file) => file.split("/").slice(0, -1));
  const first = split[0]!;
  let length = first.length;
  for (const parts of split) {
    let index = 0;
    while (index < length && parts[index] === first[index]) index += 1;
    length = index;
  }
  return length > 0 ? first.slice(0, length).join("/") : null;
}

/** Open overlaps: distinct pairs of active claims whose latest sync reported an overlap or conflict, and where the first one is. */
export function buildOverlaps(snapshot: ProjectSnapshot, people: Map<string, PersonView>): OverlapsView {
  const reports = latestReportsByClaim(snapshot.syncReports);
  const claims = new Map(snapshot.claims.map((claim) => [claim.id, claim]));
  const pairs = new Map<string, { claimIds: string[]; where: string | null }>();
  for (const claim of snapshot.claims) {
    const report = reports.get(claim.id);
    if (!report || (report.result !== "overlap" && report.result !== "conflict")) continue;
    const details = report.details_json as { area?: unknown; files?: unknown; overlaps?: unknown; conflicts?: unknown; lease_overlaps?: unknown };
    const others = new Set<string>();
    for (const list of [details.overlaps, details.conflicts, details.lease_overlaps]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const id = (item as { claim_id?: unknown })?.claim_id;
        if (typeof id === "string" && id !== claim.id && claims.has(id)) others.add(id);
      }
    }
    const files = Array.isArray(details.files) ? details.files.filter((file): file is string => typeof file === "string") : [];
    const directory = commonDirectory(files);
    const where = typeof details.area === "string" && details.area ? details.area : directory ? describeArea(`${directory}/**`) : null;
    const partners = others.size > 0 ? [...others] : [""];
    for (const other of partners) {
      const ids = other ? [claim.id, other].sort() : [claim.id];
      const key = ids.join("|");
      if (!pairs.has(key)) pairs.set(key, { claimIds: ids, where });
    }
  }
  const first = pairs.values().next().value as { claimIds: string[]; where: string | null } | undefined;
  if (!first) return { count: 0, where: null, who: null };
  const names = first.claimIds.map((id) => {
    const claim = claims.get(id)!;
    return firstName((people.get(claim.user_id) ?? unknownPerson(claim.user_id)).displayName);
  });
  return { count: pairs.size, where: first.where, who: names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? null) };
}

function eyebrowFor(project: ProjectRow, memberCount: number): string {
  const kind = project.template === "roblox" ? "Roblox game" : "Project";
  const people = `${memberCount} ${memberCount === 1 ? "collaborator" : "collaborators"}`;
  const started = project.created_at ? `started ${STARTED_LABEL.format(new Date(project.created_at))}` : null;
  return [kind, people, started].filter(Boolean).join(" · ");
}

const NO_EXTRAS: HomeExtras = { merges: [], releases: [], weekEvents: [], range: DEFAULT_CHART_RANGE, setupFacts: null };

export function buildHomeView(snapshot: ProjectSnapshot & { fromGitHub?: boolean; claimTitles?: Map<string, string> }, myRole: MemberRole | null, now: Date = new Date(), extras: HomeExtras = NO_EXTRAS): HomeView {
  const { project, phases, tasks } = snapshot;
  // GitHub's rule for GitHub issues (closed out of total); Orchestratr's partial credit for its own tasks.
  const scores = snapshot.fromGitHub ? CLOSED_ONLY_SCORES : TASK_STATUS_SCORES;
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
      fraction: phaseProgress(statuses, scores),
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
      taskTitle: snapshot.claimTitles?.get(claim.task_id) ?? taskById.get(claim.task_id)?.title ?? claim.branch,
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

  const overall = snapshot.fromGitHub
    ? tasks.length > 0
      ? tasks.filter((task) => task.status === "done").length / tasks.length
      : 0
    : overallProgress(phases.map((phase) => ({ weight: Number(phase.weight), taskStatuses: statusesByPhase.get(phase.id) ?? [] })));
  return {
    project,
    eyebrow: eyebrowFor(project, snapshot.members.length),
    spotlight: buildSpotlight(overall, extras, now, snapshot.fromGitHub ? snapshot.issues : null),
    queue: buildQueueCard(snapshot, people),
    overlaps: buildOverlaps(snapshot, people),
    setup: extras.setupFacts && myRole ? setupProgress(myRole, extras.setupFacts) : null,
    people: [...people.values()],
    canInvite: myRole === "owner",
    headerHealth,
    headerDetail,
    overall,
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
