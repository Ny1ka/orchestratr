import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFixture, commitFile, git, timerWith, writeFile, type Fixture, type Person } from "../../../packages/cli/test/fixture";
import { processInboxItem, protectLinkedProjects } from "../src/inbox";
import { Mirror } from "../src/mirror";
import { processMergeJob, type QueueDeps, type StepResult } from "../src/queue";
import { FakeGitHub, PgliteWorkerStore } from "./fakes";

let f: Fixture;
let github: FakeGitHub;
let store: PgliteWorkerStore;
let deps: QueueDeps;
let mirrors: string;
const logs: string[] = [];

beforeEach(async () => {
  f = await createFixture();
  github = new FakeGitHub(f.origin);
  store = new PgliteWorkerStore(f.server);
  mirrors = mkdtempSync(join(tmpdir(), "orx-mirrors-"));
  logs.length = 0;
  deps = {
    store,
    github,
    mirror: (projectId) => new Mirror(join(mirrors, projectId)),
    settings: { settleSeconds: 0, pollSeconds: 0, checksTimeoutMinutes: 45, maxAttempts: 10 },
    now: () => new Date(),
    log: (message) => logs.push(message),
  };
  await f.server.db.query(`update public.projects set repo_full_name = 'demo/blockstrike' where id = $1`, [f.config.projectId]);
  await f.server.db.query(`select public.link_github_installation($1, 77)`, [f.config.projectId]);
});

afterEach(() => {
  f?.cleanup();
  if (mirrors) rmSync(mirrors, { recursive: true, force: true });
});

/** Runs the worker until the queue has nothing left to do right now, skipping the waits between steps. */
async function drain(maxSteps = 12): Promise<StepResult[]> {
  const results: StepResult[] = [];
  for (let step = 0; step < maxSteps; step += 1) {
    await f.server.db.query(`update public.merge_queue set locked_until = null where state in ('queued', 'rebasing', 'checking')`);
    const job = await store.nextMergeJob(300);
    if (!job) break;
    const result = await processMergeJob(job, deps);
    results.push(result);
    if (result === "waiting" && results.filter((entry) => entry === "waiting").length > 4) break;
  }
  return results;
}

async function claimAndCommit(person: Person, task: number, line: number, text: string) {
  const outcome = await person.coordinator.claim(task);
  if (!outcome.ok) throw new Error(outcome.message);
  commitFile(outcome.claim.worktreePath, "src/Round/Timer.lua", timerWith(line, text), `${outcome.claim.branch}: ${text}`);
  return outcome.claim;
}

async function queueEntry(claimId: string) {
  const result = await f.server.db.query<{ state: string; position: number; pr_number: number | null; report_json: Record<string, unknown>; merged_sha: string | null }>(
    `select state, position, pr_number, report_json, merged_sha from public.merge_queue where claim_id = $1 order by created_at desc limit 1`,
    [claimId],
  );
  return result.rows[0]!;
}

const originMain = () => git(f.root, "--git-dir", f.origin, "rev-parse", "refs/heads/main");
const originLog = () => git(f.root, "--git-dir", f.origin, "log", "--format=%s", "main");
const originFile = (path: string) => git(f.root, "--git-dir", f.origin, "show", `main:${path}`);

