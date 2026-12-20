import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { detectAgent, isValidSlug, TASK_STATUSES, type TaskStatus } from "@orchestratr/core";
import type { CoordinationApi } from "./api/types";
import { findRepo, readProjectConfig, readState, requireProjectConfig, writeProjectConfig, type Repo } from "./config";
import { Coordinator, OrxError } from "./coordinator";
import { claudePreEditHook, preCommitHook } from "./hooks";
import { installGitHooks, setUpRepo } from "./init";
import { browserLogin, connect, resolveServer, saveServer } from "./login";
import { runMcpServer } from "./mcp";

declare const __ORX_VERSION__: string | undefined;
export const VERSION = typeof __ORX_VERSION__ === "string" ? __ORX_VERSION__ : "0.0.0-dev";

const HELP = `orx ${VERSION}: Orchestratr's command line and MCP server

Setup
  orx login [--url <supabase-url> --key <publishable-key>]   Sign in with GitHub
  orx logout
  orx init [project-slug]        Link this repo to a project, write agent rules, MCP config and git hooks,
                                 plus the template's starter files where none exist (--no-scaffold to skip)

Work
  orx status                     Your claims, who else is working, warnings
  orx tasks [--status ready]     Tasks, best candidates first
  orx claim <number> [--files <glob,...>]   Claim a task and create its worktree
  orx declare <glob> [...]       Add paths to your lease
  orx sync [number] [--check]    Fetch, rebase, dry-run merges, push. --check only looks
  orx progress <note>            One-line status for the team
  orx done [number]              Final sync and join the merge queue
  orx release [number]           Give a task back without merging

Agents
  orx mcp [--agent <name>]       Run the MCP server over stdio (Claude Code, Codex, Cursor)
  orx hook <claude-pre-edit|pre-commit|pre-push>   Used by the installed hooks

Inside a task worktree, [number] defaults to that task.`;

class UsageError extends Error {}

const out = (line = ""): void => {
  process.stdout.write(`${line}\n`);
};
const err = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

function parseTaskNumber(value: string | undefined, required: true): number;
function parseTaskNumber(value: string | undefined, required?: false): number | undefined;
function parseTaskNumber(value: string | undefined, required = false): number | undefined {
  if (value === undefined) {
    if (required) throw new UsageError("Give a task number, like `orx claim 42`.");
    return undefined;
  }
  const number = Number(value.replace(/^#/, ""));
  if (!Number.isInteger(number) || number <= 0) throw new UsageError(`"${value}" is not a task number.`);
  return number;
}

interface Session {
  repo: Repo;
  api: CoordinationApi;
  coordinator: Coordinator;
}

/**
 * The git hooks keep work off the main branch. Orchestratr commits the project link to the repo itself now, so nobody
 * runs `orx init` on their own clone: orx adds the hooks the first time it's used there. Never replaces a hook it
 * didn't write.
 */
async function ensureHooks(repo: Repo): Promise<void> {
  await installGitHooks(repo).catch(() => undefined);
}

async function openSession(): Promise<Session> {
  const repo = await findRepo();
  const config = requireProjectConfig(repo);
  await ensureHooks(repo);
  const { api } = connect(config);
  await api.currentUserId();
  return { repo, api, coordinator: new Coordinator(repo, config, api, detectAgent(process.env.ORX_AGENT ?? "human")) };
}

async function login(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { url: { type: "string" }, key: { type: "string" } } });
  if (values.url || values.key) {
    if (!values.url || !values.key) throw new UsageError("Pass both --url and --key.");
    saveServer({ supabaseUrl: values.url.replace(/\/+$/, ""), publishableKey: values.key });
  }
  const repo = values.url ? null : await findRepo().catch(() => null);
  const server = resolveServer(repo ? readProjectConfig(repo) : null);
  if (!server) throw new UsageError("Which Orchestratr server? Run `orx login --url <supabase-url> --key <publishable-key>` once.");
  const { client } = connect(server);
  const name = await browserLogin(client, err);
  out(`Signed in as ${name}.`);
}

async function logout(): Promise<void> {
  const repo = await findRepo().catch(() => null);
  const server = resolveServer(repo ? readProjectConfig(repo) : null);
  if (!server) return out("Not signed in.");
  const { client, store } = connect(server);
  await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  store.clear();
  out("Signed out.");
}

