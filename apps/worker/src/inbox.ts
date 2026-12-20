import { buildChangelog, compareVersionTags, taskNumberFromSubject } from "@orchestratr/core";
import type { Mirror } from "./mirror";
import type { GitHubConnector, InboxItem, LinkedProject, WorkerStore } from "./types";

export interface InboxDeps {
  store: WorkerStore;
  github: GitHubConnector;
  mirror(projectId: string): Mirror;
  log(message: string): void;
}

type Payload = Record<string, unknown>;

function object(value: unknown): Payload {
  return value && typeof value === "object" ? (value as Payload) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Applies one GitHub webhook delivery. Events Orchestratr doesn't use are acknowledged and ignored. */
export async function processInboxItem(item: InboxItem, deps: InboxDeps): Promise<void> {
  const payload = item.payload;
  const repo = text(object(payload.repository).full_name);

  if (item.event === "installation" && (payload.action === "deleted" || payload.action === "suspend")) {
    const installationId = Number(object(payload.installation).id);
    if (Number.isFinite(installationId)) {
      const unlinked = await deps.store.forgetInstallation(installationId);
      deps.log(`installation ${installationId} ${String(payload.action)}: unlinked ${unlinked} project(s)`);
    }
    return;
  }

  if (item.event === "push" && repo) {
    const ref = text(payload.ref) ?? "";
    if (ref.startsWith("refs/tags/") && payload.deleted !== true) {
      const tag = ref.slice("refs/tags/".length);
      for (const project of await deps.store.projectsForRepo(repo)) await recordRelease(project, tag, deps);
    }
    return;
  }

  if (item.event === "pull_request" && repo && payload.action === "closed") {
    const pr = object(payload.pull_request);
    const branch = text(object(pr.head).ref);
    const mergedSha = text(pr.merge_commit_sha);
    if (pr.merged !== true || !branch?.startsWith("orx/") || !mergedSha) return;
    for (const project of await deps.store.projectsForRepo(repo)) {
      if (text(object(pr.base).ref) !== project.default_branch) continue;
      if (await deps.store.markBranchMerged(project.id, branch, mergedSha, Number(pr.number))) {
        deps.log(`${repo}: ${branch} was merged on GitHub outside the queue`);
      }
    }
  }
}

/** A new tag becomes a release whose changelog lists the tasks merged since the previous release. */
export async function recordRelease(project: LinkedProject, tag: string, deps: InboxDeps): Promise<boolean> {
  const client = deps.github.forRepo(project.installation_id, project.repo);
  const mirror = deps.mirror(project.id);
  const remote = await client.remote();
  const known = await deps.store.releaseTags(project.id);
  if (known.some((release) => release.tag === tag)) return false;

  const previous = known.filter((release) => compareVersionTags(release.tag, tag) < 0).sort((a, b) => compareVersionTags(b.tag, a.tag))[0] ?? null;
  await mirror.fetchTags(remote, previous ? [tag, previous.tag] : [tag]);
  const sha = await mirror.resolve(`refs/tags/${tag}`);
  if (!sha) throw new Error(`Tag ${tag} is not on ${project.repo}`);
  const previousSha = previous ? await mirror.resolve(`refs/tags/${previous.tag}`) : null;

  const commits = await mirror.log(previousSha ? `${previousSha}..${sha}` : sha, [], 500);
  const numbers: number[] = [];
  let otherCommits = 0;
  for (const commit of commits) {
    const number = taskNumberFromSubject(commit.subject);
    if (number !== null) {
      if (!numbers.includes(number)) numbers.push(number);
    } else if (!commit.subject.startsWith("Merge ")) {
      otherCommits += 1;
    }
  }
  const tasks = numbers.length > 0 ? await deps.store.tasksByNumbers(project.id, numbers) : [];
  const ordered = numbers.map((number) => tasks.find((task) => task.number === number)).filter((task) => task !== undefined);

  const recorded = await deps.store.recordRelease({
    projectId: project.id,
    tag,
    sha,
    changelog: buildChangelog(ordered, otherCommits),
    previousTag: previous?.tag ?? null,
    filesChanged: await mirror.filesChanged(previousSha, sha),
    taskNumbers: ordered.map((task) => task.number),
    makeCurrent: known.every((release) => compareVersionTags(release.tag, tag) < 0),
  });
  if (recorded) deps.log(`${project.repo}: release ${tag} with ${ordered.length} task(s)`);
  return recorded;
}

/** Turns on branch protection for newly linked projects: pull requests only, for everyone, admins included. */
export async function protectLinkedProjects(deps: Pick<InboxDeps, "store" | "github" | "log">): Promise<void> {
  for (const project of await deps.store.projectsNeedingProtection()) {
    const outcome = await deps.github.forRepo(project.installation_id, project.repo).protectBranch(project.default_branch);
    await deps.store.setProtection(project.id, outcome.state, outcome.note);
    deps.log(`${project.repo}: branch protection ${outcome.state}${outcome.note ? ` (${outcome.note})` : ""}`);
  }
}
