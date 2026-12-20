import {
  describeBounce,
  evaluateChecks,
  extractConflictHunks,
  filesWithConflictMarkers,
  squashCommitTitle,
  taskNumberFromSubject,
  type BounceReason,
  type BounceReport,
} from "@orchestratr/core";
import type { Mirror } from "./mirror";
import type { GitHubConnector, MergeJob, RemoteAccess, RepoClient, WorkerStore } from "./types";

export interface QueueSettings {
  /** How long to wait after pushing before trusting that every CI check has shown up. */
  settleSeconds: number;
  /** How often to look at checks again while they run. */
  pollSeconds: number;
  checksTimeoutMinutes: number;
  /** A job that keeps having to start over (the branch moving, GitHub refusing the merge) is bounced after this many retries. */
  maxAttempts: number;
}

export const DEFAULT_QUEUE_SETTINGS: QueueSettings = { settleSeconds: 20, pollSeconds: 15, checksTimeoutMinutes: 45, maxAttempts: 10 };

export interface QueueDeps {
  store: WorkerStore;
  github: GitHubConnector;
  mirror(projectId: string): Mirror;
  settings: QueueSettings;
  now(): Date;
  log(message: string): void;
}

export type StepResult = "merged" | "bounced" | "waiting" | "retry";

interface JobContext {
  job: MergeJob;
  deps: QueueDeps;
  client: RepoClient;
  mirror: Mirror;
  remote: RemoteAccess;
  mainRef: string;
  branchRef: string;
}

/**
 * One step of one merge queue entry. Each call does as much as it can without waiting, then leaves the
 * entry locked until it is worth looking at again, so one slow CI run never holds up other projects.
 *
 * queued → (bring the branch up to date with main, open the PR) → checking → (checks pass) → merged
 * Anything that needs the owner's attention bounces back to them with a report.
 */
export async function processMergeJob(job: MergeJob, deps: QueueDeps): Promise<StepResult> {
  const client = deps.github.forRepo(job.project.installation_id, job.project.repo);
  const mirror = deps.mirror(job.project.id);
  const remote = await client.remote();
  const context: JobContext = {
    job,
    deps,
    client,
    mirror,
    remote,
    mainRef: `refs/remotes/origin/${job.project.default_branch}`,
    branchRef: `refs/remotes/origin/${job.claim.branch}`,
  };

  await mirror.fetchBranches(remote, [job.project.default_branch, job.claim.branch]);
  const mainSha = await mirror.resolve(context.mainRef);
  const branchSha = await mirror.resolve(context.branchRef);
  if (!mainSha) throw new Error(`${job.project.repo} has no ${job.project.default_branch} branch`);
  if (!branchSha) return bounce(context, "branch_missing", {});

  if (job.attempts > deps.settings.maxAttempts) {
    return bounce(context, "merge_refused", { summary: "The queue tried too many times without landing this task." });
  }

  if (job.state === "checking" && job.head_sha === branchSha && job.base_sha === mainSha && job.pr_number) {
    return pollChecks(context, branchSha);
  }
  return prepare(context, mainSha, branchSha);
}

async function prepare(context: JobContext, mainSha: string, branchSha: string): Promise<StepResult> {
  const { job, deps, mirror, client } = context;
  await deps.store.updateMergeJob(job.id, { state: "rebasing" });

  const merge = await mirror.mergeTree(mainSha, branchSha);
  if (!merge.clean) return bounceConflict(context, mainSha, branchSha, merge.tree, merge.conflictedFiles);

  // Bring the branch up to date by merging main into it, never by rewriting it: the owner's
  // local branch only has to fast-forward, and what CI tests is exactly what lands on main.
  let head = branchSha;
  if (!(await mirror.isAncestor(mainSha, branchSha))) {
    head = await mirror.commitTree(merge.tree, [branchSha, mainSha], `Merge ${job.project.default_branch} into ${job.claim.branch}`);
    if (!(await mirror.pushBranch(context.remote, head, job.claim.branch))) {
      deps.log(`${job.claim.branch}: branch moved while updating, starting over`);
      await deps.store.updateMergeJob(job.id, { state: "queued", locked_until: inSeconds(deps, 2), attempts: job.attempts + 1 });
      return "retry";
    }
  }

  const markers = filesWithConflictMarkers(await mirror.diff(mainSha, head));
  if (markers.length > 0) return bounce(context, "conflict_markers", { files: markers });

  const prNumber =
    job.pr_number ??
    (await client.ensurePullRequest({
      head: job.claim.branch,
      base: job.project.default_branch,
      title: squashCommitTitle(job.task.number, job.task.title, null),
      body: pullRequestBody(job),
    }));

  await deps.store.updateMergeJob(job.id, {
    state: "checking",
    pr_number: prNumber,
    head_sha: head,
    base_sha: mainSha,
    checks_started_at: deps.now().toISOString(),
    locked_until: inSeconds(deps, deps.settings.settleSeconds),
  });
  deps.log(`${job.claim.branch}: up to date with ${job.project.default_branch} at ${head.slice(0, 7)}, PR #${prNumber}, waiting for checks`);
  return "waiting";
}