async function init(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { "no-scaffold": { type: "boolean" } } });
  const repo = await findRepo();
  let config = readProjectConfig(repo);
  if (!config) {
    const server = resolveServer(null);
    if (!server) throw new UsageError("Sign in first: `orx login --url <supabase-url> --key <publishable-key>`.");
    const { api } = connect(server);
    await api.currentUserId();
    const slug = positionals[0];
    if (slug !== undefined && !isValidSlug(slug)) throw new UsageError(`"${slug}" is not a project slug.`);
    const projects = await api.findProjects(slug);
    if (projects.length === 0) {
      throw new UsageError(slug ? `No project "${slug}" that you are a member of.` : "You are not in any project yet. Create one on the dashboard, or accept an invite.");
    }
    if (projects.length > 1) {
      throw new UsageError(`Say which project: ${projects.map((project) => `orx init ${project.slug}`).join(" | ")}`);
    }
    const project = projects[0]!;
    config = {
      version: 1,
      projectId: project.id,
      slug: project.slug,
      name: project.name,
      supabaseUrl: server.supabaseUrl,
      publishableKey: server.publishableKey,
      defaultBranch: project.defaultBranch,
      remote: "origin",
      template: project.template,
    };
    writeProjectConfig(repo, config);
    out(`Linked to ${project.name}. Commit .orx/project.json so teammates' orx finds it too.`);
  }
  const changes = await setUpRepo(repo, {
    projectName: config.name,
    slug: config.slug,
    defaultBranch: config.defaultBranch,
    template: config.template,
    scaffold: !values["no-scaffold"],
  });
  for (const change of changes) out(`  ${change.action.padEnd(9)} ${change.path}${change.note ? ` (${change.note})` : ""}`);
  out();
  out("Claude Code picks up the orchestratr MCP server from .mcp.json and asks once to allow it.");
  out("Codex: run `codex mcp add orchestratr -- orx mcp` once, or trust this project so it reads .codex/config.toml.");
  out("Commit the setup files on your default branch so teammates get them (the pre-commit hook allows exactly these).");
}

async function status(): Promise<void> {
  const { coordinator } = await openSession();
  const context = await coordinator.context();
  out(`${context.project.name}${context.project.version ? ` v${context.project.version}` : ""} · you are ${context.my_role ?? "not a member"}`);
  out();
  out(context.my_claims.length === 0 ? "You have no claims here." : "Your claims");
  const queue = context.my_claims.length > 0 ? await coordinator.api.myMergeStatus(coordinator.projectId) : [];
  for (const claim of context.my_claims) {
    out(`  #${claim.number} ${claim.title}\n     ${claim.branch} · ${claim.worktreePath}\n     lease: ${claim.globs.join(", ") || "(none)"}`);
    const merge = queue.find((status) => status.claim_id === claim.claimId);
    if (merge?.state === "bounced") out(`     merge bounced: ${merge.report.summary ?? merge.report.reason ?? ""}`);
    else if (merge && merge.state !== "cancelled" && merge.state !== "merged") out(`     merge queue: ${merge.state}, position ${merge.position}${merge.pr_number ? `, PR #${merge.pr_number}` : ""}`);
  }
  const others = context.active_work.filter((work) => !context.my_claims.some((claim) => claim.claimId === work.claim_id));
  if (others.length > 0) {
    out();
    out("Also in flight");
    for (const work of others) out(`  #${work.number} ${work.title} · ${work.user_name} (${work.agent}) · ${work.globs.join(", ") || "no lease"}${work.progress_note ? `\n     "${work.progress_note}"` : ""}`);
  }
  const unseen = context.contract_changes.filter((change) => !change.acknowledged);
  if (unseen.length > 0) {
    out();
    out("New contract changes");
    for (const change of unseen) out(`  ${change.kind} ${change.name}: ${change.summary} (${change.by})`);
  }
  if (context.warnings.length > 0) {
    out();
    for (const warning of context.warnings) out(`! ${warning.text}`);
  }
  const state = readState(coordinator.repo);
  if (state.lastSyncAt) out(`\nLast sync ${state.lastSyncAt}`);
}

async function tasks(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { status: { type: "string", multiple: true } } });
  const statuses = (values.status ?? []).flatMap((value) => value.split(",")) as TaskStatus[];
  const unknown = statuses.filter((value) => !TASK_STATUSES.includes(value));
  if (unknown.length > 0) throw new UsageError(`Unknown status ${unknown.join(", ")}. Use ${TASK_STATUSES.join(", ")}.`);
  const { coordinator } = await openSession();
  const list = await coordinator.listTasks(statuses.length > 0 ? statuses : undefined);
  for (const task of list) {
    out(`#${String(task.number).padEnd(4)} ${task.status.padEnd(11)} ${task.title}${task.claimed_by ? `  [${task.claimed_by}]` : ""}${task.areas.length ? `  {${task.areas.join(", ")}}` : ""}`);
  }
}

async function claim(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { files: { type: "string", multiple: true } } });
  const number = parseTaskNumber(positionals[0], true);
  const globs = (values.files ?? []).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
  const { coordinator } = await openSession();
  const outcome = await coordinator.claim(number, globs);
  if (!outcome.ok) throw new OrxError(outcome.message);
  out(`${outcome.reused ? "You already hold" : "Claimed"} #${outcome.claim.number} ${outcome.claim.title}`);
  out(`  worktree  ${outcome.claim.worktreePath}`);
  out(`  branch    ${outcome.claim.branch}`);
  out(`  lease     ${outcome.claim.globs.join(", ") || "(none yet: orx declare <glob>)"}`);
  for (const overlap of outcome.overlaps) out(`! ${overlap}`);
  out(`\ncd ${outcome.claim.worktreePath}`);
}

