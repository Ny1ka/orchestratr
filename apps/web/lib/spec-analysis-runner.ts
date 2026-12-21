import "server-only";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import {
  ANALYSIS_SCHEMA,
  type AnalysisAgent,
  type AnalysisResult,
  analysisPrompt,
  claudeActivity,
  claudeAnalysisArgs,
  claudeAnswer,
  codexAnalysisArgs,
  readAnalysis,
  remoteMatchesRepo,
} from "@orchestratr/core";
import { orxHome } from "@/lib/orx-signin";

// Runs the person's own coding agent, read-only, in the project's folder on this computer, to compare the spec with the
// code. Only in the desktop app, where this server runs on the person's own computer. The agent uses their own account.

const TIME_LIMIT_MS = 20 * 60_000;
const windows = process.platform === "win32";

// ---------------------------------------------------------------------------------------------------------------------
// Finding the agents

function searchDirs(): string[] {
  const home = homedir();
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".npm-global", "bin"),
    join(home, ".volta", "bin"),
    join(home, ".bun", "bin"),
  ];
  if (windows) {
    if (process.env.APPDATA) dirs.push(join(process.env.APPDATA, "npm"));
    if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, "Programs", "claude"));
  }
  // Node version managers keep global packages (like codex) per version.
  const nvm = join(home, ".nvm", "versions", "node");
  if (existsSync(nvm)) for (const version of safeList(nvm).sort().reverse()) dirs.push(join(nvm, version, "bin"));
  return [...new Set(dirs.filter((dir) => dir && isAbsolute(dir)))];
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The GUI app's PATH is short on macOS, so look where installers put things, then ask the login shell. */
function findBinary(name: string): string | null {
  const names = windows ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of searchDirs()) for (const file of names) if (isFile(join(dir, file))) return join(dir, file);
  if (!windows) {
    try {
      const found = execFileSync(process.env.SHELL || "/bin/zsh", ["-lc", `command -v ${name}`], { timeout: 4000, encoding: "utf8" }).trim().split("\n").pop() ?? "";
      if (isAbsolute(found) && isFile(found)) return found;
    } catch {
      // Not installed, or the shell took too long.
    }
  }
  return null;
}

let agentCache: { at: number; found: Partial<Record<AnalysisAgent, string>> } | null = null;

