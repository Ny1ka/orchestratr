import { buildTimelineScale, compareVersionTags, type PhaseStatus } from "@orchestratr/core";
import { formatCalendarDate } from "@/lib/format";
import type { EventRow, MemberRow, PhaseRow, ProjectRow, ReleaseRow } from "@/lib/types";

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The changelog is markdown bullets (`- Title (#N)`); the views show them as a list. */
export function changelogLines(markdown: string): string[] {
  return markdown
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);
}

/** Newest first: by version where both are versions, otherwise by date. */
function sortReleases(releases: readonly ReleaseRow[]): ReleaseRow[] {
  return [...releases].sort((a, b) => compareVersionTags(b.tag, a.tag) || b.created_at.localeCompare(a.created_at));
}

export interface VersionView {
  id: string;
  tag: string;
  latest: boolean;
  dateLabel: string;
  dateTime: string;
  shortSha: string;
  previousTag: string | null;
  changes: string[];
  summary: string;
}

export interface VersionsView {
  project: ProjectRow;
  versions: VersionView[];
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function buildVersionsView(project: ProjectRow, releases: readonly ReleaseRow[]): VersionsView {
  return {
    project,
    versions: sortReleases(releases).map((release) => {
      const parts = [
        release.files_changed === null ? null : `${plural(release.files_changed, "file")} changed`,
        plural(release.task_numbers.length, "task"),
      ].filter((part): part is string => part !== null);
      return {
        id: release.id,
        tag: release.tag,
        latest: release.tag === project.current_version,
        dateLabel: DATE.format(new Date(release.created_at)),
        dateTime: release.created_at,
        shortSha: release.sha.slice(0, 7),
        previousTag: release.previous_tag,
        changes: changelogLines(release.changelog_md),
        summary: parts.join(" · "),
      };
    }),
  };
}

export interface TimelinePhaseView {
  id: string;
  name: string;
  status: PhaseStatus;
  left: number;
  width: number;
  open: boolean;
  dateLabel: string | null;
}

export interface TimelineMarkerView {
  id: string;
  at: number;
  /** Which way the popover opens, so it stays inside the chart near either edge. */
  align: "start" | "center" | "end";
  dateLabel: string;
  dateTime: string;
}

export interface TimelineReleaseView extends TimelineMarkerView {
  tag: string;
  latest: boolean;
  changes: string[];
}

export interface TimelineMergeView extends TimelineMarkerView {
  number: number | null;
  title: string;
  by: string | null;
}

export interface TimelineView {
  project: ProjectRow;
  ticks: { label: string; at: number }[];
  today: number;
  todayLabel: string;
  phases: TimelinePhaseView[];
  releases: TimelineReleaseView[];
  merges: TimelineMergeView[];
}

function alignFor(at: number): TimelineMarkerView["align"] {
  if (at < 18) return "start";
  if (at > 82) return "end";
  return "center";
}

export function buildTimelineView(
  project: ProjectRow,
  phases: readonly PhaseRow[],
  releases: readonly ReleaseRow[],
  mergeEvents: readonly EventRow[],
  members: readonly MemberRow[],
  now: Date = new Date(),
): TimelineView {
  const merges = mergeEvents.filter((event) => event.type === "merged");
  const points = [...releases.map((release) => Date.parse(release.created_at)), ...merges.map((event) => Date.parse(event.created_at))];
  const scale = buildTimelineScale(
    [...phases].sort((a, b) => a.order - b.order).map((phase) => ({ id: phase.id, name: phase.name, status: phase.status, targetDate: phase.target_date })),
    points,
    now.getTime(),
  );
  const targetById = new Map(phases.map((phase) => [phase.id, phase.target_date]));
  const names = new Map(members.map((member) => [member.user.id, member.user.display_name]));
  const marker = (id: string, createdAt: string): TimelineMarkerView => {
    const at = scale.at(Date.parse(createdAt));
    return { id, at, align: alignFor(at), dateLabel: SHORT_DATE.format(new Date(createdAt)), dateTime: createdAt };
  };

  return {
    project,
    ticks: scale.ticks.map(({ label, at }) => ({ label, at })),
    today: scale.today,
    todayLabel: SHORT_DATE.format(now),
    phases: scale.phases.map((phase) => {
      const target = targetById.get(phase.id) ?? null;
      return {
        id: phase.id,
        name: phase.name,
        status: phase.status,
        left: phase.left,
        width: phase.width,
        open: phase.open,
        dateLabel: target ? formatCalendarDate(target) : null,
      };
    }),
    releases: sortReleases(releases)
      .reverse()
      .map((release) => ({
        ...marker(release.id, release.created_at),
        tag: release.tag,
        latest: release.tag === project.current_version,
        changes: changelogLines(release.changelog_md),
      })),
    merges: [...merges]
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((event) => {
        const payload = event.payload_json;
        return {
          ...marker(String(event.id), event.created_at),
          number: typeof payload.task_number === "number" ? payload.task_number : null,
          title: typeof payload.title === "string" ? payload.title : typeof payload.branch === "string" ? payload.branch : "Merge",
          by: event.actor_id ? (names.get(event.actor_id) ?? "Former member") : null,
        };
      }),
  };
}
