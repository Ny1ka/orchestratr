// Writing Orchestratr's setup files into a repository as one commit, through GitHub's contents and git APIs. The
// transport is passed in, so tests drive it with a fake GitHub. Runs under Deno (the Edge Function) and Node (tests).
import type { RepoFileChange } from "../../../packages/core/src/repo-setup.ts";

export interface GitHubFiles {
  /** A request against https://api.github.com/repos/<owner>/<name><path>. */
  request(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}

export interface CommitPlan {
  branch: string;
  /** Every path the plan reads. */
  paths: string[];
  plan(read: (path: string) => string | null): RepoFileChange[];
  message: string;
}

const ATTEMPTS = 3;

function decode(base64: string): string {
  const binary = atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

function encode(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function refPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

function filePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function field(body: unknown, ...keys: string[]): unknown {
  let value = body;
  for (const key of keys) value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return value;
}

function refused(what: string, response: { status: number; body: unknown }): Error {
  const message = field(response.body, "message");
  return new Error(`GitHub refused ${what} (HTTP ${response.status}${typeof message === "string" ? `: ${message}` : ""}).`);
}

/** Commits what the plan wants to change on the branch. Returns committed: false when nothing needed changing. */
export async function commitFiles(files: GitHubFiles, plan: CommitPlan): Promise<{ committed: boolean }> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const head = await files.request("GET", `/git/ref/heads/${refPath(plan.branch)}`);
    // A brand-new repository has no commits, and GitHub's git API can't build on nothing: the contents API makes the
    // first commit, with the first file, and the rest follow on top of it.
    if (head.status === 409 || head.status === 404) {
      const [first] = plan.plan(() => null).filter((change) => change.content !== undefined);
      if (!first) return { committed: false };
      const created = await files.request("PUT", `/contents/${filePath(first.path)}`, {
        message: plan.message,
        content: encode(first.content!),
        branch: plan.branch,
      });
      if (created.status !== 201 && created.status !== 200) throw refused("the setup commit", created);
      continue;
    }
    if (head.status !== 200) throw refused(`to read ${plan.branch}`, head);
    const headSha = field(head.body, "object", "sha");
    if (typeof headSha !== "string") throw new Error(`GitHub didn't say where ${plan.branch} is.`);

    const current = new Map<string, string | null>();
    const notFiles = new Set<string>();
    for (const path of plan.paths) {
      const response = await files.request("GET", `/contents/${filePath(path)}?ref=${headSha}`);
      if (response.status === 404) {
        current.set(path, null);
      } else if (response.status === 200 && field(response.body, "type") === "file" && typeof field(response.body, "content") === "string") {
        current.set(path, decode(field(response.body, "content") as string));
      } else if (response.status === 200) {
        // A folder, a link or a file too big to read: never write over it.
        notFiles.add(path);
        current.set(path, "");
      } else {
        throw refused(`to read ${path}`, response);
      }
    }

    const changes = plan.plan((path) => current.get(path) ?? null).filter((change) => change.content !== undefined && !notFiles.has(change.path));
    if (changes.length === 0) return { committed: false };

    const commit = await files.request("GET", `/git/commits/${headSha}`);
    const baseTree = field(commit.body, "tree", "sha");
    if (commit.status !== 200 || typeof baseTree !== "string") throw refused(`to read ${plan.branch}`, commit);
    const tree = await files.request("POST", "/git/trees", {
      base_tree: baseTree,
      tree: changes.map((change) => ({ path: change.path, mode: "100644", type: "blob", content: change.content })),
    });
    const treeSha = field(tree.body, "sha");
    if (tree.status !== 201 || typeof treeSha !== "string") throw refused("the setup files", tree);
    const created = await files.request("POST", "/git/commits", { message: plan.message, tree: treeSha, parents: [headSha] });
    const commitSha = field(created.body, "sha");
    if (created.status !== 201 || typeof commitSha !== "string") throw refused("the setup commit", created);
    const moved = await files.request("PATCH", `/git/refs/heads/${refPath(plan.branch)}`, { sha: commitSha, force: false });
    if (moved.status === 200) return { committed: true };
    // Someone pushed meanwhile: plan again on top of their commit.
    if (moved.status === 422 && /fast.forward/i.test(String(field(moved.body, "message")))) continue;
    throw refused(`to update ${plan.branch}`, moved);
  }
  throw new Error(`${plan.branch} kept moving while Orchestratr was adding its files. Try again.`);
}
