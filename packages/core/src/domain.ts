export const TASK_STATUSES = ["backlog", "ready", "in_progress", "in_review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  ready: "Ready",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
};

export const MEMBER_ROLES = ["owner", "builder", "viewer"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Owner",
  builder: "Builder",
  viewer: "Viewer",
};

export const AGENT_KINDS = ["claude-code", "codex", "cursor", "human", "other"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export const PHASE_STATUSES = ["upcoming", "current", "done"] as const;
export type PhaseStatus = (typeof PHASE_STATUSES)[number];

export const CLAIM_STATES = ["active", "stale", "released", "merged"] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

export const SYNC_RESULTS = ["clean", "overlap", "conflict"] as const;
export type SyncResult = (typeof SYNC_RESULTS)[number];

export const MERGE_QUEUE_STATES = ["queued", "rebasing", "checking", "merged", "bounced", "cancelled"] as const;
export type MergeQueueState = (typeof MERGE_QUEUE_STATES)[number];

export const EVENT_TYPES = [
  "project_created",
  "member_joined",
  "invite_created",
  "task_created",
  "task_moved",
  "claim_started",
  "claim_released",
  "claim_stale",
  "sync_overlap",
  "sync_conflict",
  "contract_changed",
  "merge_queued",
  "merged",
  "merge_bounced",
  "release_created",
  "phase_completed",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
