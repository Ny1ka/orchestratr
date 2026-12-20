import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { matchesAnyGlob, templateScaffold } from "@orchestratr/core";
import { canonicalPath, claimForPath, findRepo, isInside, readProjectConfig, readState, takeWarnings, WORKTREES_DIR, type ProjectConfig, type Repo } from "./config";

export interface HookAdvice {
  /** Text for the agent or person. Empty when there is nothing to say. */
  messages: string[];
  /** Set only for hard refusals (git pre-commit on main). */
  block: boolean;
}

/**
 * Local-only advice before an agent edits `filePath`: no network, so it is fast enough to run on every edit.
 * Warns when the file is outside the claim's lease or outside any task worktree, and passes on queued warnings.
 */
export function adviseEdit(repo: Repo, rawPath: string): HookAdvice {
  const filePath = canonicalPath(rawPath);
  const state = readState(repo);
  const messages: string[] = takeWarnings(repo).map((warning) => warning.text);
  const claim = claimForPath(state, filePath);
  const claims = Object.values(state.claims);

  if (claim) {
    const path = relative(canonicalPath(claim.worktreePath), filePath).split("\\").join("/");
    if (claim.globs.length > 0 && !matchesAnyGlob(path, claim.globs)) {
      messages.push(`${path} is outside your lease for #${claim.number} (${claim.globs.join(", ")}). Call declare_files with it before editing so others are warned.`);
    }
  } else if (isInside(filePath, repo.root) && !isInside(filePath, resolve(repo.root, WORKTREES_DIR))) {
    const path = relative(canonicalPath(repo.root), filePath);
    if (claims.length > 0) {
      const list = claims.map((entry) => `#${entry.number} at ${entry.worktreePath}`).join(", ");
      messages.push(`${path} is in the main checkout, not a task worktree. Make task changes inside the worktree: ${list}.`);
    } else {
      messages.push(`${path} is not part of a claimed task. Claim one with claim_task first (Orchestratr).`);
    }
  }
  return { messages, block: false };
}

/** Claude Code PreToolUse hook. Reads the tool call on stdin and answers with additionalContext; never blocks the edit. */
export async function claudePreEditHook(input: string): Promise<string> {
  let payload: { tool_input?: { file_path?: unknown; notebook_path?: unknown }; cwd?: unknown };
  try {
    payload = JSON.parse(input) as typeof payload;
  } catch {
    return "";
  }
  const raw = payload.tool_input?.file_path ?? payload.tool_input?.notebook_path;
  if (typeof raw !== "string" || raw === "") return "";
  const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd();
  const filePath = isAbsolute(raw) ? raw : resolve(cwd, raw);

  let repo: Repo;
  try {
    repo = await findRepo(existsSync(filePath) ? dirname(filePath) : nearestExisting(dirname(filePath)));
  } catch {
    return "";
  }
  if (!readProjectConfig(repo)) return "";

  const advice = adviseEdit(repo, filePath);
  if (advice.messages.length === 0) return "";
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      additionalContext: `Orchestratr: ${advice.messages.join(" ")}`,
    },
  });
}

function nearestExisting(path: string): string {
  let current = path;
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

/** git pre-commit: refuse commits on the default branch; warn about staged files outside the lease. */
/** Files `orx init` writes. Committing only these to the default branch is how a team adopts Orchestratr. */
export const SETUP_FILES = new Set([".orx/project.json", "CLAUDE.md", "AGENTS.md", ".mcp.json", ".claude/settings.json", ".codex/config.toml", ".gitignore"]);

/** The template's starter files. Adding them to the default branch is part of adopting Orchestratr; editing them is not. */
function starterFilePaths(config: ProjectConfig): Set<string> {
  if (!config.template) return new Set();
  const scaffold = templateScaffold(config.template, { projectName: config.name, slug: config.slug, defaultBranch: config.defaultBranch });
  return new Set(scaffold.files.map((file) => file.path));
}

/** git pre-commit: refuse commits on the default branch; warn about staged files outside the lease. */
export async function preCommitHook(repo: Repo): Promise<HookAdvice> {
  const config = readProjectConfig(repo);
  if (!config) return { messages: [], block: false };
  const git = repo.git.at(repo.current);
  // `git commit <paths>` stages into a temporary index; read that one, not the default.
  const indexFile = process.env.GIT_INDEX_FILE;
  const stagedStatus = (await git.raw(["diff", "--cached", "--name-status", "--no-renames"], indexFile ? { env: { GIT_INDEX_FILE: indexFile } } : {})).stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status = "", ...rest] = line.split("\t");
      return { status, file: rest.join("\t") };
    });
  const staged = stagedStatus.map((entry) => entry.file);
  const branch = await git.currentBranch();
  const starterFiles = starterFilePaths(config);
  const setupOnly =
    stagedStatus.length > 0 &&
    stagedStatus.every((entry) => SETUP_FILES.has(entry.file) || (entry.status === "A" && starterFiles.has(entry.file)));
  if (branch === config.defaultBranch && !setupOnly && process.env.ORX_ALLOW_MAIN_COMMIT !== "1") {
    return {
      messages: [
        `Orchestratr: commits go on task branches, not ${config.defaultBranch}. Claim a task (orx claim <number>) and commit in its worktree.`,
        "Set ORX_ALLOW_MAIN_COMMIT=1 for a one-off exception.",
      ],
      block: true,
    };
  }
  const claim = claimForPath(readState(repo), repo.current);
  if (!claim || claim.globs.length === 0) return { messages: [], block: false };
  const outside = staged.filter((file) => !matchesAnyGlob(file, claim.globs));
  if (outside.length === 0) return { messages: [], block: false };
  return {
    messages: [`Orchestratr: ${outside.length} staged file${outside.length === 1 ? " is" : "s are"} outside the lease for #${claim.number}: ${outside.slice(0, 8).join(", ")}. Run \`orx declare <glob>\` so teammates are warned.`],
    block: false,
  };
}

export const GIT_HOOK_MARKER = "# orchestratr-managed hook";

export function gitHookScript(hook: "pre-commit" | "pre-push"): string {
  const command = hook === "pre-commit" ? "orx hook pre-commit" : '[ "$ORX_SKIP_PRE_PUSH_SYNC" = "1" ] && exit 0\norx hook pre-push';
  return `#!/bin/sh
${GIT_HOOK_MARKER}
# Installed by \`orx init\`. Remove this file to turn the hook off.
command -v orx >/dev/null 2>&1 || exit 0
${command}
`;
}

export function isManagedHook(path: string): boolean {
  return existsSync(path) && readFileSync(path, "utf8").includes(GIT_HOOK_MARKER);
}