export function findAgents(): Partial<Record<AnalysisAgent, string>> {
  if (agentCache && Date.now() - agentCache.at < 60_000) return agentCache.found;
  const found: Partial<Record<AnalysisAgent, string>> = {};
  const claude = findBinary("claude");
  const codex = findBinary("codex");
  if (claude) found.claude = claude;
  if (codex) found.codex = codex;
  agentCache = { at: Date.now(), found };
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Finding the project's folder

function foldersFile(): string {
  return join(orxHome(), "project-folders.json");
}

function readFolders(): Record<string, string> {
  try {
    const value = JSON.parse(readFileSync(foldersFile(), "utf8")) as unknown;
    return value && typeof value === "object" ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The git config of a clone (or of the clone a worktree belongs to). */
function gitConfigOf(folder: string): string | null {
  const dotGit = join(folder, ".git");
  try {
    let gitDir = dotGit;
    if (isFile(dotGit)) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"))?.[1]?.trim();
      if (!pointer) return null;
      gitDir = resolve(folder, pointer);
      const common = join(gitDir, "commondir");
      if (isFile(common)) gitDir = resolve(gitDir, readFileSync(common, "utf8").trim());
    }
    return readFileSync(join(gitDir, "config"), "utf8");
  } catch {
    return null;
  }
}

export function checkFolder(folder: string, repoFullName: string | null): { ok: true; folder: string } | { ok: false; error: string } {
  const path = resolve(folder.trim().replace(/^~(?=$|[/\\])/, homedir()));
  if (!isAbsolute(path) || !existsSync(path) || !statSync(path).isDirectory()) return { ok: false, error: "That folder doesn't exist on this computer." };
  const config = gitConfigOf(path);
  if (config === null) return { ok: false, error: "That folder isn't a git repository." };
  if (repoFullName && !remoteMatchesRepo(config, repoFullName)) return { ok: false, error: `That folder is a different repository, not ${repoFullName}.` };
  return { ok: true, folder: path };
}

const SKIPPED_DIRS = new Set(["node_modules", "Library", "Applications", "Movies", "Music", "Pictures", "Public", "AppData", "OneDrive"]);
const LIKELY_ROOTS = ["Documents/GitHub", "GitHub", "Developer", "dev", "code", "Code", "projects", "Projects", "src", "repos", "workspace", "Documents", "Desktop"];

/** Looks for a clone of the repository in the usual places: home, its folders, and their folders. */
function detectFolder(repoFullName: string): string | null {
  const home = homedir();
  const roots = [home, ...LIKELY_ROOTS.map((root) => join(home, root)), ...safeList(home).filter((name) => !name.startsWith(".") && !SKIPPED_DIRS.has(name)).map((name) => join(home, name))];
  let checked = 0;
  for (const root of [...new Set(roots)]) {
    for (const name of safeList(root)) {
      if (name.startsWith(".") || SKIPPED_DIRS.has(name) || (checked += 1) > 5000) continue;
      const candidate = join(root, name);
      if (existsSync(join(candidate, ".git"))) {
        const config = gitConfigOf(candidate);
        if (config && remoteMatchesRepo(config, repoFullName)) return candidate;
      }
    }
  }
  return null;
}

/** The folder remembered for the project, or one found on this computer (then remembered). */
export function projectFolder(projectId: string, repoFullName: string | null): string | null {
  const remembered = readFolders()[projectId];
  if (remembered && checkFolder(remembered, repoFullName).ok) return remembered;
  if (!repoFullName) return null;
  const found = detectFolder(repoFullName);
  if (found) rememberFolder(projectId, found);
  return found;
}

export function rememberFolder(projectId: string, folder: string): void {
  const folders = readFolders();
  folders[projectId] = folder;
  mkdirSync(dirname(foldersFile()), { recursive: true });
  writeFileSync(foldersFile(), `${JSON.stringify(folders, null, 2)}\n`, { mode: 0o600 });
}

// ---------------------------------------------------------------------------------------------------------------------
// Running an analysis

export interface AnalysisJob {
  id: string;
  projectId: string;
  userId: string;
  agent: AnalysisAgent;
  folder: string;
  startedAt: number;
  state: "running" | "done" | "failed" | "cancelled";
  activity: string | null;
  result: AnalysisResult | null;
  error: string | null;
  spec: { source: "repo" | "upload"; path: string | null; content: string };
  child: ChildProcess | null;
}

// Kept on globalThis so a dev-server reload doesn't lose a running job.
const registry = globalThis as typeof globalThis & { __orxAnalysisJobs?: Map<string, AnalysisJob> };
const jobs = (registry.__orxAnalysisJobs ??= new Map());

export function getJob(id: string): AnalysisJob | null {
  for (const [key, job] of jobs) if (job.state !== "running" && Date.now() - job.startedAt > 2 * 60 * 60_000) jobs.delete(key);
  return jobs.get(id) ?? null;
}

function quoteForCmd(arg: string): string {
  return /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function launch(binary: string, args: string[], cwd: string): ChildProcess {
  // The agent's own folder first on PATH: codex is a Node script that needs `node` from the same install.
  const env = { ...process.env, PATH: [dirname(binary), ...searchDirs()].join(delimiter) };
  if (windows && binary.toLowerCase().endsWith(".cmd")) {
    return spawn("cmd.exe", ["/d", "/s", "/c", `"${[binary, ...args].map(quoteForCmd).join(" ")}"`], { cwd, env, windowsVerbatimArguments: true, windowsHide: true });
  }
  return spawn(binary, args, { cwd, env, windowsHide: true });
}

function stop(job: AnalysisJob) {
  const child = job.child;
  if (!child || child.exitCode !== null) return;
  if (windows && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
  else child.kill("SIGTERM");
}

function finish(job: AnalysisJob, answer: unknown | null, failure: string | null) {
  if (job.state !== "running") return;
  if (answer !== null) {
    const read = readAnalysis(answer);
    if ("error" in read) {
      job.state = "failed";
      job.error = read.error;
    } else {
      job.state = "done";
      job.result = read;
    }
  } else {
    job.state = "failed";
    job.error = failure ?? "The agent stopped without an answer.";
  }
  job.child = null;
}

export function startJob(options: {
  projectId: string;
  projectName: string;
  userId: string;
  agent: AnalysisAgent;
  binary: string;
  folder: string;
  input: string;
  spec: AnalysisJob["spec"];
}): AnalysisJob {
  for (const job of jobs.values()) if (job.projectId === options.projectId && job.state === "running") return job;
  const job: AnalysisJob = {
    id: randomUUID(),
    projectId: options.projectId,
    userId: options.userId,
    agent: options.agent,
    folder: options.folder,
    startedAt: Date.now(),
    state: "running",
    activity: null,
    result: null,
    error: null,
    spec: options.spec,
    child: null,
  };
  jobs.set(job.id, job);

  let stderr = "";
  let answer: unknown | null = null;
  let failure: string | null = null;
  let scratch: string | null = null;
  let answerFile = "";

  if (options.agent === "claude") {
    job.child = launch(options.binary, claudeAnalysisArgs(), options.folder);
    let buffer = "";
    job.child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line) continue;
        try {
          const event = JSON.parse(line) as unknown;
          job.activity = claudeActivity(event) ?? job.activity;
          const final = claudeAnswer(event);
          if (final && "answer" in final) answer = final.answer;
          else if (final) failure = final.error;
        } catch {
          // Not a JSON line.
        }
      }
    });
    job.child.stdin?.end(`${analysisPrompt(options.projectName)}\n\n${options.input}`);
  } else {
    scratch = mkdtempSync(join(tmpdir(), "orx-analysis-"));
    const schemaFile = join(scratch, "schema.json");
    answerFile = join(scratch, "answer.json");
    writeFileSync(schemaFile, JSON.stringify(ANALYSIS_SCHEMA));
    job.child = launch(options.binary, codexAnalysisArgs(options.folder, schemaFile, answerFile), options.folder);
    const onOutput = (chunk: Buffer) => {
      const last = chunk.toString("utf8").trim().split("\n").filter(Boolean).pop();
      if (last && last.length < 200 && !last.startsWith("{")) job.activity = last.replace(/\s+/g, " ").slice(0, 90);
    };
    job.child.stdout?.on("data", onOutput);
    job.child.stderr?.on("data", onOutput);
    job.child.stdin?.end(`${analysisPrompt(options.projectName)}\n\n${options.input}`);
  }

  job.child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-2000);
  });
  const timer = setTimeout(() => {
    failure = "The comparison took longer than 20 minutes, so it was stopped.";
    stop(job);
  }, TIME_LIMIT_MS);
  job.child.on("error", (error) => {
    clearTimeout(timer);
    finish(job, null, `The agent couldn't start: ${error.message}`);
  });
  job.child.on("close", (code) => {
    clearTimeout(timer);
    if (options.agent === "codex" && answerFile) {
      try {
        answer = JSON.parse(readFileSync(answerFile, "utf8")) as unknown;
      } catch {
        // No answer written.
      }
    }
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    const lastError = stderr.trim().split("\n").filter(Boolean).pop();
    finish(job, answer, failure ?? (code !== 0 && lastError ? lastError.slice(0, 300) : null));
  });
  return job;
}

export function cancelJob(job: AnalysisJob): void {
  if (job.state !== "running") return;
  job.state = "cancelled";
  stop(job);
}
