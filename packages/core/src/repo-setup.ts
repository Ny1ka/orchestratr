// What Orchestratr adds to a repository: the agent rules, MCP and hook config, the project link and the template's
// starter files. Pure functions over file contents, so `orx init` (on disk) and the GitHub setup (one commit through the
// GitHub App, run in a Supabase Edge Function under Deno) produce exactly the same files. Imports carry their .ts
// extension because Deno needs it.
import { agentRulesBlock, upsertRulesBlock } from "./rules.ts";
import { templateScaffold } from "./scaffolds.ts";

export const PROJECT_CONFIG_PATH = ".orx/project.json";
export const WORKTREES_DIR = ".orx/worktrees";
export const MCP_SERVER_NAME = "orchestratr";
export const CLAUDE_HOOK_COMMAND = "orx hook claude-pre-edit";

/** Committed to the repo so every collaborator's `orx` finds the same project and server. */
export interface ProjectConfig {
  version: 1;
  projectId: string;
  slug: string;
  name: string;
  supabaseUrl: string;
  publishableKey: string;
  defaultBranch: string;
  remote: string;
  /** The project's template when linked (roblox, blank). Older configs may lack it. */
  template?: string;
}

export type RepoFileAction = "created" | "updated" | "unchanged" | "skipped";

export interface RepoFileChange {
  path: string;
  action: RepoFileAction;
  /** The file's new contents when created or updated. */
  content?: string;
  note?: string;
}

export interface RepoSetupInput {
  projectName: string;
  slug: string;
  defaultBranch: string;
  template?: string | undefined;
  /** Write the template's starter files (default on). */
  scaffold?: boolean;
  /** Also write .orx/project.json, linking the repo to the project. */
  projectConfig?: ProjectConfig;
}

function change(path: string, previous: string | null, next: string): RepoFileChange {
  if (previous === next) return { path, action: "unchanged" };
  return { path, action: previous === null ? "created" : "updated", content: next };
}

function parseObject(raw: string | null): { value: Record<string, unknown>; error?: string } {
  if (raw === null || raw.trim() === "") return { value: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { value: parsed as Record<string, unknown> };
    return { value: {}, error: "is not a JSON object" };
  } catch (error) {
    return { value: {}, error: (error as Error).message };
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The rules block in CLAUDE.md or AGENTS.md, leaving the rest of the file alone. */
export function rulesFileChange(path: "CLAUDE.md" | "AGENTS.md", previous: string | null, projectName: string): RepoFileChange {
  return change(path, previous, upsertRulesBlock(previous ?? "", agentRulesBlock(projectName)));
}

/** Project-scoped MCP config for Claude Code. Claude asks each person once before starting it. */
export function mcpJsonChange(previous: string | null): RepoFileChange {
  const { value, error } = parseObject(previous);
  if (error) return { path: ".mcp.json", action: "skipped", note: `could not parse (${error}); add the orchestratr server by hand` };
  const servers = asObject(value.mcpServers);
  const next = { ...value, mcpServers: { ...servers, [MCP_SERVER_NAME]: { command: "orx", args: ["mcp"] } } };
  return change(".mcp.json", previous, `${JSON.stringify(next, null, 2)}\n`);
}

/** A PreToolUse hook so Claude Code hears about lease and worktree problems right before each edit. */
export function claudeSettingsChange(previous: string | null): RepoFileChange {
  const path = ".claude/settings.json";
  const { value, error } = parseObject(previous);
  if (error) return { path, action: "skipped", note: `could not parse (${error})` };
  const hooks = asObject(value.hooks);
  const preToolUse = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : [];
  const present = JSON.stringify(preToolUse).includes(CLAUDE_HOOK_COMMAND);
  const nextPreToolUse = present
    ? preToolUse
    : [...preToolUse, { matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "command", command: CLAUDE_HOOK_COMMAND, timeout: 10 }] }];
  const next = { ...value, hooks: { ...hooks, PreToolUse: nextPreToolUse } };
  return change(path, previous, `${JSON.stringify(next, null, 2)}\n`);
}

