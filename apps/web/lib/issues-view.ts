import { formatRelativeTime, ISSUE_COLUMN_LABELS, ISSUE_COLUMNS, type IssueColumn } from "@orchestratr/core";
import { issueColumns } from "@/lib/github-work";
import type { ProjectSnapshot } from "@/lib/types";

/** Closed issues shown in Done; the rest are a click away on GitHub. */
export const DONE_SHOWN = 20;

export interface IssueCardView {
  number: number;
  title: string;
  url: string;
  labels: { name: string; color: string }[];
  assignees: { id: string; displayName: string; avatarUrl: string | null }[];
  milestone: string | null;
  comments: number;
  /** The open pull request that closes it, if any. */
  pull: { number: number; url: string; draft: boolean } | null;
  notPlanned: boolean;
  updatedLabel: string;
}

export interface IssuesView {
  repo: string | null;
  repoUrl: string | null;
  /** Never synced yet: the copy is empty because it hasn't been filled in, not because there are no issues. */
  waiting: boolean;
  syncedLabel: string | null;
  syncNote: string | null;
  openCount: number;
  closedCount: number;
  milestones: { number: number; title: string; open: number; closed: number }[];
  /** The milestone being shown, "none" for issues without one, or null for all. */
  milestoneFilter: number | "none" | null;
  columns: { column: IssueColumn; label: string; total: number; issues: IssueCardView[]; moreUrl: string | null }[];
}

/** Links go only to GitHub pages over https, whatever the copy holds. */
export function safeGitHubUrl(url: string | null | undefined, fallback: string | null): string | null {
  return url && /^https:\/\/github\.com\//.test(url) ? url : fallback;
}

const byUpdated = <T extends { updated_at: string }>(a: T, b: T) => b.updated_at.localeCompare(a.updated_at);

export function buildIssuesView(snapshot: ProjectSnapshot, milestoneFilter: number | "none" | null, now: Date = new Date()): IssuesView {
  const { project } = snapshot;
  const repo = project.repo_full_name;
  const repoUrl = repo ? `https://github.com/${repo}` : null;
  const columnOf = issueColumns(snapshot);
  const milestoneTitles = new Map(snapshot.milestones.map((milestone) => [milestone.number, milestone.title]));
  const openPullFor = new Map<number, { number: number; url: string; draft: boolean }>();
  for (const pull of snapshot.pulls) {
    if (pull.state !== "open") continue;
    const url = safeGitHubUrl(pull.html_url, repoUrl ? `${repoUrl}/pull/${pull.number}` : null) ?? "#";
    for (const number of pull.closes) if (!openPullFor.has(number)) openPullFor.set(number, { number: pull.number, url, draft: pull.draft });
  }

  const shown = snapshot.issues.filter((issue) =>
    milestoneFilter === null ? true : milestoneFilter === "none" ? issue.milestone_number === null : issue.milestone_number === milestoneFilter,
  );
  const card = (issue: ProjectSnapshot["issues"][number]): IssueCardView => ({
    number: issue.number,
    title: issue.title,
    url: safeGitHubUrl(issue.html_url, repoUrl ? `${repoUrl}/issues/${issue.number}` : null) ?? "#",
    labels: issue.labels.slice(0, 3),
    assignees: issue.assignees.map((person) => ({ id: person.login, displayName: person.login, avatarUrl: person.avatar_url })),
    milestone: milestoneFilter === null && issue.milestone_number !== null ? (milestoneTitles.get(issue.milestone_number) ?? null) : null,
    comments: issue.comments,
    pull: issue.state === "open" ? (openPullFor.get(issue.number) ?? null) : null,
    notPlanned: issue.state_reason === "not_planned",
    updatedLabel: formatRelativeTime(new Date(issue.closed_at ?? issue.updated_at), now),
  });

  const columns = ISSUE_COLUMNS.map((column) => {
    const all = shown.filter((issue) => columnOf.get(issue.number) === column);
    const sorted = column === "done" ? [...all].sort((a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? "")) : [...all].sort(byUpdated);
    const visible = column === "done" ? sorted.slice(0, DONE_SHOWN) : sorted;
    const milestoneQuery = typeof milestoneFilter === "number" ? `+milestone:"${encodeURIComponent(milestoneTitles.get(milestoneFilter) ?? "")}"` : "";
    return {
      column,
      label: ISSUE_COLUMN_LABELS[column],
      total: all.length,
      issues: visible.map(card),
      moreUrl: column === "done" && sorted.length > DONE_SHOWN && repoUrl ? `${repoUrl}/issues?q=is:issue+is:closed${milestoneQuery}` : null,
    };
  });

  return {
    repo,
    repoUrl,
    waiting: Boolean(repo) && !project.github_synced_at,
    syncedLabel: project.github_synced_at ? formatRelativeTime(new Date(project.github_synced_at), now) : null,
    syncNote: project.github_sync_note ?? null,
    openCount: snapshot.issues.filter((issue) => issue.state === "open").length,
    closedCount: snapshot.issues.filter((issue) => issue.state === "closed").length,
    milestones: snapshot.milestones
      .filter((milestone) => milestone.state === "open" || snapshot.issues.some((issue) => issue.milestone_number === milestone.number && issue.state === "open"))
      .map((milestone) => ({
        number: milestone.number,
        title: milestone.title,
        open: snapshot.issues.filter((issue) => issue.milestone_number === milestone.number && issue.state === "open").length,
        closed: snapshot.issues.filter((issue) => issue.milestone_number === milestone.number && issue.state === "closed").length,
      })),
    milestoneFilter,
    columns,
  };
}

/** ?milestone=<number> shows one milestone; ?milestone=none the issues without one. */
export function milestoneParam(value: string | undefined): number | "none" | null {
  if (value === "none") return "none";
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}
