import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(
    readonly args: string[],
    readonly code: number,
    readonly stdout: string,
    readonly stderr: string,
  ) {
    super(`git ${args.join(" ")} failed (${code}): ${stderr.trim() || stdout.trim()}`);
  }
}

/**
 * Git exports GIT_DIR, GIT_INDEX_FILE and friends to hooks. orx always runs git with an explicit working
 * directory, so drop them; otherwise a hook's git commands could act on the wrong worktree.
 */
function gitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY"]) delete env[name];
  return env;
}

export interface GitResult {
  stdout: string;
  stderr: string;
  code: number;
}

/** A thin wrapper over the user's own `git`, run in one working directory. */
export class Git {
  constructor(readonly cwd: string) {}

  at(cwd: string): Git {
    return new Git(cwd);
  }

  async raw(args: string[], options: { allowFailure?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<GitResult> {
    try {
      const { stdout, stderr } = await execFileAsync("git", args, {
        cwd: this.cwd,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...gitEnvironment(), GIT_TERMINAL_PROMPT: "0", ...options.env },
      });
      return { stdout, stderr, code: 0 };
    } catch (error) {
      const failure = error as { code?: number | string; stdout?: string; stderr?: string };
      const code = typeof failure.code === "number" ? failure.code : 1;
      const result = { stdout: failure.stdout ?? "", stderr: failure.stderr ?? String(error), code };
      if (options.allowFailure) return result;
      throw new GitError(args, code, result.stdout, result.stderr);
    }
  }

  async run(args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
    return (await this.raw(args, env ? { env } : {})).stdout.trim();
  }

  async lines(args: string[]): Promise<string[]> {
    return (await this.run(args)).split("\n").filter(Boolean);
  }

  async refExists(ref: string): Promise<boolean> {
    return (await this.raw(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFailure: true })).code === 0;
  }

  async revParse(ref: string): Promise<string> {
    return this.run(["rev-parse", ref]);
  }

  async currentBranch(): Promise<string | null> {
    const result = await this.raw(["symbolic-ref", "--quiet", "--short", "HEAD"], { allowFailure: true });
    return result.code === 0 ? result.stdout.trim() : null;
  }

  async topLevel(): Promise<string> {
    return this.run(["rev-parse", "--show-toplevel"]);
  }

  async commonDir(): Promise<string> {
    return this.run(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  }

  async gitPath(name: string): Promise<string> {
    return this.run(["rev-parse", "--path-format=absolute", "--git-path", name]);
  }

  /** Tracked changes, staged or not, plus untracked files. */
  async dirtyFiles(): Promise<string[]> {
    // Not trimmed: the first status column is often a space.
    const { stdout } = await this.raw(["status", "--porcelain=v1", "--untracked-files=all"]);
    return stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3).replace(/^.* -> /, ""));
  }

  async changedSince(base: string, head = "HEAD"): Promise<string[]> {
    return this.lines(["diff", "--name-only", `${base}...${head}`]);
  }

  async countCommits(range: string): Promise<number> {
    return Number(await this.run(["rev-list", "--count", range]));
  }

  async mergeBase(a: string, b: string): Promise<string | null> {
    const result = await this.raw(["merge-base", a, b], { allowFailure: true });
    return result.code === 0 ? result.stdout.trim() : null;
  }

  /**
   * Dry-run merge with `git merge-tree --write-tree` (git 2.38+). Nothing in the working tree changes.
   * Returns the conflicted paths and the resulting tree, whose conflicted files carry conflict markers.
   */
  async mergeTree(ours: string, theirs: string): Promise<{ clean: boolean; tree: string; conflictedFiles: string[] }> {
    const result = await this.raw(["merge-tree", "--write-tree", "--name-only", "--no-messages", ours, theirs], { allowFailure: true });
    if (result.code !== 0 && result.code !== 1) throw new GitError(["merge-tree", ours, theirs], result.code, result.stdout, result.stderr);
    const [tree = "", ...rest] = result.stdout.split("\n");
    const conflictedFiles = result.code === 1 ? [...new Set(rest.filter(Boolean))] : [];
    return { clean: result.code === 0, tree: tree.trim(), conflictedFiles };
  }

  async showFile(tree: string, path: string): Promise<string> {
    return (await this.raw(["show", `${tree}:${path}`], { allowFailure: true })).stdout;
  }
}

/** `git merge-tree --write-tree` arrived in git 2.38. */
export async function gitVersionSupportsMergeTree(git: Git): Promise<boolean> {
  const version = await git.run(["--version"]);
  const match = /(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > 2 || (major === 2 && minor >= 38);
}