/** Project-scoped Codex config. Codex reads it once the person trusts the project; otherwise `codex mcp add` covers it. */
export function codexConfigChange(previous: string | null): RepoFileChange {
  const path = ".codex/config.toml";
  if (previous?.includes(`[mcp_servers.${MCP_SERVER_NAME}]`)) return { path, action: "unchanged" };
  const block = `[mcp_servers.${MCP_SERVER_NAME}]\ncommand = "orx"\nargs = ["mcp"]\n`;
  return change(path, previous, previous && previous.trim() !== "" ? `${previous.replace(/\s*$/, "")}\n\n${block}` : block);
}

/** Task worktrees live under .orx/worktrees, which git must ignore, plus whatever the template ignores. */
export function gitignoreChange(previous: string | null, templateLines: readonly string[] = []): RepoFileChange {
  const existing = new Set((previous ?? "").split("\n").map((line) => line.trim()));
  const entry = `/${WORKTREES_DIR}/`;
  const covered = [entry, `${WORKTREES_DIR}/`, WORKTREES_DIR, `/${WORKTREES_DIR}`, ".orx/", "/.orx/", ".orx", "/.orx"];
  const blocks: string[] = [];
  if (!covered.some((line) => existing.has(line))) blocks.push(`# Orchestratr task worktrees\n${entry}`);
  const missing = templateLines.filter((line) => line.startsWith("#") || !existing.has(line));
  if (missing.some((line) => !line.startsWith("#"))) blocks.push(missing.join("\n"));
  if (blocks.length === 0) return { path: ".gitignore", action: "unchanged" };
  const base = (previous ?? "").replace(/\s*$/, "");
  return change(".gitignore", previous, `${base}${base ? "\n\n" : ""}${blocks.join("\n\n")}\n`);
}

export function projectConfigContent(config: ProjectConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

function scaffoldFor(input: RepoSetupInput) {
  return input.template
    ? templateScaffold(input.template, { projectName: input.projectName, slug: input.slug, defaultBranch: input.defaultBranch })
    : { files: [], gitignore: [] };
}

/** Every path whose current contents the setup needs to see. */
export function repoSetupPaths(input: RepoSetupInput): string[] {
  const scaffold = scaffoldFor(input);
  return [
    "CLAUDE.md",
    "AGENTS.md",
    ".mcp.json",
    ".claude/settings.json",
    ".codex/config.toml",
    ".gitignore",
    ...(input.projectConfig ? [PROJECT_CONFIG_PATH] : []),
    ...(input.scaffold === false ? [] : scaffold.files.map((file) => file.path)),
  ];
}

/**
 * The files to write, given a way to read what's there now (null for missing). Existing files are merged, never
 * replaced; a repo that already has the template's first file is treated as set up and gets no starter files.
 */
export function planRepoSetup(read: (path: string) => string | null, input: RepoSetupInput): RepoFileChange[] {
  const scaffold = scaffoldFor(input);
  const changes: RepoFileChange[] = [
    rulesFileChange("CLAUDE.md", read("CLAUDE.md"), input.projectName),
    rulesFileChange("AGENTS.md", read("AGENTS.md"), input.projectName),
    mcpJsonChange(read(".mcp.json")),
    claudeSettingsChange(read(".claude/settings.json")),
    codexConfigChange(read(".codex/config.toml")),
    gitignoreChange(read(".gitignore"), scaffold.gitignore),
  ];
  if (input.projectConfig) changes.push(change(PROJECT_CONFIG_PATH, read(PROJECT_CONFIG_PATH), projectConfigContent(input.projectConfig)));
  const [marker] = scaffold.files;
  if (input.scaffold !== false && marker) {
    if (read(marker.path) !== null) {
      changes.push({ path: marker.path, action: "unchanged", note: "already set up; starter files skipped" });
    } else {
      for (const file of scaffold.files) {
        changes.push(read(file.path) !== null ? { path: file.path, action: "skipped", note: "exists" } : change(file.path, null, file.content));
      }
    }
  }
  return changes;
}

/**
 * The repository a person meant, from what they typed or pasted: owner/name, or any github.com link to it
 * (https://github.com/owner/name, …/name.git, …/name/tree/main, git@github.com:owner/name.git). Null otherwise.
 */
export function parseRepoInput(input: string): string | null {
  const text = input.trim();
  const patterns = [
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)/i,
    /^git@github\.com:([^/\s]+)\/([^/\s]+)$/i,
    /^([^/\s:]+)\/([^/\s]+)$/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const name = match[2]!.replace(/\.git$/i, "");
    const full = `${match[1]}/${name}`;
    return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(full) ? full : null;
  }
  return null;
}