describe("merge queue", () => {
  it("opens a PR, waits for checks, squash-merges and closes the task", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "local line1 = 'timer'");
    await f.nia.coordinator.done();
    github.defaultChecks = [{ name: "selene", status: "in_progress", conclusion: null }];

    expect(await drain()).toEqual(["waiting", "waiting", "waiting", "waiting", "waiting"]);
    expect(await queueEntry(claim.claimId)).toMatchObject({ state: "checking", pr_number: 1 });
    expect(github.pulls[0]).toMatchObject({ head: "orx/1-round-timer", base: "main", title: "#1 Round timer" });

    github.defaultChecks = [{ name: "selene", status: "completed", conclusion: "success" }];
    expect(await drain()).toEqual(["merged"]);
    expect(originLog().split("\n")[0]).toBe("#1 Round timer (#1)");
    expect(originFile("src/Round/Timer.lua")).toContain("local line1 = 'timer'");
    const entry = await queueEntry(claim.claimId);
    expect(entry).toMatchObject({ state: "merged", merged_sha: originMain() });
    const task = await f.server.db.query<{ status: string }>(`select status from public.tasks where number = 1 and project_id = $1`, [f.config.projectId]);
    expect(task.rows[0]!.status).toBe("done");
    expect(await f.nia.api.activeWork(f.config.projectId)).toEqual([]);
  });

  it("brings a branch that fell behind up to date by merging main into it, without rewriting it", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "local line1 = 'timer'");
    await f.nia.coordinator.done();
    const before = git(f.root, "--git-dir", f.origin, "rev-parse", `refs/heads/${claim.branch}`);
    f.advanceMain("README.md", "# Blockstrike\n\nNow with rounds.\n");

    expect(await drain()).toEqual(["waiting", "merged"]);
    expect(originFile("README.md")).toContain("Now with rounds.");
    expect(originFile("src/Round/Timer.lua")).toContain("'timer'");
    const tip = git(f.root, "--git-dir", f.origin, "rev-parse", `refs/heads/${claim.branch}`);
    expect(git(f.root, "--git-dir", f.origin, "merge-base", "--is-ancestor", before, tip)).toBe("");
    expect(git(f.root, "--git-dir", f.origin, "log", "-1", "--format=%s", tip)).toBe("Merge main into orx/1-round-timer");
  });

  it("lands two tasks one after the other", async () => {
    const nia = await claimAndCommit(f.nia, 1, 1, "local line1 = 'nia'");
    const omar = await claimAndCommit(f.omar, 2, 11, "local line11 = 'omar'");
    await f.nia.coordinator.done();
    await f.omar.coordinator.done();
    expect(await queueEntry(omar.claimId)).toMatchObject({ position: 2 });

    expect(await drain()).toEqual(["waiting", "merged", "waiting", "merged"]);
    expect(originLog().split("\n").slice(0, 2)).toEqual(["#2 Round scoreboard (#2)", "#1 Round timer (#1)"]);
    const timer = originFile("src/Round/Timer.lua");
    expect(timer).toContain("'nia'");
    expect(timer).toContain("'omar'");
    expect((await queueEntry(nia.claimId)).state).toBe("merged");
  });

  it("bounces a real conflict back to its owner with the hunks and the other task's intent", async () => {
    await f.server.db.query(`update public.tasks set description = 'Show the round clock' where number = 2 and project_id = $1`, [f.config.projectId]);
    // Nia started before Omar's change landed and never synced, so only the queue can catch the clash.
    const nia = await claimAndCommit(f.nia, 1, 3, "local line3 = 'nia'");
    await claimAndCommit(f.omar, 2, 3, "local line3 = 'omar'");
    await f.omar.coordinator.done();
    expect(await drain()).toEqual(["waiting", "merged"]);

    git(nia.worktreePath, "push", "--quiet", "origin", `HEAD:refs/heads/${nia.branch}`);
    await f.nia.api.requestMerge(nia.claimId);

    expect(await drain()).toEqual(["bounced"]);
    const entry = await queueEntry(nia.claimId);
    const report = entry.report_json as { reason: string; summary: string; files: string[]; hunks: Record<string, string>; otherTasks: unknown[]; recentCommits: unknown[] };
    expect(report.reason).toBe("conflict");
    expect(report.files).toEqual(["src/Round/Timer.lua"]);
    expect(report.hunks["src/Round/Timer.lua"]).toMatch(/<<<<<<<[\s\S]*'omar'[\s\S]*'nia'[\s\S]*>>>>>>>/);
    expect(report.otherTasks).toEqual([{ number: 2, title: "Round scoreboard", description: "Show the round clock" }]);
    expect(report.recentCommits).toEqual([{ sha: expect.any(String), subject: "#2 Round scoreboard (#1)" }]);
    expect(report.summary).toBe("Conflicts with main in src/Round/Timer.lua, changed by #2 Round scoreboard. Resolve on your branch, then request the merge again.");
    const task = await f.server.db.query<{ status: string }>(`select status from public.tasks where number = 1 and project_id = $1`, [f.config.projectId]);
    expect(task.rows[0]!.status).toBe("in_progress");
    expect(originLog()).not.toContain("Round timer");
  });

  it("bounces failing checks and names them", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "x");
    await f.nia.coordinator.done();
    github.defaultChecks = [
      { name: "selene", status: "completed", conclusion: "failure" },
      { name: "stylua", status: "completed", conclusion: "success" },
    ];
    expect(await drain()).toEqual(["waiting", "bounced"]);
    expect((await queueEntry(claim.claimId)).report_json).toMatchObject({ reason: "checks_failed", failedChecks: ["selene"] });
  });

  it("waits for required checks that haven't reported yet", async () => {
    await claimAndCommit(f.nia, 1, 1, "x");
    await f.nia.coordinator.done();
    github.required = ["build"];
    expect((await drain()).every((result) => result === "waiting")).toBe(true);
    github.defaultChecks = [{ name: "build", status: "completed", conclusion: "success" }];
    expect(await drain()).toEqual(["merged"]);
  });

  it("refuses committed conflict markers", async () => {
    const outcome = await f.nia.coordinator.claim(1);
    if (!outcome.ok) throw new Error(outcome.message);
    commitFile(outcome.claim.worktreePath, "src/Round/Timer.lua", "<<<<<<< HEAD\nlocal a = 1\n=======\nlocal a = 2\n>>>>>>> other\n");
    await f.nia.coordinator.done();
    expect(await drain()).toEqual(["bounced"]);
    expect((await queueEntry(outcome.claim.claimId)).report_json).toMatchObject({ reason: "conflict_markers", files: ["src/Round/Timer.lua"] });
  });

  it("starts over when the owner pushes while checks run", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "first");
    await f.nia.coordinator.done();
    github.defaultChecks = [{ name: "ci", status: "in_progress", conclusion: null }];
    await drain(1);
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(2, "second"));
    git(claim.worktreePath, "push", "--quiet", "origin", `HEAD:refs/heads/${claim.branch}`);
    github.defaultChecks = [{ name: "ci", status: "completed", conclusion: "success" }];
    expect(await drain()).toEqual(["waiting", "merged"]);
    expect(originFile("src/Round/Timer.lua")).toContain("second");
  });

  it("retries when GitHub refuses a merge for a moment", async () => {
    await claimAndCommit(f.nia, 1, 1, "x");
    await f.nia.coordinator.done();
    github.refuseMerges = 1;
    expect(await drain()).toEqual(["waiting", "retry", "waiting", "merged"]);
  });

  it("bounces a branch that is gone from GitHub", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "x");
    await f.nia.coordinator.done();
    git(f.root, "--git-dir", f.origin, "update-ref", "-d", `refs/heads/${claim.branch}`);
    expect(await drain()).toEqual(["bounced"]);
    expect((await queueEntry(claim.claimId)).report_json).toMatchObject({ reason: "branch_missing" });
  });

  it("does nothing for a project that isn't linked to GitHub", async () => {
    await f.server.db.query(`update public.projects set github_installation_id = null where id = $1`, [f.config.projectId]);
    await claimAndCommit(f.nia, 1, 1, "x");
    await f.nia.coordinator.done();
    expect(await drain()).toEqual([]);
  });
});

