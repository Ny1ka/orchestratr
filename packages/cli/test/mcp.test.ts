import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMcpServer, type RunningMcp } from "../src/mcp";
import { createFixture, commitFile, timerWith, type Fixture, type Person } from "./fixture";

let f: Fixture;
const open: { client: Client; running: RunningMcp }[] = [];

beforeEach(async () => {
  f = await createFixture();
});

afterEach(async () => {
  for (const { client, running } of open.splice(0)) {
    await client.close();
    await running.close();
  }
  f?.cleanup();
});

interface Agent {
  client: Client;
  notifications: string[];
  call(name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
}

async function connectAgent(person: Person, clientName: string): Promise<Agent> {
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
    client,
    notifications,
    async call(name, args = {}) {
      const result = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
      return { text: result.content.map((part) => part.text).join("\n"), isError: result.isError === true };
    },
  };
}

async function waitFor(check: () => boolean, timeoutMs: number): Promise<number> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Condition not met within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return Date.now() - start;
}

describe("MCP server", () => {
  it("lists the spec's tools", async () => {
    const agent = await connectAgent(f.nia, "claude-code");
    const { tools } = await agent.client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        "check_conflicts",
        "claim_task",
        "declare_files",
        "get_project_context",
        "get_spec",
        "import_plan",
        "list_tasks",
        "log_progress",
        "record_contract_change",
        "release_task",
        "request_merge",
        "update_task",
      ].sort(),
    );
  });

  it("M2 gate: two agents on one repo get overlap warnings within 5 seconds", async () => {
    const claude = await connectAgent(f.nia, "claude-code");
    const codex = await connectAgent(f.omar, "codex-mcp-client");

    const first = await claude.call("claim_task", { task: 1 });
    expect(first.isError).toBe(false);
    expect(first.text).toContain("Claimed #1");

    const started = Date.now();
    const second = await codex.call("claim_task", { task: 2 });
    // The second agent hears about the overlap in its own claim result...
    expect(second.text).toContain("⚠ Overlap with nia in Round");
    // ...and the first agent is told unprompted, through a logging notification.
    await waitFor(() => claude.notifications.some((text) => text.includes("Overlap with omar in Round")), 5_000);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(5_000);

    // A warning delivered as a notification is also attached to the next tool result, in case the client hid it.
    const context = await claude.call("get_project_context");
    expect(context.text).toContain("Overlap with omar in Round");

    // Attribution comes from the MCP client name.
    const work = await f.nia.api.activeWork(f.config.projectId);
    expect(work.map((entry) => [entry.number, entry.agent])).toEqual([
      [1, "claude-code"],
      [2, "codex"],
    ]);
  });

  it("warns when a declared file overlaps someone else's lease", async () => {
    const claude = await connectAgent(f.nia, "claude-code");
    const codex = await connectAgent(f.omar, "codex-mcp-client");
    await claude.call("claim_task", { task: 1 });
    await codex.call("claim_task", { task: 3 });
    expect(claude.notifications).toEqual([]);
    const declared = await codex.call("declare_files", { files: ["src/Round/Timer.lua"] });
    expect(declared.text).toContain("⚠ Overlap with nia");
    await waitFor(() => claude.notifications.length > 0, 5_000);
  });

  it("runs a whole task: context, claim, progress, contract, conflicts, merge", async () => {
    const claude = await connectAgent(f.nia, "claude-code");
    const context = JSON.parse((await claude.call("get_project_context")).text) as { project: { name: string }; your_claims: unknown[] };
    expect(context.project.name).toBe("Blockstrike");
    expect(context.your_claims).toEqual([]);

    const listed = await claude.call("list_tasks", { status: ["ready"] });
    if (listed.isError) throw new Error(listed.text);
    const tasks = JSON.parse(listed.text) as { number: number }[];
    expect(tasks[0]!.number).toBe(1);

    await claude.call("claim_task", { task: 1 });
    const claim = Object.values((await import("../src/config")).readState(f.nia.repo).claims)[0]!;
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(1, "local line1 = 'timer'"));
    expect((await claude.call("log_progress", { note: "Timer ticks" })).text).toBe("Logged.");
    expect((await claude.call("record_contract_change", { kind: "remote_event", name: "RoundEnded", summary: "Fires with the winner" })).text).toContain("RoundEnded");

    const check = JSON.parse((await claude.call("check_conflicts")).text) as { result: string };
    expect(check.result).toBe("clean");
    const merge = await claude.call("request_merge");
    expect(merge.text).toContain("queued for merge at position 1");

    const codex = await connectAgent(f.omar, "codex-mcp-client");
    const theirs = JSON.parse((await codex.call("get_project_context")).text) as { contract_changes: { name: string; acknowledged: boolean }[] };
    expect(theirs.contract_changes).toMatchObject([{ name: "RoundEnded", acknowledged: false }]);
    const again = JSON.parse((await codex.call("get_project_context")).text) as { contract_changes: { acknowledged: boolean }[] };
    expect(again.contract_changes[0]!.acknowledged).toBe(true);
  });

  it("lets an agent read the spec and fill the board from it, without duplicates on a second run", async () => {
    const claude = await connectAgent(f.nia, "claude-code");
    const before = JSON.parse((await claude.call("get_spec")).text) as { spec: unknown; tasks: unknown[] };
    expect(before.spec).toBeNull();

    const plan = {
      phases: [{ name: "M5 Live ops", tasks: [{ title: "Daily quests", description: "Three quests a day.", status: "ready" }, { title: "Season pass", status: "backlog" }] }],
      spec_path: "docs/SPEC.md",
      spec_markdown: "# Blockstrike\n## M5 Live ops\n- Daily quests\n- Season pass\n",
    };
    const first = await claude.call("import_plan", plan);
    expect(first).toEqual({ isError: false, text: expect.stringContaining("1 new phase, 2 new tasks") });
    const again = await claude.call("import_plan", plan);
    expect(again.text).toContain("0 new phases, 0 new tasks");

    const after = JSON.parse((await claude.call("get_spec")).text) as { spec: { from: string; markdown: string }; tasks: { title: string; status: string; phase: string }[] };
    expect(after.spec).toMatchObject({ from: "docs/SPEC.md", markdown: plan.spec_markdown });
    expect(after.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Daily quests", status: "ready", phase: "M5 Live ops" })]));
    // Reading it again, sorted differently: earlier tasks move, an untouched one it drops goes, the empty phase too.
    const redo = await claude.call("import_plan", {
      phases: [{ name: "Stage 1: Retention", tasks: [{ title: "Daily quests", status: "ready" }] }],
      replace_earlier: true,
    });
    expect(redo.text).toContain("1 moved to another phase, 1 removed, 0 kept because someone worked on them, 1 empty phase removed");
    const sorted = JSON.parse((await claude.call("get_spec")).text) as { tasks: { title: string; phase: string }[] };
    expect(sorted.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Daily quests", phase: "Stage 1: Retention" })]));
    expect(sorted.tasks.some((task) => task.title === "Season pass")).toBe(false);
  });

  it("explains refusals instead of failing silently", async () => {
    const claude = await connectAgent(f.nia, "claude-code");
    const noClaim = await claude.call("check_conflicts");
    expect(noClaim).toEqual({ isError: true, text: expect.stringContaining("You have no claimed task here") });
    const missing = await claude.call("claim_task", { task: 99 });
    expect(missing).toEqual({ isError: true, text: "There is no task #99 in Blockstrike." });
  });
});
