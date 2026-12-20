import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { OrxError } from "./errors";
import { Git } from "./git";

export const PROJECT_CONFIG_PATH = ".orx/project.json";
export const WORKTREES_DIR = ".orx/worktrees";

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

export interface LocalClaim {
  claimId: string;
  projectId: string;
  taskId: string;
  number: number;
  title: string;
  branch: string;
  worktreePath: string;
  globs: string[];
  claimedAt: string;
  /** Overlaps already reported for this claim, so watchers warn once per new overlap. */
  knownOverlaps?: string[];
  /** What the last git dry-run found, ignoring leases. A cleared lease overlap only reports clean if this is clean. */
  lastFileResult?: "clean" | "overlap" | "conflict";
  /** The last contract summary recorded for this branch, so each change is announced once. */
  recordedContracts?: string;
}

export interface Warning {
  id: string;
  claimId: string | null;
  at: string;
  text: string;
  delivered: boolean;
}

/** Per-clone state shared by every worktree, the MCP server and the hooks. Lives in the git common dir. */
export interface LocalState {
  claims: Record<string, LocalClaim>;
  warnings: Warning[];
  lastSyncAt: string | null;
  lastHeartbeatAt: string | null;
  /** Merge queue updates already reported (entry id + state), and the last merge onto main we reacted to. */
  seenQueueUpdates?: string[];
  lastSeenMerge?: string | null;
}

const MAX_WARNINGS = 50;

export interface Repo {
  /** The main working tree (not a task worktree). */
  root: string;
  /** The current working tree, which may be a task worktree. */
  current: string;
  commonDir: string;
  git: Git;
}

export async function findRepo(cwd: string = process.cwd()): Promise<Repo> {
  const probe = new Git(cwd);
  const result = await probe.raw(["rev-parse", "--show-toplevel"], { allowFailure: true });
  if (result.code !== 0) throw new OrxError("Not inside a git repository. Run orx from your project's clone.");
  const current = result.stdout.trim();
  const commonDir = await probe.commonDir();
  const root = dirname(commonDir);
  return { root, current, commonDir, git: new Git(root) };
}

export function readProjectConfig(repo: Repo): ProjectConfig | null {
  const path = join(repo.root, PROJECT_CONFIG_PATH);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as ProjectConfig;
}

export function requireProjectConfig(repo: Repo): ProjectConfig {
  const config = readProjectConfig(repo);
  if (!config) throw new OrxError("This repo is not linked to an Orchestratr project yet. Run `orx init`.");
  return config;
}

export function writeProjectConfig(repo: Repo, config: ProjectConfig): void {
  const path = join(repo.root, PROJECT_CONFIG_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
}

function statePath(repo: Repo): string {
  return join(repo.commonDir, "orx", "state.json");
}

export function readState(repo: Repo): LocalState {
  const path = statePath(repo);
  if (!existsSync(path)) return { claims: {}, warnings: [], lastSyncAt: null, lastHeartbeatAt: null };
  try {
    return JSON.parse(readFileSync(path, "utf8")) as LocalState;
  } catch {
    return { claims: {}, warnings: [], lastSyncAt: null, lastHeartbeatAt: null };
  }
}

/** Read-modify-write with an atomic rename, so the MCP server, CLI and hooks never see half-written state. */
export function updateState(repo: Repo, change: (state: LocalState) => void): LocalState {
  const state = readState(repo);
  change(state);
  state.warnings = state.warnings.slice(-MAX_WARNINGS);
  const path = statePath(repo);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(state, null, 2));
  renameSync(temp, path);
  return state;
}

export function addWarning(repo: Repo, claimId: string | null, text: string): Warning | null {
  let added: Warning | null = null;
  updateState(repo, (state) => {
    if (state.warnings.some((warning) => warning.text === text && !warning.delivered)) return;
    added = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, claimId, at: new Date().toISOString(), text, delivered: false };
    state.warnings.push(added);
  });
  return added;
}

/** Undelivered warnings, marked delivered as they are handed to an agent. */
export function takeWarnings(repo: Repo): Warning[] {
  let taken: Warning[] = [];
  updateState(repo, (state) => {
    taken = state.warnings.filter((warning) => !warning.delivered);
    for (const warning of state.warnings) warning.delivered = true;
  });
  return taken;
}

/** Absolute path with symlinks resolved (macOS /var is /private/var), even for files that don't exist yet. */
export function canonicalPath(path: string): string {
  const absolute = resolve(path);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  return parent === absolute ? absolute : join(canonicalPath(parent), basename(absolute));
}

export function isInside(child: string, parent: string): boolean {
  const relation = relative(canonicalPath(parent), canonicalPath(child));
  return relation === "" || (!relation.startsWith("..") && !relation.startsWith(sep) && relation !== "..");
}

/** The claim whose worktree contains `path`, if any. */
export function claimForPath(state: LocalState, path: string): LocalClaim | null {
  return Object.values(state.claims).find((claim) => isInside(path, claim.worktreePath)) ?? null;
}

export function worktreePathFor(repo: Repo, branch: string): string {
  return join(repo.root, WORKTREES_DIR, branch.replace(/^orx\//, "").replace(/[^a-zA-Z0-9._-]/g, "-"));
}