async function pollChecks(context: JobContext, head: string): Promise<StepResult> {
  const { job, deps, client } = context;
  const started = job.checks_started_at ? new Date(job.checks_started_at).getTime() : deps.now().getTime();
  const elapsedSeconds = (deps.now().getTime() - started) / 1000;
  if (elapsedSeconds < deps.settings.settleSeconds) {
    await deps.store.updateMergeJob(job.id, { locked_until: inSeconds(deps, deps.settings.settleSeconds - elapsedSeconds) });
    return "waiting";
  }

  const verdict = evaluateChecks(await client.listChecks(head), await client.requiredChecks(job.project.default_branch));
  if (verdict.state === "failed") return bounce(context, "checks_failed", { failedChecks: verdict.failed });
  if (verdict.state === "pending") {
    if (elapsedSeconds > deps.settings.checksTimeoutMinutes * 60) return bounce(context, "checks_timeout", { failedChecks: verdict.waitingOn });
    await deps.store.updateMergeJob(job.id, { locked_until: inSeconds(deps, deps.settings.pollSeconds) });
    return "waiting";
  }

  const outcome = await client.mergePullRequest({
    number: job.pr_number!,
    sha: head,
    title: squashCommitTitle(job.task.number, job.task.title, job.pr_number),
  });
  if (!outcome.merged) {
    deps.log(`${job.claim.branch}: GitHub refused the merge (${outcome.message}), trying again`);
    if (job.attempts >= 3 && /not mergeable|review|protected/i.test(outcome.message)) {
      return bounce(context, "merge_refused", { summary: `GitHub refused the merge: ${outcome.message}` });
    }
    await deps.store.updateMergeJob(job.id, { state: "queued", locked_until: inSeconds(deps, deps.settings.pollSeconds), attempts: job.attempts + 1 });
    return "retry";
  }
  await deps.store.finishMerge(job.id, outcome.sha);
  deps.log(`${job.claim.branch}: merged as ${outcome.sha.slice(0, 7)}`);
  return "merged";
}

async function bounceConflict(context: JobContext, mainSha: string, branchSha: string, tree: string, files: string[]): Promise<StepResult> {
  const { mirror, deps, job } = context;
  const hunks: Record<string, string> = {};
  for (const file of files) hunks[file] = extractConflictHunks(await mirror.showFile(tree, file));

  // Who changed these files on main since the branch started: that's the other side of the conflict.
  const base = (await mirror.mergeBase(mainSha, branchSha)) ?? mainSha;
  const commits = await mirror.log(`${base}..${mainSha}`, files, 20);
  const numbers = [...new Set(commits.map((commit) => taskNumberFromSubject(commit.subject)).filter((n): n is number => n !== null && n !== job.task.number))];
  const otherTasks = numbers.length > 0 ? await deps.store.tasksByNumbers(job.project.id, numbers) : [];
  return bounce(context, "conflict", {
    files,
    hunks,
    otherTasks,
    recentCommits: commits.slice(-10).map((commit) => ({ sha: commit.sha.slice(0, 12), subject: commit.subject })),
  });
}

async function bounce(context: JobContext, reason: BounceReason, details: Partial<BounceReport>): Promise<StepResult> {
  const report: BounceReport = {
    reason,
    files: details.files ?? [],
    hunks: details.hunks ?? {},
    otherTasks: details.otherTasks ?? [],
    recentCommits: details.recentCommits ?? [],
    failedChecks: details.failedChecks ?? [],
    summary: "",
  };
  report.summary = details.summary ?? describeBounce(report);
  await context.deps.store.bounceMerge(context.job.id, report);
  context.deps.log(`${context.job.claim.branch}: bounced (${reason})`);
  return "bounced";
}

function inSeconds(deps: QueueDeps, seconds: number): string {
  return new Date(deps.now().getTime() + Math.max(1, Math.ceil(seconds)) * 1000).toISOString();
}

function pullRequestBody(job: MergeJob): string {
  const description = job.task.description.trim();
  return [
    `Task #${job.task.number}: ${job.task.title}`,
    description ? `\n${description}` : "",
    "\n---\nOpened by the Orchestratr merge queue. It lands when every check passes; merging it by hand also works.",
  ].join("");
}
