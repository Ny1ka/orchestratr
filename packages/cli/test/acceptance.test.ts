/**
 * The v1 acceptance scenario, end to end: two people, a project made from the Roblox template, an invite, `orx init` on both
 * clones, overlap warnings within five seconds, a merge, a conflict the second person resolves, a second merge through the
 * queue, a tag that becomes a release, and the two guards on the default branch.
 *
 * Everything real except GitHub, which is a bare repository plus FakeGitHub, and Supabase, which is PGlite with the migrations.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { extractContracts, generateInviteToken, hashInviteToken, PROJECT_TEMPLATES, templateScaffold } from "@orchestratr/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Mirror } from "../../../apps/worker/src/mirror";
import { processInboxItem, protectLinkedProjects } from "../../../apps/worker/src/inbox";
import { processMergeJob, type QueueDeps } from "../../../apps/worker/src/queue";
import { FakeGitHub, PgliteWorkerStore } from "../../../apps/worker/test/fakes";
import { createAuthUser, createTestDatabase } from "../../../supabase/tests/harness";
import { findRepo, readProjectConfig, readState, writeProjectConfig, type ProjectConfig, type Repo } from "../src/config";
import { preCommitHook } from "../src/hooks";
import { setUpRepo } from "../src/init";
import { runMcpServer, type RunningMcp } from "../src/mcp";
import { git, writeFile } from "./fixture";
import { TestServer } from "./pglite-api";

const ANA = "33333333-0000-4000-8000-000000000001";
const BEN = "33333333-0000-4000-8000-000000000002";
const REMOTES = "src/ReplicatedStorage/Shared/Remotes.luau";
const PROTECTED = "GH006: Protected branch update failed for refs/heads/main.";

let db: PGlite;
let server: TestServer;
let root: string;
let origin: string;
let projectId: string;
let github: FakeGitHub;
let store: PgliteWorkerStore;
let deps: QueueDeps;
const open: { client: Client; running: RunningMcp }[] = [];

beforeAll(async () => {
  db = await createTestDatabase();
  await createAuthUser(db, ANA, "ana");
  await createAuthUser(db, BEN, "ben");
  server = new TestServer(db);
  root = mkdtempSync(join(tmpdir(), "orx-acceptance-"));
  origin = join(root, "origin.git");
  // The GitHub repository the host just made: one commit with a README.
  git(root, "init", "--quiet", "--bare", "-b", "main", origin);
  const first = join(root, "first");
  git(root, "clone", "--quiet", origin, first);
  writeFile(first, "README.md", "# Skyrun\n");
  git(first, "add", ".");
  git(first, "commit", "--quiet", "-m", "Initial commit");
  git(first, "push", "--quiet", "origin", "main");

  github = new FakeGitHub(origin);
  store = new PgliteWorkerStore(server);
  const mirrors = join(root, "mirrors");
  deps = {
    store,
    github,
    mirror: (id) => new Mirror(join(mirrors, id)),
    settings: { settleSeconds: 0, pollSeconds: 0, checksTimeoutMinutes: 45, maxAttempts: 10 },
    now: () => new Date(),
    log: () => undefined,
  };
}, 60_000);

afterAll(async () => {
  for (const { client, running } of open.splice(0)) {
    await client.close();
    await running.close();
  }
  if (root) rmSync(root, { recursive: true, force: true });
  await db?.close();
});

async function runQueue(): Promise<void> {
  for (let step = 0; step < 10; step += 1) {
    await db.query(`update public.merge_queue set locked_until = null where state in ('queued', 'rebasing', 'checking')`);
    const job = await store.nextMergeJob(300);
    if (!job) return;
    await processMergeJob(job, deps);
  }
}

async function deliver(event: string, payload: Record<string, unknown>): Promise<void> {
  await db.query(`insert into public.github_inbox (delivery_id, event, payload) values ($1, $2, $3)`, [`${event}-${Math.random()}`, event, JSON.stringify(payload)]);
  const item = (await store.nextInboxItem())!;
  await processInboxItem(item, deps);
  await store.finishInboxItem(item.id, null);
}

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Condition not met within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function agent(repo: Repo, userId: string, clientName: string) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const config = readProjectConfig(repo)!;
  const running = await runMcpServer({ repo, config, api: server.apiFor(userId), version: "test" }, serverTransport);
  await running.watching;
  const client = new Client({ name: clientName, version: "1.0.0" });
  const notifications: string[] = [];
  client.setNotificationHandler(LoggingMessageNotificationSchema, (notification) => {
    notifications.push(String(notification.params.data));
  });
  await client.connect(clientTransport);
  open.push({ client, running });
  return {
    notifications,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      const text = result.content.map((part) => part.text).join("\n");
      if (result.isError) throw new Error(`${name}: ${text}`);
      return text;
    },
  };
}

/** What `orx init` does on a clone: link the project (when .orx/project.json isn't committed yet), then write the setup. */
async function orxInit(dir: string, userId: string, slug: string): Promise<Repo> {
  const repo = await findRepo(dir);
  if (!readProjectConfig(repo)) {
    const [project] = await server.apiFor(userId).findProjects(slug);
    if (!project) throw new Error(`no project ${slug}`);
    const config: ProjectConfig = {
      version: 1,
      projectId: project.id,
      slug: project.slug,
      name: project.name,
      supabaseUrl: "http://127.0.0.1:54321",
      publishableKey: "sb_publishable_test",
      defaultBranch: project.defaultBranch,
      remote: "origin",
      template: project.template,
    };
    writeProjectConfig(repo, config);
  }
  const config = readProjectConfig(repo)!;
  await setUpRepo(repo, { projectName: config.name, slug: config.slug, defaultBranch: config.defaultBranch, template: config.template });
  return repo;
}