async function declare(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { task: { type: "string" } } });
  if (positionals.length === 0) throw new UsageError("Give one or more paths or globs.");
  const { coordinator } = await openSession();
  const result = await coordinator.declareFiles(positionals, parseTaskNumber(values.task));
  out(`Lease for #${result.claim.number}: ${result.globs.join(", ")}`);
  for (const overlap of result.overlaps) out(`! ${overlap}`);
}

async function sync(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { check: { type: "boolean", default: false } } });
  const { coordinator } = await openSession();
  const report = await coordinator.sync(parseTaskNumber(positionals[0]), { rebase: !values.check, push: !values.check });
  out(`${report.result.toUpperCase()} · #${report.claim.number} ${report.claim.branch}`);
  out(report.summary);
  for (const conflict of report.conflicts) {
    out(`\nConflict with ${conflict.against}:`);
    for (const [file, hunk] of Object.entries(conflict.hunks)) out(`--- ${file}\n${hunk}`);
  }
  if (report.pushed) out(`Pushed ${report.claim.branch}.`);
  return report.result === "conflict" ? 1 : 0;
}

async function progress(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { task: { type: "string" } } });
  const note = positionals.join(" ").trim();
  if (!note) throw new UsageError("Write a short note, like `orx progress wiring the round timer`.");
  const { coordinator } = await openSession();
  await coordinator.logProgress(note, parseTaskNumber(values.task));
  out("Logged.");
}

async function done(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { "no-scaffold": { type: "boolean" } } });
  const { coordinator } = await openSession();
  const result = await coordinator.done(parseTaskNumber(positionals[0]));
  out(`#${result.claim.number} is queued for merge (position ${result.position}). The queue opens the pull request and merges once checks pass.`);
  out(result.summary);
}

async function release(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { "no-scaffold": { type: "boolean" } } });
  const { coordinator } = await openSession();
  const result = await coordinator.release(parseTaskNumber(positionals[0]));
  out(`Released #${result.claim.number}.${result.removedWorktree ? " Worktree removed." : ` Worktree kept at ${result.claim.worktreePath}.`}`);
}

async function mcp(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { agent: { type: "string" } } });
  const repo = await findRepo();
  const config = requireProjectConfig(repo);
  await ensureHooks(repo);
  const { api } = connect(config);
  const running = await runMcpServer({ repo, config, api, version: VERSION, ...(values.agent ? { agent: values.agent } : {}) }, new StdioServerTransport());
  await new Promise<void>((resolve) => {
    process.stdin.on("end", resolve);
    process.stdin.on("close", resolve);
    process.on("SIGINT", resolve);
    process.on("SIGTERM", resolve);
  });
  await running.close();
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function hook(args: string[]): Promise<number> {
  const [name] = args;
  if (name === "claude-pre-edit") {
    const output = await claudePreEditHook(await readStdin());
    if (output) out(output);
    return 0;
  }
  if (name === "pre-commit") {
    const advice = await preCommitHook(await findRepo());
    for (const message of advice.messages) err(message);
    return advice.block ? 1 : 0;
  }
  if (name === "pre-push") {
    // Never blocks a push: pushing is how teammates' dry-runs see your work. It reports what the push will meet.
    try {
      const { coordinator } = await openSession();
      const report = await coordinator.sync(undefined, { rebase: false, push: false });
      if (report.result !== "clean") err(`Orchestratr: ${report.summary}`);
    } catch (error) {
      if (!(error instanceof OrxError)) err(`Orchestratr: sync check skipped (${(error as Error).message}).`);
    }
    return 0;
  }
  throw new UsageError("Unknown hook. Use claude-pre-edit, pre-commit or pre-push.");
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  try {
    switch (command) {
      case undefined:
      case "help":
      case "--help":
      case "-h":
        out(HELP);
        return 0;
      case "--version":
      case "-v":
        out(VERSION);
        return 0;
      case "login":
        await login(args);
        return 0;
      case "logout":
        await logout();
        return 0;
      case "init":
        await init(args);
        return 0;
      case "status":
        await status();
        return 0;
      case "tasks":
        await tasks(args);
        return 0;
      case "claim":
        await claim(args);
        return 0;
      case "declare":
        await declare(args);
        return 0;
      case "sync":
        return await sync(args);
      case "progress":
        await progress(args);
        return 0;
      case "done":
        await done(args);
        return 0;
      case "release":
        await release(args);
        return 0;
      case "mcp":
        await mcp(args);
        return 0;
      case "hook":
        return await hook(args);
      default:
        throw new UsageError(`Unknown command "${command}". Run \`orx help\`.`);
    }
  } catch (error) {
    if (error instanceof UsageError || error instanceof OrxError) {
      err(error.message);
      return 2;
    }
    err(`orx: ${(error as Error).message}`);
    if (process.env.ORX_DEBUG) err((error as Error).stack ?? "");
    return 1;
  }
}
