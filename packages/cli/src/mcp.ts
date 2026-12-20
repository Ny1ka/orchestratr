import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { TASK_STATUSES, detectAgent } from "@orchestratr/core";
import { z } from "zod";
import type { CoordinationApi } from "./api/types";
import type { ProjectConfig, Repo } from "./config";
import { Coordinator, OrxError } from "./coordinator";

import { MCP_SERVER_NAME } from "@orchestratr/core";

export { MCP_SERVER_NAME };
const HEARTBEAT_MS = 60_000;
const WATCH_DEBOUNCE_MS = 250;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export interface McpOptions {
  repo: Repo;
  config: ProjectConfig;
  api: CoordinationApi;
  version: string;
  /** Overrides MCP client detection (`orx mcp --agent codex`). */
  agent?: string;
}

export interface RunningMcp {
  server: McpServer;
  /** Resolves once the realtime watcher is attached. */
  watching: Promise<void>;
  close(): Promise<void>;
}

/**
 * The MCP server agents talk to. Every tool result starts with any coordination warnings that arrived
 * since the last call, and new overlaps are also pushed as logging notifications the moment they happen.
 */
export function createMcpServer(options: McpOptions): { server: McpServer; coordinator: () => Coordinator } {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: options.version }, { capabilities: { logging: {} } });
  let coordinator: Coordinator | null = null;

  // The agent kind comes from the client's initialize request, so only keep a coordinator once that is known.
  const getCoordinator = (): Coordinator => {
    if (coordinator) return coordinator;
    const clientName = options.agent ?? server.server.getClientVersion()?.name;
    const created = new Coordinator(options.repo, options.config, options.api, detectAgent(clientName ?? "other"));
    if (clientName) coordinator = created;
    return created;
  };

  const respond = async (work: (c: Coordinator) => Promise<unknown>): Promise<ToolResult> => {
    const c = getCoordinator();
    try {
      const value = await work(c);
      const warnings = c.pendingWarnings().map((warning) => `⚠ ${warning.text}`);
      const body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      return { content: [{ type: "text", text: [...warnings, body].join("\n\n") }] };
    } catch (error) {
      const message = error instanceof OrxError ? error.message : `Orchestratr error: ${(error as Error).message}`;
      return { content: [{ type: "text", text: message }], isError: true };
    }
  };

  const taskNumber = z.number().int().positive().optional().describe("Task number, like 42. Defaults to the task whose worktree you are in, or your only claim.");

  server.registerTool(
    "get_project_context",
    {
      title: "Get project context",
      description: "Call at the start of every session. Returns the project, phases, areas, who is working on what right now, your own claims and worktrees, and recent contract changes you have not seen.",
    },
    () =>
      respond(async (c) => {
        const context = await c.context();
        const queue = context.my_claims.length > 0 ? await c.api.myMergeStatus(c.projectId) : [];
        return {
          project: context.project,
          your_role: context.my_role,
          your_claims: context.my_claims.map(({ claimId, number, title, branch, worktreePath, globs }) => {
            const merge = queue.find((status) => status.claim_id === claimId);
            return {
              number,
              title,
              branch,
              worktree: worktreePath,
              lease: globs,
              merge: merge ? { state: merge.state, position: merge.position, ...(merge.state === "bounced" ? { why: merge.report.summary } : {}) } : null,
            };
          }),
          active_work: context.active_work.map(({ number, title, user_name, agent, branch, globs, progress_note, last_heartbeat }) => ({ number, title, by: user_name, agent, branch, lease: globs, progress: progress_note, last_heartbeat })),
          phases: context.phases,
          areas: context.areas,
          contract_changes: context.contract_changes,
          warnings: context.warnings.map((warning) => warning.text),
        };
      }),
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: "Lists the project's tasks, best candidates first (ready, current phase, priority). Shows who has each one claimed.",
      inputSchema: { status: z.array(z.enum(TASK_STATUSES)).optional().describe("Only these statuses, e.g. [\"ready\"].") },
    },
    ({ status }) => respond((c) => c.listTasks(status)),
  );

  server.registerTool(
    "claim_task",
    {
      title: "Claim a task",
      description: "Claims a task for you, opens a file lease and creates a git worktree on the task's orx/ branch. Do all work for the task inside that worktree. If someone else has it, says who and suggests a free task.",
      inputSchema: {
        task: z.number().int().positive().describe("Task number, like 42."),
        files: z.array(z.string()).optional().describe("Globs you expect to edit, e.g. [\"src/ServerScriptService/Round/**\"]. Defaults to the task's areas."),
      },
    },
    ({ task, files }) =>
      respond(async (c) => {
        const outcome = await c.claim(task, files ?? []);
        if (!outcome.ok) return outcome.message;
        const { claim } = outcome;
        const lines = [
          `${outcome.reused ? "You already hold" : "Claimed"} #${claim.number} "${claim.title}".`,
          `Worktree: ${claim.worktreePath}`,
          `Branch: ${claim.branch}`,
          `Lease: ${claim.globs.length > 0 ? claim.globs.join(", ") : "(none yet; call declare_files before editing)"}`,
          "Work only inside the worktree. Call check_conflicts before committing and request_merge when done.",
        ];
        for (const overlap of outcome.overlaps) lines.push(`⚠ ${overlap}`);
        return lines.join("\n");
      }),
  );

  server.registerTool(
    "release_task",
    {
      title: "Release a task",
      description: "Gives a claimed task back without merging. The lease is dropped and the task returns to Ready. The worktree is removed if it has no uncommitted changes.",
      inputSchema: { task: taskNumber },
    },
    ({ task }) =>
      respond(async (c) => {
        const { claim, removedWorktree } = await c.release(task);
        return `Released #${claim.number}.${removedWorktree ? " Worktree removed." : ` Worktree kept at ${claim.worktreePath} (it has uncommitted changes or could not be removed).`}`;
      }),
  );

  server.registerTool(
    "update_task",
    {
      title: "Update a task",
      description: "Updates your claimed task: its notes (description), its status, or the files it touches.",
      inputSchema: {
        task: taskNumber,
        status: z.enum(["in_progress", "in_review"]).optional(),
        notes: z.string().max(10_000).optional().describe("Replaces the task description."),
        files: z.array(z.string()).optional().describe("Globs to add to your lease."),
      },
    },
    ({ task, status, notes, files }) =>
      respond(async (c) => {
        await c.updateTask({ ...(status ? { status } : {}), ...(notes !== undefined ? { notes } : {}), ...(files ? { files } : {}) }, task);
        return "Task updated.";
      }),
  );

  server.registerTool(
    "declare_files",
    {
      title: "Declare files",
      description: "Adds paths or globs to your lease before you edit them. Others are warned when their work overlaps yours, and you are told if theirs overlaps this.",
      inputSchema: { files: z.array(z.string()).min(1).describe("Paths or globs, e.g. [\"src/shared/Remotes.lua\", \"src/client/UI/**\"]."), task: taskNumber },
    },
    ({ files, task }) =>
      respond(async (c) => {
        const result = await c.declareFiles(files, task);
        return [`Lease for #${result.claim.number}: ${result.globs.join(", ")}`, ...result.overlaps.map((text) => `⚠ ${text}`)].join("\n");
      }),
  );

  server.registerTool(
    "check_conflicts",
    {
      title: "Check conflicts",
      description: "Fetches, rebases onto main if your worktree is clean, dry-runs merges against main and every other active branch, then pushes your branch. Returns clean, overlap or conflict with the files and conflict hunks, plus your merge queue status (and the bounce report if the queue sent it back). Call before committing batches and before request_merge.",
      inputSchema: { task: taskNumber },
    },
    ({ task }) =>
      respond(async (c) => {
        const report = await c.sync(task);
        const queue = await c.mergeStatus(report.claim.claimId);
        return {
          result: report.result,
          summary: report.summary,
          rebased: report.rebased,
          behind_by: report.behindBy,
          conflicts: report.conflicts,
          overlaps: report.overlaps,
          lease_overlaps: report.leaseOverlaps.map(({ userName, title, branch, globs }) => ({ with: userName, task: title, branch, globs })),
          outside_lease: report.outsideLease,
          uncommitted: report.dirtyFiles,
          merge_queue: queue
            ? { state: queue.state, position: queue.position, pull_request: queue.pr_number, ...(queue.state === "bounced" ? { bounce: queue.report } : {}) }
            : null,
        };
      }),
  );

  server.registerTool(
    "record_contract_change",
    {
      title: "Record a contract change",
      description: "Records a change to a shared interface so everyone else sees it in get_project_context: module exports, RemoteEvent/RemoteFunction names, a database schema, an API route.",
      inputSchema: {
        kind: z.string().min(1).max(40).describe("e.g. remote_event, module_api, schema, api_route"),
        name: z.string().min(1).max(200).describe("e.g. RoundEnded, Shared/Remotes"),
        summary: z.string().max(1000).describe("What changed and what callers must do."),
        task: taskNumber,
      },
    },
    ({ kind, name, summary, task }) =>
      respond(async (c) => {
        await c.recordContractChange(kind, name, summary, task);
        return `Recorded ${kind} change to ${name}.`;
      }),
  );

  server.registerTool(
    "request_merge",
    {
      title: "Request merge",
      description: "Finishes your task: a final check, push, and a place in the merge queue, which opens the pull request and merges when checks pass. Refuses if there are uncommitted changes or a conflict. If the queue bounces it, fix what the report says and call this again.",
      inputSchema: { task: taskNumber },
    },
    ({ task }) =>
      respond(async (c) => {
        const result = await c.done(task);
        return `#${result.claim.number} is queued for merge at position ${result.position}. The queue brings it up to date with ${options.config.defaultBranch}, opens a pull request and merges once every check passes. If it bounces you'll be told why. ${result.summary}`;
      }),
  );

  server.registerTool(
    "log_progress",
    {
      title: "Log progress",
      description: "Posts a one-line status for your task that the team sees on the dashboard.",
      inputSchema: { note: z.string().min(1).max(200), task: taskNumber },
    },
    ({ note, task }) =>
      respond(async (c) => {
        await c.logProgress(note, task);
        return "Logged.";
      }),
  );

  return { server, coordinator: getCoordinator };
}