describe("webhooks", () => {
  async function deliver(event: string, payload: Record<string, unknown>): Promise<void> {
    const id = `${event}-${Math.random()}`;
    await f.server.db.query(`insert into public.github_inbox (delivery_id, event, payload) values ($1, $2, $3)`, [id, event, JSON.stringify(payload)]);
    const item = (await store.nextInboxItem())!;
    await processInboxItem(item, { ...deps, log: deps.log });
    await store.finishInboxItem(item.id, null);
  }

  function tag(name: string): void {
    const seed = join(f.root, "seed");
    git(seed, "fetch", "--quiet", "origin");
    git(seed, "tag", name, "origin/main");
    git(seed, "push", "--quiet", "origin", name);
  }

  it("turns a tag into a release whose changelog lists the merged tasks", async () => {
    await claimAndCommit(f.nia, 1, 1, "a");
    await f.nia.coordinator.done();
    await drain();
    tag("v0.1.0");
    await deliver("push", { ref: "refs/tags/v0.1.0", created: true, deleted: false, repository: { full_name: "demo/blockstrike" } });

    await claimAndCommit(f.omar, 2, 11, "b");
    await f.omar.coordinator.done();
    await drain();
    f.advanceMain("README.md", "docs\n");
    tag("v0.2.0");
    await deliver("push", { ref: "refs/tags/v0.2.0", created: true, deleted: false, repository: { full_name: "Demo/Blockstrike" } });

    const releases = await f.server.db.query<{ tag: string; changelog_md: string; previous_tag: string | null; files_changed: number; task_numbers: number[] }>(
      `select tag, changelog_md, previous_tag, files_changed, task_numbers from public.releases where project_id = $1 order by created_at`,
      [f.config.projectId],
    );
    expect(releases.rows).toEqual([
      { tag: "v0.1.0", changelog_md: "- Round timer (#1)\n- 1 other commit", previous_tag: null, files_changed: 6, task_numbers: [1] },
      { tag: "v0.2.0", changelog_md: "- Round scoreboard (#2)\n- 1 other commit", previous_tag: "v0.1.0", files_changed: 2, task_numbers: [2] },
    ]);
    const project = await f.server.db.query<{ current_version: string }>(`select current_version from public.projects where id = $1`, [f.config.projectId]);
    expect(project.rows[0]!.current_version).toBe("v0.2.0");

    tag("v0.1.5");
    await deliver("push", { ref: "refs/tags/v0.1.5", created: true, deleted: false, repository: { full_name: "demo/blockstrike" } });
    const after = await f.server.db.query<{ current_version: string }>(`select current_version from public.projects where id = $1`, [f.config.projectId]);
    expect(after.rows[0]!.current_version).toBe("v0.2.0");
  });

  it("records a task branch merged on GitHub instead of through the queue", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "x");
    await deliver("pull_request", {
      action: "closed",
      repository: { full_name: "demo/blockstrike" },
      pull_request: { number: 9, merged: true, merge_commit_sha: "abc123", head: { ref: claim.branch }, base: { ref: "main" } },
    });
    expect(await f.nia.api.activeWork(f.config.projectId)).toEqual([]);
    const events = await f.server.db.query<{ payload_json: { outside_queue: boolean } }>(`select payload_json from public.events where type = 'merged'`);
    expect(events.rows[0]!.payload_json.outside_queue).toBe(true);
  });

  it("ignores pull requests that were closed without merging or aren't task branches", async () => {
    const claim = await claimAndCommit(f.nia, 1, 1, "x");
    await deliver("pull_request", { action: "closed", repository: { full_name: "demo/blockstrike" }, pull_request: { number: 9, merged: false, head: { ref: claim.branch }, base: { ref: "main" } } });
    await deliver("pull_request", { action: "closed", repository: { full_name: "demo/blockstrike" }, pull_request: { number: 10, merged: true, merge_commit_sha: "x", head: { ref: "feature/x" }, base: { ref: "main" } } });
    expect(await f.nia.api.activeWork(f.config.projectId)).toHaveLength(1);
  });

  it("unlinks projects when the app is uninstalled", async () => {
    await deliver("installation", { action: "deleted", installation: { id: 77 } });
    const project = await f.server.db.query<{ github_installation_id: string | null }>(`select github_installation_id from public.projects where id = $1`, [f.config.projectId]);
    expect(project.rows[0]!.github_installation_id).toBeNull();
  });
});

describe("branch protection", () => {
  it("protects a newly linked project's default branch once", async () => {
    await protectLinkedProjects(deps);
    const project = await f.server.db.query<{ github_protection: string }>(`select github_protection from public.projects where id = $1`, [f.config.projectId]);
    expect(project.rows[0]!.github_protection).toBe("on");
    github.protection = { state: "failed", note: "should not be asked again" };
    await protectLinkedProjects(deps);
    const again = await f.server.db.query<{ github_protection: string }>(`select github_protection from public.projects where id = $1`, [f.config.projectId]);
    expect(again.rows[0]!.github_protection).toBe("on");
  });

  it("records when the plan doesn't allow it", async () => {
    github.protection = { state: "unavailable", note: "private repositories need a paid plan" };
    await protectLinkedProjects(deps);
    const project = await f.server.db.query<{ github_protection: string; github_protection_note: string }>(
      `select github_protection, github_protection_note from public.projects where id = $1`,
      [f.config.projectId],
    );
    expect(project.rows[0]).toEqual({ github_protection: "unavailable", github_protection_note: "private repositories need a paid plan" });
  });
});

void writeFile;
