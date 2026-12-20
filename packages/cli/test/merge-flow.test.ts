import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Mirror } from "../../../apps/worker/src/mirror";
import { processMergeJob, type QueueDeps } from "../../../apps/worker/src/queue";
import { FakeGitHub, PgliteWorkerStore } from "../../../apps/worker/test/fakes";
import { readState } from "../src/config";
import { runMcpServer, type RunningMcp } from "../src/mcp";
import { commitFile, createFixture, git, timerWith, type Fixture, type Person } from "./fixture";

let f: Fixture;
let deps: QueueDeps;
let store: PgliteWorkerStore;
let mirrors: string;
const open: { client: Client; running: RunningMcp }[] = [];

beforeEach(async () => {
  f = await createFixture();
  store = new PgliteWorkerStore(f.server);
  mirrors = mkdtempSync(join(tmpdir(), "orx-flow-mirrors-"));
  deps = {
    store,
    github: new FakeGitHub(f.origin),
    mirror: (projectId) => new Mirror(join(mirrors, projectId)),
    settings: { settleSeconds: 0, pollSeconds: 0, checksTimeoutMinutes: 45, maxAttempts: 10 },
    now: () => new Date(),
    log: () => undefined,
  };
  await f.server.db.query(`update public.projects set repo_full_name = 'demo/blockstrike' where id = $1`, [f.config.projectId]);
  await f.server.db.query(`select public.link_github_installation($1, 77)`, [f.config.projectId]);
});

afterEach(async () => {
  for (const { client, running } of open.splice(0)) {
    await client.close();
    await running.close();
  }
  f?.cleanup();
  if (mirrors) rmSync(mirrors, { recursive: true, force: true });
});

async function runQueue(): Promise<void> {
  for (let step = 0; step < 10; step += 1) {
    await f.server.db.query(`update public.merge_queue set locked_until = null where state in ('queued', 'rebasing', 'checking')`);
    const job = await store.nextMergeJob(300);
    if (!job) return;
    await processMergeJob(job, deps);
  }
}

async function agent(person: Person, clientName: string) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const running = await runMcpServer({ repo: person.repo, config: f.config, api: person.api, version: "test" }, serverTransport);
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
      return result.content.map((part) => part.text).join("\n");
    },
  };
}

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Condition not met within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function worktreeOf(person: Person) {
  return Object.values(readState(person.repo).claims)[0]!;
}

describe("merging through the queue, as two agents see it", () => {
  it("tells the agent still working that main moved and conflicts now, then bounces its merge with the report", async () => {
    const claude = await agent(f.nia, "claude-code");
    const codex = await agent(f.omar, "codex-mcp-client");

    await claude.call("claim_task", { task: 1 });
    await codex.call("claim_task", { task: 2 });
    const nia = worktreeOf(f.nia);
    const omar = worktreeOf(f.omar);
    commitFile(nia.worktreePath, "src/Round/Timer.lua", timerWith(3, "local line3 = 'nia'"));
    commitFile(omar.worktreePath, "src/Round/Timer.lua", timerWith(3, "local line3 = 'omar'"));

    expect(await codex.call("request_merge")).toContain("queued for merge at position 1");
    await runQueue();
    expect(git(f.root, "--git-dir", f.origin, "log", "-1", "--format=%s", "main")).toBe("#2 Round scoreboard (#1)");

    // Omar's agent hears its task landed; Nia's agent hears main moved and that her branch now conflicts.
    await waitFor(() => codex.notifications.some((text) => text.includes('#2 "Round scoreboard" is merged into main')));
    await waitFor(() => claude.notifications.some((text) => text.startsWith("main moved: #2")));
    const moved = claude.notifications.find((text) => text.startsWith("main moved: #2"))!;
    expect(moved).toContain('by omar was merged. For your #1: Conflict in 1 file with main');
    expect(readState(f.omar.repo).claims).toEqual({});

    // Her agent pushes anyway and asks to merge: the queue bounces it with the hunks and Omar's intent.
    git(nia.worktreePath, "push", "--quiet", "origin", `HEAD:refs/heads/${nia.branch}`);
    await f.nia.api.requestMerge(nia.claimId);
    await runQueue();
    await waitFor(() => claude.notifications.some((text) => text.startsWith("The merge of #1 bounced.")));
    expect(claude.notifications.find((text) => text.startsWith("The merge of #1 bounced."))).toContain(
      "Conflicts with main in src/Round/Timer.lua, changed by #2 Round scoreboard.",
    );

    const check = JSON.parse((await claude.call("check_conflicts")).replace(/^(⚠[^\n]*\n\n)+/, "")) as {
      result: string;
      merge_queue: { state: string; bounce: { reason: string; hunks: Record<string, string>; otherTasks: { number: number }[] } };
    };
    expect(check.result).toBe("conflict");
    expect(check.merge_queue.state).toBe("bounced");
    expect(check.merge_queue.bounce.reason).toBe("conflict");
    expect(check.merge_queue.bounce.otherTasks.map((task) => task.number)).toEqual([2]);
    expect(check.merge_queue.bounce.hunks["src/Round/Timer.lua"]).toContain("<<<<<<<");

    // She resolves it on her branch, and the second attempt lands.
    git(nia.worktreePath, "fetch", "--quiet", "origin");
    git(nia.worktreePath, "merge", "--quiet", "origin/main", "-X", "ours", "-m", "Resolve timer conflict");
    expect(await claude.call("request_merge")).toContain("queued for merge at position 1");
    await runQueue();
    await waitFor(() => claude.notifications.some((text) => text.includes('#1 "Round timer" is merged into main')));
    expect(git(f.root, "--git-dir", f.origin, "show", "main:src/Round/Timer.lua")).toContain("'nia'");
  });
});
