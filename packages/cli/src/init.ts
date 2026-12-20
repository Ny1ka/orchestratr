import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { planRepoSetup, type RepoFileChange } from "@orchestratr/core";
import type { Repo } from "./config";
import { gitHookScript, isManagedHook } from "./hooks";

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

/** Writes what the shared setup plan says (the same files the GitHub setup commits), merging into existing files. */
function applyPlan(root: string, changes: RepoFileChange[]): InitChange[] {
  return changes.map(({ path, action, content, note }) => {
    if (content !== undefined) writeIfChanged(join(root, path), content, readOrNull(join(root, path)));
    return { path, action, ...(note ? { note } : {}) };
  });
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

export interface SetUpOptions {
  projectName: string;
  slug: string;
  defaultBranch: string;
  template?: string;
  /** Write the template's starter files (default on). */
  scaffold?: boolean;
}

export async function setUpRepo(repo: Repo, options: SetUpOptions): Promise<InitChange[]> {
  const plan = planRepoSetup((path) => readOrNull(join(repo.root, path)), {
    projectName: options.projectName,
    slug: options.slug,
    defaultBranch: options.defaultBranch,
    template: options.template,
    scaffold: options.scaffold !== false,
  });
  return [...applyPlan(repo.root, plan), ...(await installGitHooks(repo))];
}
