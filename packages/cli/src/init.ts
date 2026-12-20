import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentRulesBlock, upsertRulesBlock } from "@orchestratr/core";
import { WORKTREES_DIR, type Repo } from "./config";
import { gitHookScript, isManagedHook } from "./hooks";
import { MCP_SERVER_NAME } from "./mcp";

export interface InitChange {
  path: string;
  action: "created" | "updated" | "unchanged" | "skipped";
  note?: string;
}

function writeIfChanged(path: string, next: string, previous: string | null): InitChange["action"] {
  if (previous === next) return "unchanged";
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next);
  return previous === null ? "created" : "updated";
}

function readOrNull(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function readJson(path: string): { value: Record<string, unknown>; raw: string | null; error?: string } {
  const raw = readOrNull(path);
  if (raw === null || raw.trim() === "") return { value: {}, raw };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { value: parsed as Record<string, unknown>, raw };
    return { value: {}, raw, error: "is not a JSON object" };
  } catch (error) {
    return { value: {}, raw, error: (error as Error).message };
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The rules block in CLAUDE.md and AGENTS.md, leaving the rest of each file alone. */
export function writeRulesFiles(root: string, projectName: string): InitChange[] {
  return ["CLAUDE.md", "AGENTS.md"].map((name) => {
    const path = join(root, name);
    const previous = readOrNull(path);
    return { path: name, action: writeIfChanged(path, upsertRulesBlock(previous ?? "", agentRulesBlock(projectName)), previous) };
  });
}

/** Project-scoped MCP config for Claude Code. Claude asks each person once before starting it. */
export function writeMcpJson(root: string): InitChange {
  const path = join(root, ".mcp.json");
  const { value, raw, error } = readJson(path);
  if (error) return { path: ".mcp.json", action: "skipped", note: `could not parse (${error}); add the orchestratr server by hand` };
  const servers = asObject(value.mcpServers);
  const next = { ...value, mcpServers: { ...servers, [MCP_SERVER_NAME]: { command: "orx", args: ["mcp"] } } };
  return { path: ".mcp.json", action: writeIfChanged(path, `${JSON.stringify(next, null, 2)}\n`, raw) };
}

const HOOK_COMMAND = "orx hook claude-pre-edit";

/** A PreToolUse hook so Claude Code hears about lease and worktree problems right before each edit. */
export function writeClaudeSettings(root: string): InitChange {
  const path = join(root, ".claude", "settings.json");
  const { value, raw, error } = readJson(path);
  if (error) return { path: ".claude/settings.json", action: "skipped", note: `could not parse (${error})` };
  const hooks = asObject(value.hooks);
  const preToolUse = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : [];
  const present = JSON.stringify(preToolUse).includes(HOOK_COMMAND);
  const nextPreToolUse = present
    ? preToolUse
    : [...preToolUse, { matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "command", command: HOOK_COMMAND, timeout: 10 }] }];
  const next = { ...value, hooks: { ...hooks, PreToolUse: nextPreToolUse } };
  return { path: ".claude/settings.json", action: writeIfChanged(path, `${JSON.stringify(next, null, 2)}\n`, raw) };
}

/** Project-scoped Codex config. Codex reads it once the person trusts the project; otherwise `codex mcp add` covers it. */
export function writeCodexConfig(root: string): InitChange {
  const path = join(root, ".codex", "config.toml");
  const previous = readOrNull(path);
  if (previous?.includes(`[mcp_servers.${MCP_SERVER_NAME}]`)) return { path: ".codex/config.toml", action: "unchanged" };
  const block = `[mcp_servers.${MCP_SERVER_NAME}]\ncommand = "orx"\nargs = ["mcp"]\n`;
  const next = previous && previous.trim() !== "" ? `${previous.replace(/\s*$/, "")}\n\n${block}` : block;
  return { path: ".codex/config.toml", action: writeIfChanged(path, next, previous) };
}

/** Task worktrees live under .orx/worktrees, which git must ignore. */
export function writeGitignore(root: string): InitChange {
  const path = join(root, ".gitignore");
  const previous = readOrNull(path);
  const entry = `/${WORKTREES_DIR}/`;
  const covered = new Set([entry, `${WORKTREES_DIR}/`, WORKTREES_DIR, `/${WORKTREES_DIR}`, ".orx/", "/.orx/", ".orx", "/.orx"]);
  if (previous?.split("\n").some((line) => covered.has(line.trim()))) return { path: ".gitignore", action: "unchanged" };
  const next = `${(previous ?? "").replace(/\s*$/, "")}${previous && previous.trim() !== "" ? "\n\n" : ""}# Orchestratr task worktrees\n${entry}\n`;
  return { path: ".gitignore", action: writeIfChanged(path, next, previous) };
}

/** pre-commit and pre-push hooks, shared by every worktree. An existing hook that orx did not write is left alone. */
export async function installGitHooks(repo: Repo): Promise<InitChange[]> {
  const hooksDir = await repo.git.gitPath("hooks");
  const changes: InitChange[] = [];
  for (const hook of ["pre-commit", "pre-push"] as const) {
    const path = join(hooksDir, hook);
    const label = `git hook ${hook}`;
    if (existsSync(path) && !isManagedHook(path)) {
      changes.push({ path: label, action: "skipped", note: `you already have one; add \`orx hook ${hook}\` to it` });
      continue;
    }
    const previous = readOrNull(path);
    const action = writeIfChanged(path, gitHookScript(hook), previous);
    chmodSync(path, 0o755);
    changes.push({ path: label, action });
  }
  return changes;
}

export async function setUpRepo(repo: Repo, projectName: string): Promise<InitChange[]> {
  return [
    ...writeRulesFiles(repo.root, projectName),
    writeMcpJson(repo.root),
    writeClaudeSettings(repo.root),
    writeCodexConfig(repo.root),
    writeGitignore(repo.root),
    ...(await installGitHooks(repo)),
  ];
}
