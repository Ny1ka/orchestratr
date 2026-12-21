import type { GitHubIssueRow, GitHubMilestoneRow, GitHubPullRow } from "@orchestratr/core";
import type { AgentKind, MemberRole, PhaseStatus, SyncResult, TaskStatus } from "@orchestratr/core";

export interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  repo_full_name: string | null;
  default_branch: string;
  template: string;
  current_version: string | null;
  github_installation_id: number | null;
  /** Branch protection on the default branch: on, unavailable (plan or permission), failed, or not yet tried. */
  github_protection: "on" | "unavailable" | "failed" | null;
  github_protection_note: string | null;
  /** When Orchestratr's setup commit landed in the repo; null until it has. */
  repo_setup_at: string | null;
  /** Why the setup commit didn't land, when it didn't. */
  repo_setup_note: string | null;
  /** Set while an owner's request to delete the project waits for the team. */
  deletion_requested_at: string | null;
  deletion_requested_by: string | null;
  created_at?: string;
  /** When the copy of the repository's issues was last filled in by a full sync; null before the first. */
  github_synced_at?: string | null;
  /** Why the last sync didn't work, when it didn't. */
  github_sync_note?: string | null;
}

/** One of the person's projects, for their account settings. */
export interface MyProjectRow {
  id: string;
  name: string;
  slug: string;
  role: "owner" | "builder" | "viewer";
  memberCount: number;
  ownerCount: number;
}

export interface DeletedProjectRow {
  id: string;
  name: string;
  slug: string;
  deleted_at: string;
  purge_after: string;
}

export interface GitHubConnectionRow {
  installation_id: number;
  account_login: string;
  owned: boolean;
}

export interface UserRow {
  id: string;
  github_login: string | null;
  display_name: string;
  avatar_url: string | null;
}

export interface MemberRow {
  role: MemberRole;
  joined_at: string;
  user: UserRow;
}

export interface PhaseRow {
  id: string;
  name: string;
  order: number;
  weight: number;
  target_date: string | null;
  status: PhaseStatus;
}

export interface AreaRow {
  id: string;
  name: string;
  globs: string[];
  exclusive: boolean;
}

export interface TaskRow {
  id: string;
  number: number;
  title: string;
  description: string;
  status: TaskStatus;
  order: number;
  phase_id: string | null;
  area_ids: string[];
  assignee_id: string | null;
  updated_at: string;
}

export interface ClaimRow {
  id: string;
  task_id: string;
  user_id: string;
  agent: AgentKind;
  branch: string;
  started_at: string;
  last_heartbeat: string;
}

export interface SyncReportRow {
  claim_id: string;
  result: SyncResult;
  details_json: { files?: string[] } & Record<string, unknown>;
  created_at: string;
}

export type MergeQueueState = "queued" | "rebasing" | "checking" | "merged" | "bounced" | "cancelled";

export interface MergeQueueRow {
  claim_id: string;
  position: number;
  state: MergeQueueState;
  updated_at: string;
}

export interface ReleaseRow {
  id: string;
  tag: string;
  sha: string;
  changelog_md: string;
  previous_tag: string | null;
  files_changed: number | null;
  task_numbers: number[];
  created_at: string;
}

export interface EventRow {
  id: number;
  type: string;
  actor_id: string | null;
  payload_json: Record<string, unknown>;
  created_at: string;
}

export interface InviteRow {
  id: string;
  role: MemberRole;
  expires_at: string;
  max_uses: number | null;
  uses: number;
  revoked_at: string | null;
  created_at: string;
}

/** Everything the project views are built from. Loaded from Supabase, or from fixtures in dev preview. */
export interface ProjectSnapshot {
  project: ProjectRow;
  members: MemberRow[];
  phases: PhaseRow[];
  areas: AreaRow[];
  tasks: TaskRow[];
  claims: ClaimRow[];
  syncReports: SyncReportRow[];
  mergeQueue: MergeQueueRow[];
  events: EventRow[];
  /** The copy of the GitHub repository's work (empty until the first sync). */
  issues: GitHubIssueRow[];
  pulls: GitHubPullRow[];
  milestones: GitHubMilestoneRow[];
}

/** What the People view needs beyond the snapshot: recent finishing events and which agents each person has used. */
export interface PeopleActivity {
  agentHistory: { user_id: string; agent: ClaimRow["agent"] }[];
  recentEvents: EventRow[];
}

/** The spec last imported into a project's board. */
export interface ImportedSpec {
  source: "repo" | "upload" | "agent";
  path: string | null;
  imported_at: string;
}
