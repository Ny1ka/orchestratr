import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { promisify } from "node:util";
import type { RemoteAccess } from "./types";

const run = promisify(execFile);

const BOT_IDENTITY = {
  GIT_AUTHOR_NAME: "Orchestratr",
  GIT_AUTHOR_EMAIL: "queue@orchestratr.invalid",
  GIT_COMMITTER_NAME: "Orchestratr",
  GIT_COMMITTER_EMAIL: "queue@orchestratr.invalid",
};

export class GitCommandError extends Error {
  constructor(
    readonly args: string[],
    readonly code: number,
    readonly stderr: string,
  ) {
    super(`git ${args[0]} failed (${code}): ${stderr.trim().split("\n").slice(-3).join(" ")}`);
  }
}

/**
 * A bare copy of one repository, private to the worker. Nothing here is ever checked out:
 * merges are computed with `git merge-tree` and commits with `git commit-tree`.
 */
export class Mirror {
  constructor(readonly dir: string) {}

  private async git(args: string[], options: { env?: Record<string, string>; allowFailure?: boolean } = {}): Promise<{ stdout: string; code: number }> {
    try {
      const { stdout } = await run("git", args, {
        cwd: this.dir,
        maxBuffer: 64 * 1024 * 1024,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", ...BOT_IDENTITY, ...options.env },
      });
      return { stdout, code: 0 };
    } catch (error) {
      const failure = error as { code?: number; stdout?: string; stderr?: string };
      const code = typeof failure.code === "number" ? failure.code : 1;
      if (options.allowFailure) return { stdout: failure.stdout ?? "", code };
      throw new GitCommandError(args, code, failure.stderr ?? "");
    }
  }

  async ensure(): Promise<void> {
    if (existsSync(`${this.dir}/HEAD`)) return;
    mkdirSync(this.dir, { recursive: true });
    await this.git(["init", "--quiet", "--bare"]);
  }

  /** Fetches the named branches into refs/remotes/origin/*. A branch that doesn't exist is simply left absent. */
  async fetchBranches(remote: RemoteAccess, branches: string[]): Promise<void> {
    await this.ensure();
    for (const branch of branches) {
      const result = await this.git(["fetch", "--quiet", "--no-tags", "--force", remote.url, `+refs/heads/${branch}:refs/remotes/origin/${branch}`], {
        env: remote.env,
        allowFailure: true,
      });
      if (result.code !== 0) await this.git(["update-ref", "-d", `refs/remotes/origin/${branch}`], { allowFailure: true });
    }
  }

  async fetchTags(remote: RemoteAccess, tags: string[]): Promise<void> {
    await this.ensure();
    for (const tag of tags) {
      await this.git(["fetch", "--quiet", "--no-tags", "--force", remote.url, `+refs/tags/${tag}:refs/tags/${tag}`], { env: remote.env, allowFailure: true });
    }
  }

  async resolve(ref: string): Promise<string | null> {
    const result = await this.git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFailure: true });
    return result.code === 0 ? result.stdout.trim() : null;
  }

  async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    return (await this.git(["merge-base", "--is-ancestor", ancestor, descendant], { allowFailure: true })).code === 0;
  }

  async mergeBase(a: string, b: string): Promise<string | null> {
    const result = await this.git(["merge-base", a, b], { allowFailure: true });
    return result.code === 0 ? result.stdout.trim() : null;
  }

  async mergeTree(ours: string, theirs: string): Promise<{ clean: boolean; tree: string; conflictedFiles: string[] }> {
    const result = await this.git(["merge-tree", "--write-tree", "--name-only", "--no-messages", ours, theirs], { allowFailure: true });
    if (result.code !== 0 && result.code !== 1) throw new GitCommandError(["merge-tree"], result.code, result.stdout);
    const [tree = "", ...rest] = result.stdout.split("\n");
    return { clean: result.code === 0, tree: tree.trim(), conflictedFiles: result.code === 1 ? [...new Set(rest.filter(Boolean))] : [] };
  }

  async showFile(tree: string, path: string): Promise<string> {
    return (await this.git(["show", `${tree}:${path}`], { allowFailure: true })).stdout;
  }

  async commitTree(tree: string, parents: string[], message: string): Promise<string> {
    return (await this.git(["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-m", message])).stdout.trim();
  }

  /** Fast-forward push only: if the owner pushed in the meantime this fails, and the job starts over. */
  async pushBranch(remote: RemoteAccess, sha: string, branch: string): Promise<boolean> {
    return (await this.git(["push", "--quiet", remote.url, `${sha}:refs/heads/${branch}`], { env: remote.env, allowFailure: true })).code === 0;
  }

  async diff(from: string, to: string): Promise<string> {
    return (await this.git(["diff", "--unified=0", "--no-color", "--no-ext-diff", from, to])).stdout;
  }

  async filesChanged(from: string | null, to: string): Promise<number> {
    const args = from ? ["diff", "--name-only", from, to] : ["ls-tree", "-r", "--name-only", to];
    return (await this.git(args)).stdout.split("\n").filter(Boolean).length;
  }

  /** Commit subjects in a range (oldest first), optionally only those touching some paths. */
  async log(range: string, paths: string[] = [], limit = 200): Promise<{ sha: string; subject: string }[]> {
    const args = ["log", "--reverse", `--max-count=${limit}`, "--format=%H%x1f%s", range];
    if (paths.length > 0) args.push("--", ...paths);
    const { stdout } = await this.git(args, { allowFailure: true });
    return stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha = "", subject = ""] = line.split("\x1f");
        return { sha, subject };
      });
  }
}