/** The starter Remotes.luau with one more RemoteEvent after PlayerReady, the way an agent would add it. */
function remotesAdding(current: string, ...names: string[]): string {
  const anchor = "\tplayerReady.Parent = folder\n";
  const added = names.map((name) => {
    const local = name[0]!.toLowerCase() + name.slice(1);
    return `\n\tlocal ${local} = Instance.new("RemoteEvent")\n\t${local}.Name = "${name}"\n\t${local}.Parent = folder\n`;
  });
  expect(current).toContain(anchor);
  return current.replace(anchor, anchor + added.join(""));
}

/** A tool's JSON result, after any warnings the server put in front of it. */
function resultJson<T>(text: string): T {
  const start = text.startsWith("{") ? 0 : text.indexOf("\n{") + 1;
  return JSON.parse(text.slice(start)) as T;
}

function commitAll(dir: string, message: string): void {
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "--no-verify", "-m", message);
}

function onMain(path: string): string {
  return git(root, "--git-dir", origin, "show", `main:${path}`);
}

describe("v1 acceptance: two people, one Roblox project", () => {
  let anaRepo: Repo;
  let benRepo: Repo;
  let starterRemotes: string;

  it("Ana creates the project from the Roblox template and Ben joins through an invite link", async () => {
    const template = PROJECT_TEMPLATES.roblox;
    const created = await server.run(ANA, (d) =>
      d.query<{ id: string; slug: string }>(`select id, slug from public.create_project($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`, [
        "Skyrun",
        "skyrun",
        "demo/skyrun",
        "main",
        "roblox",
        JSON.stringify(template.phases),
        JSON.stringify(template.areas),
      ]),
    );
    projectId = created.rows[0]!.id;
    expect(created.rows[0]!.slug).toBe("skyrun");

    const areas = await server.run(ANA, (d) => d.query<{ id: string; name: string; exclusive: boolean }>(`select id, name, exclusive from public.areas where project_id = $1 order by name`, [projectId]));
    expect(areas.rows.map((area) => [area.name, area.exclusive])).toEqual([
      ["Assets", true],
      ["Client", false],
      ["Server", false],
      ["Shared", false],
      ["UI", false],
    ]);
    const shared = areas.rows.find((area) => area.name === "Shared")!.id;
    for (const title of ["Round start remote", "Score remote"]) {
      await server.run(ANA, (d) => d.query(`insert into public.tasks (project_id, title, status, area_ids) values ($1, $2, 'ready', $3::uuid[])`, [projectId, title, [shared]]));
    }

    // The invite link carries a token; only its hash is stored.
    const token = generateInviteToken();
    const tokenHash = await hashInviteToken(token);
    await server.run(ANA, (d) =>
      d.query(`insert into public.invites (project_id, token_hash, role, expires_at, max_uses, created_by) values ($1, $2, 'builder', now() + interval '7 days', 1, $3)`, [
        projectId,
        tokenHash,
        ANA,
      ]),
    );
    const stored = await db.query<{ token_hash: string }>(`select token_hash from public.invites where project_id = $1`, [projectId]);
    expect(stored.rows[0]!.token_hash).not.toContain(token);
    const joined = await server.run(BEN, (d) => d.query<{ slug: string }>(`select public.accept_invite($1) as slug`, [token]));
    expect(joined.rows[0]!.slug).toBe("skyrun");
    const roles = await db.query<{ user_id: string; role: string }>(`select user_id, role from public.memberships where project_id = $1 order by role`, [projectId]);
    expect(roles.rows).toEqual([
      { user_id: ANA, role: "owner" },
      { user_id: BEN, role: "builder" },
    ]);

    // The host installs the GitHub App; the worker then turns on branch protection.
    await db.query(`select public.link_github_installation($1, 77)`, [projectId]);
    await protectLinkedProjects(deps);
    const project = await db.query<{ github_protection: string }>(`select github_protection from public.projects where id = $1`, [projectId]);
    expect(project.rows[0]!.github_protection).toBe("on");
  });

  it("orx init writes the Roblox starter files; Ana lands them on main; Ben's init changes nothing", async () => {
    const anaDir = join(root, "ana");
    git(root, "clone", "--quiet", origin, anaDir);
    anaRepo = await orxInit(anaDir, ANA, "skyrun");
    const scaffold = templateScaffold("roblox", { projectName: "Skyrun", slug: "skyrun", defaultBranch: "main" });
    for (const file of scaffold.files) expect(readFileSync(join(anaDir, file.path), "utf8")).toBe(file.content);
    expect(readFileSync(join(anaDir, ".gitignore"), "utf8")).toContain("Packages/");

    // The pre-commit hook lets exactly the setup and starter files onto main.
    git(anaDir, "add", "-A");
    expect((await preCommitHook(anaRepo)).block).toBe(false);
    git(anaDir, "commit", "--quiet", "--no-verify", "-m", "Set up Orchestratr and the Roblox starter files");
    git(anaDir, "push", "--quiet", "origin", "main");
    // From here the bare origin refuses pushes to main, as GitHub does once protection is on. (The real worker protects
    // the branch right after linking; the order is swapped here only so the setup commit needs no pull request.)
    writeFileSync(
      join(origin, "hooks", "pre-receive"),
      `#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then echo "${PROTECTED}" >&2; exit 1; fi\ndone\n`,
    );
    chmodSync(join(origin, "hooks", "pre-receive"), 0o755);
    starterRemotes = onMain(REMOTES);
    expect(extractContracts(REMOTES, starterRemotes).remotes.map((remote) => remote.name)).toEqual(["PlayerReady"]);

    const benDir = join(root, "ben");
    git(root, "clone", "--quiet", origin, benDir);
    benRepo = await orxInit(benDir, BEN, "skyrun");
    expect(git(benDir, "status", "--porcelain")).toBe("");
    expect(readProjectConfig(benRepo)!.projectId).toBe(projectId);
  });

  it("runs the whole scenario: overlap, merge, conflict, resolve, merge, release, guards", async () => {
    const ana = await agent(anaRepo, ANA, "claude-code");
    const ben = await agent(benRepo, BEN, "codex-mcp-client");
    github.required = ["checks"];
    github.defaultChecks = [{ name: "checks", status: "completed", conclusion: "success" }];

    const context = resultJson<{ project: { name: string; template: string } }>(await ana.call("get_project_context"));
    expect(context.project).toMatchObject({ name: "Skyrun", template: "roblox" });

    // Both claim tasks in Shared: Ben's result warns him, and Ana's agent is told unprompted within five seconds.
    expect(await ana.call("claim_task", { task: 1 })).toContain("Claimed #1");
    const started = Date.now();
    expect(await ben.call("claim_task", { task: 2 })).toContain("⚠ Overlap with ana in Shared");
    await waitFor(() => ana.notifications.some((text) => text.includes("Overlap with ben in Shared")), 5_000);
    expect(Date.now() - started).toBeLessThan(5_000);

    // Each adds a remote in the same spot of Remotes.luau.
    const anaClaim = Object.values(readState(anaRepo).claims)[0]!;
    const benClaim = Object.values(readState(benRepo).claims)[0]!;
    writeFile(anaClaim.worktreePath, REMOTES, remotesAdding(starterRemotes, "RoundStarted"));
    commitAll(anaClaim.worktreePath, "Add RoundStarted");
    writeFile(benClaim.worktreePath, REMOTES, remotesAdding(starterRemotes, "ScoreChanged"));
    commitAll(benClaim.worktreePath, "Add ScoreChanged");

    // Ana merges first.
    expect(await ana.call("request_merge")).toContain("queued for merge at position 1");
    await runQueue();
    expect(git(root, "--git-dir", origin, "log", "-1", "--format=%s", "main")).toBe("#1 Round start remote (#1)");
    await waitFor(() => ana.notifications.some((text) => text.includes('#1 "Round start remote" is merged into main')));

    // Ben hears main moved and now conflicts; his own check says so too, and names the contract Ana changed.
    await waitFor(() => ben.notifications.some((text) => text.startsWith("main moved: #1")));
    expect(ben.notifications.find((text) => text.startsWith("main moved: #1"))).toContain("Conflict in 1 file with main");
    const check = resultJson<{ result: string }>(await ben.call("check_conflicts"));
    expect(check.result).toBe("conflict");

    // Ben resolves it: both remotes stay.
    const worktree = benClaim.worktreePath;
    git(worktree, "fetch", "--quiet", "origin");
    expect(() => git(worktree, "merge", "--quiet", "origin/main")).toThrow();
    writeFile(worktree, REMOTES, remotesAdding(starterRemotes, "RoundStarted", "ScoreChanged"));
    commitAll(worktree, "Merge main: keep RoundStarted and ScoreChanged");
    expect(resultJson<{ result: string }>(await ben.call("check_conflicts")).result).toBe("clean");

    // Ben merges through the queue.
    expect(await ben.call("request_merge")).toContain("queued for merge at position 1");
    await runQueue();
    await waitFor(() => ben.notifications.some((text) => text.includes('#2 "Score remote" is merged into main')));
    expect(git(root, "--git-dir", origin, "log", "-2", "--format=%s", "main").split("\n")).toEqual(["#2 Score remote (#2)", "#1 Round start remote (#1)"]);

    // main has no conflict markers, and its remotes are the union.
    expect(() => git(root, "--git-dir", origin, "grep", "-n", "-E", "^(<<<<<<<|>>>>>>>|=======$)", "main")).toThrow();
    const remotes = extractContracts(REMOTES, onMain(REMOTES)).remotes.map((remote) => remote.name);
    expect(remotes).toEqual(["PlayerReady", "RoundStarted", "ScoreChanged"]);
    const tasks = await db.query<{ number: number; status: string }>(`select number, status from public.tasks where project_id = $1 order by number`, [projectId]);
    expect(tasks.rows).toEqual([
      { number: 1, status: "done" },
      { number: 2, status: "done" },
    ]);

    // The dashboard's live feed reads these events.
    const merged = await db.query<{ count: number }>(`select count(*)::int as count from public.events where project_id = $1 and type = 'merged'`, [projectId]);
    expect(merged.rows[0]!.count).toBe(2);

    // Tag v0.2.0: the push webhook becomes a release whose changelog lists both tasks.
    const anaDir = anaRepo.root;
    git(anaDir, "fetch", "--quiet", "origin");
    git(anaDir, "tag", "v0.2.0", "origin/main");
    git(anaDir, "push", "--quiet", "origin", "v0.2.0");
    await deliver("push", { ref: "refs/tags/v0.2.0", created: true, deleted: false, repository: { full_name: "demo/skyrun" } });
    const releases = await db.query<{ tag: string; changelog_md: string; task_numbers: number[] }>(`select tag, changelog_md, task_numbers from public.releases where project_id = $1`, [projectId]);
    expect(releases.rows).toHaveLength(1);
    expect(releases.rows[0]!.tag).toBe("v0.2.0");
    expect([...releases.rows[0]!.task_numbers].sort()).toEqual([1, 2]);
    expect(releases.rows[0]!.changelog_md).toContain("Round start remote (#1)");
    expect(releases.rows[0]!.changelog_md).toContain("Score remote (#2)");

    // The pre-commit hook refuses a commit on main...
    git(anaDir, "merge", "--quiet", "--ff-only", "origin/main");
    writeFile(anaDir, "src/ServerScriptService/Main.server.luau", "print('straight to main')\n");
    git(anaDir, "add", "-A");
    const refused = await preCommitHook(anaRepo);
    expect(refused.block).toBe(true);
    expect(refused.messages[0]).toContain("commits go on task branches, not main");

    // ...and when someone skips it, branch protection refuses the push.
    git(anaDir, "commit", "--quiet", "--no-verify", "-m", "Straight to main");
    expect(() => git(anaDir, "push", "--quiet", "origin", "main")).toThrow(PROTECTED);
    expect(git(root, "--git-dir", origin, "log", "-1", "--format=%s", "main")).toBe("#2 Score remote (#2)");
  }, 60_000);
});
