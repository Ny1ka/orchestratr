import { execFileSync } from "node:child_process";
import type { BounceReport, CheckState } from "@orchestratr/core";
import type { TestServer } from "../../../packages/cli/test/pglite-api";
import type {
  GitHubConnector,
  InboxItem,
  LinkedProject,
  MergeJob,
  MergeJobPatch,
  MergeOutcome,
  ProtectionOutcome,
  ReleaseRecord,
  RepoClient,
  WorkerStore,
} from "../src/types";

const GITHUB_IDENTITY = {
  GIT_AUTHOR_NAME: "GitHub",
  GIT_AUTHOR_EMAIL: "noreply@github.com",
  GIT_COMMITTER_NAME: "GitHub",
  GIT_COMMITTER_EMAIL: "noreply@github.com",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GITHUB_IDENTITY } }).trim();
}

export interface FakePullRequest {
  number: number;
  head: string;
  base: string;
  title: string;
  body: string;
  merged: boolean;
}

/** GitHub stood in for by the test's bare origin repository: pull requests, checks and squash merges. */
export class FakeGitHub implements GitHubConnector {
  readonly pulls: FakePullRequest[] = [];
  checksBySha = new Map<string, CheckState[]>();
  defaultChecks: CheckState[] = [];
  required: string[] = [];
  protection: ProtectionOutcome = { state: "on", note: null };
  refuseMerges = 0;

  constructor(readonly origin: string) {}

  forRepo(): RepoClient {
    return {
      remote: async () => ({ url: this.origin, env: {} }),
      ensurePullRequest: async (input) => {
        const open = this.pulls.find((pull) => pull.head === input.head && !pull.merged);
        if (open) return open.number;
        const pull = { number: this.pulls.length + 1, ...input, merged: false };
        this.pulls.push(pull);
        return pull.number;
      },
      listChecks: async (sha) => this.checksBySha.get(sha) ?? this.defaultChecks,
      requiredChecks: async () => this.required,
      mergePullRequest: async (input): Promise<MergeOutcome> => {
        if (this.refuseMerges > 0) {
          this.refuseMerges -= 1;
          return { merged: false, message: "Base branch was modified. Review and try the merge again." };
        }
        const pull = this.pulls.find((entry) => entry.number === input.number);
        if (!pull || pull.merged) return { merged: false, message: "Pull request is not mergeable" };
        const tip = git(this.origin, "rev-parse", `refs/heads/${pull.head}`);
        if (tip !== input.sha) return { merged: false, message: "Head branch was modified. Review and try the merge again." };
        const main = git(this.origin, "rev-parse", `refs/heads/${pull.base}`);
        const tree = git(this.origin, "merge-tree", "--write-tree", main, tip).split("\n")[0]!;
        const squash = git(this.origin, "commit-tree", tree, "-p", main, "-m", input.title);
        git(this.origin, "update-ref", `refs/heads/${pull.base}`, squash, main);
        pull.merged = true;
        return { merged: true, sha: squash };
      },
      protectBranch: async () => this.protection,
    };
  }
}

/** The worker's store over the test database, as the service role. */
export class PgliteWorkerStore implements WorkerStore {
  constructor(private readonly server: TestServer) {}

  private async value<T>(sql: string, params: unknown[]): Promise<T> {
    const result = await this.server.service((db) => db.query<{ value: T }>(sql, params));
    return result.rows[0]!.value;
  }

  nextMergeJob(lockSeconds: number): Promise<MergeJob | null> {
    return this.value(`select public.merge_queue_next($1) as value`, [lockSeconds]);
  }

  async updateMergeJob(id: string, patch: MergeJobPatch): Promise<void> {
    const entries = Object.entries(patch);
    if (entries.length === 0) return;
    const sets = entries.map(([key], index) => `${key} = $${index + 2}${key === "state" ? "::public.merge_queue_state" : ""}`);
    await this.server.service((db) => db.query(`update public.merge_queue set ${sets.join(", ")} where id = $1`, [id, ...entries.map(([, value]) => value)]));
    this.server.changed(await this.projectOfEntry(id));
  }

