import {
  type GitHubIssueRow,
  type GitHubMilestoneRow,
  type IssueColumn,
  issueColumn,
  issuesInReview,
  orderMilestones,
  type TaskStatus,
} from "@orchestratr/core";
import type { PhaseRow, ProjectSnapshot, TaskRow } from "@/lib/types";

// Projects connected to GitHub track their work as GitHub issues and milestones. The views were built on phases and
// tasks, so this turns the GitHub copy into that shape: a milestone is a phase, an issue is a task in the column
// GitHub says it's in. The rest of the views don't need to know where the work came from.

/** Whether the project's work comes from GitHub: connected, and synced at least once. */
export function worksFromGitHub(snapshot: Pick<ProjectSnapshot, "project">): boolean {
  return Boolean(snapshot.project.repo_full_name && snapshot.project.github_synced_at);
}

const COLUMN_STATUS: Record<IssueColumn, TaskStatus> = { todo: "ready", in_progress: "in_progress", in_review: "in_review", done: "done" };

export const milestonePhaseId = (number: number) => `milestone:${number}`;
export const issueTaskId = (number: number) => `issue:${number}`;

/** Each issue's column, from GitHub (and from which issues agents have claimed). */
export function issueColumns(snapshot: Pick<ProjectSnapshot, "issues" | "pulls">, claimedNumbers: ReadonlySet<number> = new Set()): Map<number, IssueColumn> {
  const inReview = issuesInReview(snapshot.pulls);
  return new Map(snapshot.issues.map((issue) => [issue.number, issueColumn(issue, { inReview, claimed: claimedNumbers })]));
}

/** Milestones as phases, in plan order: done when closed (or every issue in it is), the first unfinished one current. */
export function milestonePhases(milestones: readonly GitHubMilestoneRow[], issues: readonly GitHubIssueRow[]): PhaseRow[] {
  let currentChosen = false;
  return orderMilestones(milestones).map((milestone, index) => {
    const mine = issues.filter((issue) => issue.milestone_number === milestone.number);
    const done = milestone.state === "closed" || (mine.length > 0 && mine.every((issue) => issue.state === "closed"));
    const status = done ? "done" : currentChosen ? "upcoming" : "current";
    if (!done) currentChosen = true;
    return {
      id: milestonePhaseId(milestone.number),
      name: milestone.title,
      order: index,
      weight: 1,
      target_date: milestone.due_on ? milestone.due_on.slice(0, 10) : null,
      status,
    };
  });
}

/** The snapshot with GitHub's milestones and issues as its phases and tasks, when the project works from GitHub. */
export function withGitHubWork(snapshot: ProjectSnapshot): ProjectSnapshot & { fromGitHub: boolean; claimTitles: Map<string, string> } {
  // Agents still claim Orchestratr tasks until they claim issues; their claims keep those titles.
  const claimTitles = new Map(snapshot.tasks.map((task) => [task.id, task.title]));
  if (!worksFromGitHub(snapshot)) return { ...snapshot, fromGitHub: false, claimTitles };
  const columns = issueColumns(snapshot);
  const known = new Set(snapshot.milestones.map((milestone) => milestone.number));
  const tasks: TaskRow[] = snapshot.issues.map((issue) => ({
    id: issueTaskId(issue.number),
    number: issue.number,
    title: issue.title,
    description: "",
    status: COLUMN_STATUS[columns.get(issue.number) ?? "todo"],
    order: issue.number,
    phase_id: issue.milestone_number !== null && known.has(issue.milestone_number) ? milestonePhaseId(issue.milestone_number) : null,
    area_ids: [],
    assignee_id: null,
    updated_at: issue.updated_at,
  }));
  return { ...snapshot, phases: milestonePhases(snapshot.milestones, snapshot.issues), tasks, fromGitHub: true, claimTitles };
}
