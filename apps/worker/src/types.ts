import type { AgentKind, BounceReport, CheckState } from "@orchestratr/core";

export interface MergeJob {
  id: string;
  state: "queued" | "rebasing" | "checking";
  pr_number: number | null;
  head_sha: string | null;
  base_sha: string | null;
  checks_started_at: string | null;
  attempts: number;
  project: { id: string; name: string; repo: string; default_branch: string; installation_id: number };
  claim: { id: string; branch: string; user_id: string; agent: AgentKind };
  task: { id: string; number: number; title: string; description: string };
}

export interface MergeJobPatch {
  state?: "queued" | "rebasing" | "checking";
  pr_number?: number;
  head_sha?: string;
  base_sha?: string;
  checks_started_at?: string | null;
  locked_until?: string | null;
  attempts?: number;
}

export interface InboxItem {
  id: number;
  event: string;
  payload: Record<string, unknown>;
}

export interface LinkedProject {
  id: string;
  repo: string;
  default_branch: string;
  installation_id: number;
}

export interface ReleaseRecord {
  projectId: string;
  tag: string;
  sha: string;
  changelog: string;
  previousTag: string | null;
  filesChanged: number;
  taskNumbers: number[];
  makeCurrent: boolean;
}

/** Everything the worker reads and writes in the database, always as the service role. */
export interface WorkerStore {
  nextMergeJob(lockSeconds: number): Promise<MergeJob | null>;
  updateMergeJob(id: string, patch: MergeJobPatch): Promise<void>;
  finishMerge(id: string, mergedSha: string): Promise<void>;
  bounceMerge(id: string, report: BounceReport): Promise<void>;
  tasksByNumbers(projectId: string, numbers: number[]): Promise<{ number: number; title: string; description: string }[]>;
  nextInboxItem(): Promise<InboxItem | null>;
  finishInboxItem(id: number, error: string | null): Promise<void>;
  projectsForRepo(repo: string): Promise<LinkedProject[]>;
  releaseTags(projectId: string): Promise<{ tag: string; sha: string }[]>;
  recordRelease(release: ReleaseRecord): Promise<boolean>;
  markBranchMerged(projectId: string, branch: string, sha: string, prNumber: number): Promise<boolean>;
  forgetInstallation(installationId: number): Promise<number>;
  projectsNeedingProtection(): Promise<LinkedProject[]>;
  setProtection(projectId: string, state: "on" | "unavailable" | "failed", note: string | null): Promise<void>;
}

/** How git reaches the repository: a URL plus environment (an auth header) that never lands in argv or on disk. */
export interface RemoteAccess {
  url: string;
  env: Record<string, string>;
}

export type MergeOutcome = { merged: true; sha: string } | { merged: false; message: string };
export type ProtectionOutcome = { state: "on" | "unavailable" | "failed"; note: string | null };

/** The GitHub calls the worker makes for one repository. */
export interface RepoClient {
  remote(): Promise<RemoteAccess>;
  ensurePullRequest(input: { head: string; base: string; title: string; body: string }): Promise<number>;
  listChecks(sha: string): Promise<CheckState[]>;
  requiredChecks(branch: string): Promise<string[]>;
  mergePullRequest(input: { number: number; sha: string; title: string }): Promise<MergeOutcome>;
  protectBranch(branch: string): Promise<ProtectionOutcome>;
}

export interface GitHubConnector {
  forRepo(installationId: number, repo: string): RepoClient;
}
