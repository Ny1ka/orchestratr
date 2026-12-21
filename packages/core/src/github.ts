// GitHub is the source of truth for a project's work: its issues, milestones and pull requests. Orchestratr keeps a
// copy (github_issues, github_milestones, github_pulls) to show progress. These turn GitHub's API objects (from a sync
// or a webhook) into those rows, and decide which column an issue is in.

export interface GitHubUserRef {
  login: string;
  avatar_url: string | null;
}

export interface GitHubLabel {
  name: string;
  color: string;
}

export interface GitHubIssueRow {
  number: number;
  title: string;
  state: "open" | "closed";
  /** completed, not_planned, reopened or null. */
  state_reason: string | null;
  html_url: string;
  author_login: string | null;
  assignees: GitHubUserRef[];
  labels: GitHubLabel[];
  milestone_number: number | null;
  comments: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface GitHubPullRow {
  number: number;
  title: string;
  state: "open" | "closed";
  merged: boolean;
  draft: boolean;
  html_url: string;
  author_login: string | null;
  /** Issues it closes when merged ("Fixes #12"). */
  closes: number[];
  created_at: string;
  updated_at: string;
}

export interface GitHubMilestoneRow {
  number: number;
  title: string;
  description: string;
  state: "open" | "closed";
  due_on: string | null;
  open_issues: number;
  closed_issues: number;
  html_url: string;
  updated_at: string;
}

/** The board's columns, read from GitHub. */
export const ISSUE_COLUMNS = ["todo", "in_progress", "in_review", "done"] as const;
export type IssueColumn = (typeof ISSUE_COLUMNS)[number];
export const ISSUE_COLUMN_LABELS: Record<IssueColumn, string> = { todo: "To do", in_progress: "In progress", in_review: "In review", done: "Done" };

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const textOrNull = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const positive = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null);
const state = (value: unknown): "open" | "closed" => (value === "closed" ? "closed" : "open");
const user = (value: unknown): GitHubUserRef | null => {
  const login = textOrNull(record(value).login);
  return login ? { login, avatar_url: textOrNull(record(value).avatar_url) } : null;
};

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi;

/**
 * The issues a pull request closes, from GitHub's keywords in its title or description ("Fixes #12", "closes
 * owner/repo#3"). References to another repository are left out.
 */
export function closingIssueNumbers(body: string | null | undefined, repoFullName?: string): number[] {
  const found = new Set<number>();
  for (const match of (body ?? "").matchAll(CLOSING)) {
    const repo = match[1];
    if (repo && (!repoFullName || repo.toLowerCase() !== repoFullName.toLowerCase())) continue;
    const number = Number(match[2]);
    if (Number.isInteger(number) && number > 0) found.add(number);
  }
  return [...found].sort((a, b) => a - b);
}

/** An issue from GitHub's API or a webhook. Null for a pull request (the issues API lists both) or anything malformed. */
export function issueFromApi(value: unknown): GitHubIssueRow | null {
  const item = record(value);
  const number = positive(item.number);
  if (!number || item.pull_request !== undefined) return null;
  return {
    number,
    title: text(item.title, `#${number}`).slice(0, 500),
    state: state(item.state),
    state_reason: textOrNull(item.state_reason),
    html_url: text(item.html_url),
    author_login: user(item.user)?.login ?? null,
    assignees: (Array.isArray(item.assignees) ? item.assignees : []).map(user).filter((entry): entry is GitHubUserRef => entry !== null).slice(0, 10),
    labels: (Array.isArray(item.labels) ? item.labels : [])
      .map((label) => ({ name: text(record(label).name), color: text(record(label).color, "888888") }))
      .filter((label) => label.name !== "")
      .slice(0, 20),
    milestone_number: positive(record(item.milestone).number),
    comments: count(item.comments),
    created_at: text(item.created_at),
    updated_at: text(item.updated_at),
    closed_at: textOrNull(item.closed_at),
  };
}

/** A pull request, from the issues API (which lists them too), the pulls API or a pull_request webhook. */
export function pullFromApi(value: unknown, repoFullName?: string): GitHubPullRow | null {
  const item = record(value);
  const number = positive(item.number);
  if (!number) return null;
  const fromIssues = record(item.pull_request);
  const isPull = item.pull_request !== undefined || typeof item.merged === "boolean" || record(item.head).ref !== undefined;
  if (!isPull) return null;
  const title = text(item.title, `#${number}`);
  return {
    number,
    title: title.slice(0, 500),
    state: state(item.state),
    merged: item.merged === true || textOrNull(item.merged_at) !== null || textOrNull(fromIssues.merged_at) !== null,
    draft: item.draft === true,
    html_url: text(item.html_url),
    author_login: user(item.user)?.login ?? null,
    closes: closingIssueNumbers(`${title}\n${text(item.body)}`, repoFullName),
    created_at: text(item.created_at),
    updated_at: text(item.updated_at),
  };
}

export function milestoneFromApi(value: unknown): GitHubMilestoneRow | null {
  const item = record(value);
  const number = positive(item.number);
  if (!number) return null;
  return {
    number,
    title: text(item.title, `Milestone ${number}`).slice(0, 200),
    description: text(item.description).slice(0, 2000),
    state: state(item.state),
    due_on: textOrNull(item.due_on),
    open_issues: count(item.open_issues),
    closed_issues: count(item.closed_issues),
    html_url: text(item.html_url),
    updated_at: text(item.updated_at),
  };
}

/**
 * Where an issue stands, from GitHub alone: closed is Done; an open pull request that closes it is In review; assigned
 * to someone (or claimed by an agent) is In progress; otherwise To do.
 */
export function issueColumn(issue: Pick<GitHubIssueRow, "number" | "state" | "assignees">, context: { inReview: ReadonlySet<number>; claimed: ReadonlySet<number> }): IssueColumn {
  if (issue.state === "closed") return "done";
  if (context.inReview.has(issue.number)) return "in_review";
  if (issue.assignees.length > 0 || context.claimed.has(issue.number)) return "in_progress";
  return "todo";
}

/** The issues an open pull request would close. */
export function issuesInReview(pulls: readonly Pick<GitHubPullRow, "state" | "closes">[]): Set<number> {
  return new Set(pulls.filter((pull) => pull.state === "open").flatMap((pull) => pull.closes));
}

/** Milestones in plan order: by due date (undated last), then as they were made. */
export function orderMilestones<T extends Pick<GitHubMilestoneRow, "number" | "due_on">>(milestones: readonly T[]): T[] {
  return [...milestones].sort((a, b) => {
    if (a.due_on && b.due_on && a.due_on !== b.due_on) return a.due_on.localeCompare(b.due_on);
    if (a.due_on && !b.due_on) return -1;
    if (!a.due_on && b.due_on) return 1;
    return a.number - b.number;
  });
}