/** Connects the server, then watches the project in realtime and keeps leases alive. */
export async function runMcpServer(options: McpOptions, transport: Transport): Promise<RunningMcp> {
  const { server, coordinator } = createMcpServer(options);
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> = Promise.resolve();

  const notify = async (text: string): Promise<void> => {
    if (!server.isConnected()) return;
    await server.sendLoggingMessage({ level: "warning", logger: MCP_SERVER_NAME, data: text }).catch(() => undefined);
  };

  const check = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      running = running
        .then(async () => {
          const c = coordinator();
          for (const text of [...(await c.checkMergeQueue()), ...(await c.checkAllLeaseOverlaps())]) await notify(text);
        })
        .catch(() => undefined);
    }, WATCH_DEBOUNCE_MS);
  };

  let unsubscribe: () => void = () => undefined;
  const watching = (async () => {
    unsubscribe = options.api.subscribe(options.config.projectId, check);
  })();
  const heartbeat = setInterval(() => {
    void coordinator().heartbeat().catch(() => undefined);
  }, HEARTBEAT_MS);
  heartbeat.unref();

  await server.connect(transport);

  return {
    server,
    watching,
    async close() {
      clearInterval(heartbeat);
      if (timer) clearTimeout(timer);
      unsubscribe();
      await running;
      await server.close();
    },
  };
}
