import type { AgentKind, MemberRole, SpecPlan, SyncResult, TaskStatus } from "@orchestratr/core";

export interface ProjectSummary {
  id: string;
  name: string;
  slug: string;
  repo: string | null;
  defaultBranch: string;
  template: string;
}

export interface ActiveWork {
  claim_id: string;
  task_id: string;
  number: number;
  title: string;
  user_id: string;
  user_name: string;
  agent: AgentKind;
  branch: string;
  started_at: string;
  last_heartbeat: string;
  progress_note: string | null;
  globs: string[];
}

export interface TaskListing {
  task_id: string;
  number: number;
  title: string;
  status: TaskStatus;
  description: string;
  phase: string | null;
  assignee: string | null;
  areas: string[];
  claimed_by: string | null;
}

export interface ContractChangeListing {
  id: string;
  kind: string;
  name: string;
  summary: string;
  by: string;
  task: string;
  at: string;
  acknowledged: boolean;
}

export interface ProjectContext {
  project: { id: string; name: string; slug: string; version: string | null; default_branch: string; template: string; repo: string | null };
  my_role: MemberRole | null;
  phases: { name: string; status: string; target_date: string | null }[];
  areas: { name: string; globs: string[]; exclusive: boolean }[];
  active_work: ActiveWork[];
  contract_changes: ContractChangeListing[];
}

export interface MergeStatus {
  entry_id: string;
  claim_id: string;
  state: "queued" | "rebasing" | "checking" | "merged" | "bounced" | "cancelled";
  position: number;
  pr_number: number | null;
  report: { reason?: string; summary?: string; files?: string[]; hunks?: Record<string, string>; otherTasks?: { number: number; title: string; description: string }[]; recentCommits?: { sha: string; subject: string }[]; failedChecks?: string[] };
  updated_at: string;
}

export interface LastMerge {
  entry_id: string;
  claim_id: string;
  sha: string | null;
  at: string;
  number: number;
  title: string;
  by: string;
}

export interface Suggestion {
  task_id: string;
  number: number;
  title: string;
}

export type ClaimResult =
  | { status: "claimed"; claim_id: string; lease_id: string; project_id: string; task_id: string; number: number; title: string; branch: string; globs: string[] }
  | { status: "already_yours"; claim_id: string; branch: string }
  | { status: "taken"; claimant: string; claimed_at?: string; branch?: string; suggestion: Suggestion | null }
  | { status: "area_locked"; area: string; claimant: string; suggestion: Suggestion | null }
  | { status: "unavailable"; reason: string; suggestion: Suggestion | null };

export interface ClaimRequest {
  taskId: string;
  agent: AgentKind;
  branch: string;
  worktreePath: string | null;
  globs: string[];
}

export interface SyncReportRecord {
  projectId: string;
  claimId: string;
  baseSha: string;
  result: SyncResult;
  details: Record<string, unknown>;
}

export interface ContractChangeRecord {
  projectId: string;
  claimId: string;
  kind: string;
  name: string;
  summary: string;
}

export interface ProjectSpec {
  source: "repo" | "upload" | "agent";
  path: string | null;
  content: string;
  imported_at: string;
}

export interface PlanImportSummary {
  phases_added: number;
  phases_replaced: number;
  tasks_added: number;
  tasks_advanced: number;
  tasks_unchanged: number;
  /** Only when reading the spec again (replace_earlier). */
  tasks_moved?: number;
  tasks_removed?: number;
  tasks_kept?: number;
  phases_removed?: number;
}

/** Everything the CLI and MCP server need from the Orchestratr server. Implemented over Supabase, and over PGlite in tests. */
export interface CoordinationApi {
  currentUserId(): Promise<string>;
  findProjects(slug?: string): Promise<ProjectSummary[]>;
  projectContext(projectId: string): Promise<ProjectContext>;
  listTasks(projectId: string, statuses?: TaskStatus[]): Promise<TaskListing[]>;
  activeWork(projectId: string): Promise<ActiveWork[]>;
  claimTask(request: ClaimRequest): Promise<ClaimResult>;
  releaseClaim(claimId: string): Promise<void>;
  heartbeat(claimIds: string[]): Promise<number>;
  declareFiles(claimId: string, globs: string[]): Promise<string[]>;
  recordSyncReport(record: SyncReportRecord): Promise<void>;
  recordContractChange(record: ContractChangeRecord): Promise<void>;
  acknowledgeContractChanges(ids: string[]): Promise<void>;
  logProgress(claimId: string, note: string): Promise<void>;
  updateTask(taskId: string, changes: { status?: TaskStatus; description?: string }): Promise<void>;
  requestMerge(claimId: string): Promise<number>;
  /** Where the caller's own claims stand in the merge queue (last 7 days), newest first. */
  myMergeStatus(projectId: string): Promise<MergeStatus[]>;
  /** The newest merge onto the default branch, so everyone knows when main moved. */
  lastMerge(projectId: string): Promise<LastMerge | null>;
  /** The spec last imported into the project, if any. */
  getSpec(projectId: string): Promise<ProjectSpec | null>;
  /** Merges a plan into the board: new phases and tasks are added, matching tasks only move forward. Owners and builders only. */
  importPlan(projectId: string, plan: SpecPlan, spec?: { source: ProjectSpec["source"]; path: string | null; content: string }, replaceEarlier?: boolean): Promise<PlanImportSummary>;
  /** Calls onChange whenever claims, leases, sync reports, contract changes or the merge queue change. Returns an unsubscribe function. */
  subscribe(projectId: string, onChange: () => void): () => void;
}
