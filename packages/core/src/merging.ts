/** The squash commit title the merge queue writes; `taskNumberFromSubject` reads it back. */
export function squashCommitTitle(taskNumber: number, title: string, prNumber: number | null): string {
  return `#${taskNumber} ${title}${prNumber ? ` (#${prNumber})` : ""}`;
}

/** Task number from a commit subject written by the queue ("#42 Bomb timer (#61)") or a task branch merge. */
export function taskNumberFromSubject(subject: string): number | null {
  const leading = /^#(\d+)\s/.exec(subject);
  if (leading) return Number(leading[1]);
  const branch = /\borx\/(\d+)-/.exec(subject);
  return branch ? Number(branch[1]) : null;
}

export interface ChangelogTask {
  number: number;
  title: string;
}

/** Markdown changelog from the tasks merged between two tags, oldest first, one line each. */
export function buildChangelog(tasks: readonly ChangelogTask[], otherCommits = 0): string {
  const seen = new Set<number>();
  const lines: string[] = [];
  for (const task of tasks) {
    if (seen.has(task.number)) continue;
    seen.add(task.number);
    lines.push(`- ${task.title} (#${task.number})`);
  }
  if (otherCommits > 0) lines.push(`- ${otherCommits} other ${otherCommits === 1 ? "commit" : "commits"}`);
  return lines.length > 0 ? lines.join("\n") : "- No task changes";
}

/** Tags that look like versions: v1.2.3, 1.2, v2.0.0-beta.1. */
export function parseVersionTag(tag: string): { parts: number[]; prerelease: string | null } | null {
  const match = /^v?(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z.-]+))?$/.exec(tag);
  if (!match) return null;
  return { parts: match[1]!.split(".").map(Number), prerelease: match[2] ?? null };
}

/** Semver-style ordering; tags that aren't versions sort before every version. */
export function compareVersionTags(a: string, b: string): number {
  const left = parseVersionTag(a);
  const right = parseVersionTag(b);
  if (!left || !right) return left ? 1 : right ? -1 : a.localeCompare(b);
  for (let index = 0; index < Math.max(left.parts.length, right.parts.length); index += 1) {
    const difference = (left.parts[index] ?? 0) - (right.parts[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  return left.prerelease.localeCompare(right.prerelease, undefined, { numeric: true });
}

/** Files whose added lines carry git conflict markers, from `git diff --unified=0` output. */
export function filesWithConflictMarkers(diff: string): string[] {
  const files = new Set<string>();
  let current: string | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      current = line.slice(4).replace(/^b\//, "");
      continue;
    }
    if (current && /^\+(<{7} |>{7} |<{7}$|>{7}$)/.test(line)) files.add(current);
  }
  return [...files];
}

export type CheckConclusion = "success" | "failure" | "neutral" | "cancelled" | "skipped" | "timed_out" | "action_required" | "stale" | null;

export interface CheckState {
  name: string;
  /** queued, in_progress, completed (check runs) or pending (commit statuses). */
  status: "queued" | "in_progress" | "completed" | "pending" | "waiting" | "requested";
  conclusion: CheckConclusion;
}

export type ChecksVerdict = { state: "pending"; waitingOn: string[] } | { state: "passed" } | { state: "failed"; failed: string[] };

const PASSING: ReadonlySet<CheckConclusion> = new Set(["success", "neutral", "skipped"]);

/** Every check on the head commit must finish and pass; required names must appear at all. */
export function evaluateChecks(checks: readonly CheckState[], required: readonly string[] = []): ChecksVerdict {
  const failed = checks.filter((check) => check.status === "completed" && !PASSING.has(check.conclusion)).map((check) => check.name);
  if (failed.length > 0) return { state: "failed", failed };
  const waitingOn = [
    ...checks.filter((check) => check.status !== "completed").map((check) => check.name),
    ...required.filter((name) => !checks.some((check) => check.name === name)),
  ];
  if (waitingOn.length > 0) return { state: "pending", waitingOn: [...new Set(waitingOn)] };
  return { state: "passed" };
}

export type BounceReason = "conflict" | "conflict_markers" | "checks_failed" | "checks_timeout" | "merge_refused" | "branch_missing";

export interface BounceReport {
  reason: BounceReason;
  summary: string;
  files: string[];
  hunks: Record<string, string>;
  /** The tasks already on main that touched the same files, so the agent knows what it is reconciling with. */
  otherTasks: { number: number; title: string; description: string }[];
  recentCommits: { sha: string; subject: string }[];
  failedChecks: string[];
}

export function describeBounce(report: Pick<BounceReport, "reason" | "files" | "failedChecks" | "otherTasks">): string {
  const files = report.files.slice(0, 5).join(", ") + (report.files.length > 5 ? ` and ${report.files.length - 5} more` : "");
  const others = report.otherTasks.map((task) => `#${task.number} ${task.title}`).join(", ");
  switch (report.reason) {
    case "conflict":
      return `Conflicts with main in ${files}${others ? `, changed by ${others}` : ""}. Resolve on your branch, then request the merge again.`;
    case "conflict_markers":
      return `Conflict markers were committed in ${files}. Remove them, then request the merge again.`;
    case "checks_failed":
      return `Checks failed: ${report.failedChecks.join(", ")}. Fix them on your branch, then request the merge again.`;
    case "checks_timeout":
      return "Checks did not finish in time. Look at the pull request's checks, then request the merge again.";
    case "merge_refused":
      return "GitHub refused the merge. Look at the pull request, then request the merge again.";
    case "branch_missing":
      return "The task branch is not on GitHub. Push it (orx sync), then request the merge again.";
  }
}