  async finishMerge(id: string, mergedSha: string): Promise<void> {
    const project = await this.projectOfEntry(id);
    await this.server.service((db) => db.query(`select public.merge_queue_finish($1, $2)`, [id, mergedSha]));
    this.server.changed(project);
  }

  async bounceMerge(id: string, report: BounceReport): Promise<void> {
    const project = await this.projectOfEntry(id);
    await this.server.service((db) => db.query(`select public.merge_queue_bounce($1, $2)`, [id, JSON.stringify(report)]));
    this.server.changed(project);
  }

  async tasksByNumbers(projectId: string, numbers: number[]) {
    const result = await this.server.service((db) =>
      db.query<{ number: number; title: string; description: string }>(
        `select number, title, description from public.tasks where project_id = $1 and number = any($2::int[]) order by number`,
        [projectId, numbers],
      ),
    );
    return result.rows;
  }

  async nextInboxItem(): Promise<InboxItem | null> {
    const result = await this.server.service((db) =>
      db.query<InboxItem>(`select id::int as id, event, payload from public.github_inbox where processed_at is null order by id limit 1`),
    );
    return result.rows[0] ?? null;
  }

  async finishInboxItem(id: number, error: string | null): Promise<void> {
    await this.server.service((db) => db.query(`update public.github_inbox set processed_at = now(), error = $2 where id = $1`, [id, error]));
  }

  private async linked(where: string, params: unknown[]): Promise<LinkedProject[]> {
    const result = await this.server.service((db) =>
      db.query<LinkedProject>(
        `select id, repo_full_name as repo, default_branch, github_installation_id::int as installation_id from public.projects
         where github_installation_id is not null and repo_full_name is not null and ${where}`,
        params,
      ),
    );
    return result.rows;
  }

  projectsForRepo(repo: string): Promise<LinkedProject[]> {
    return this.linked(`lower(repo_full_name) = lower($1)`, [repo]);
  }

  projectsNeedingProtection(): Promise<LinkedProject[]> {
    return this.linked(`github_protection is null`, []);
  }

  async setProtection(projectId: string, state: "on" | "unavailable" | "failed", note: string | null): Promise<void> {
    await this.server.service((db) =>
      db.query(`update public.projects set github_protection = $2, github_protection_note = $3 where id = $1`, [projectId, state, note]),
    );
  }

  async releaseTags(projectId: string): Promise<{ tag: string; sha: string }[]> {
    const result = await this.server.service((db) => db.query<{ tag: string; sha: string }>(`select tag, sha from public.releases where project_id = $1`, [projectId]));
    return result.rows;
  }

  recordRelease(release: ReleaseRecord): Promise<boolean> {
    return this.value(`select public.record_release($1, $2, $3, $4, $5, $6, $7::int[], $8) as value`, [
      release.projectId,
      release.tag,
      release.sha,
      release.changelog,
      release.previousTag,
      release.filesChanged,
      release.taskNumbers,
      release.makeCurrent,
    ]);
  }

  async markBranchMerged(projectId: string, branch: string, sha: string, prNumber: number): Promise<boolean> {
    const merged = await this.value<boolean>(`select public.mark_branch_merged($1, $2, $3, $4) as value`, [projectId, branch, sha, prNumber]);
    this.server.changed(projectId);
    return merged;
  }

  forgetInstallation(installationId: number): Promise<number> {
    return this.value(`select public.forget_github_installation($1) as value`, [installationId]);
  }

  private async projectOfEntry(id: string): Promise<string> {
    const result = await this.server.db.query<{ project_id: string }>(`select project_id from public.merge_queue where id = $1`, [id]);
    return result.rows[0]!.project_id;
  }
}
