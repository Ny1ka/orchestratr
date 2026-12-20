import type { AgentKind, MemberRole, PhaseStatus, TaskStatus } from "@orchestratr/core";

export interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  repo_full_name: string | null;
  default_branch: string;
  template: string;
  current_version: string | null;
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

export interface TaskSummaryRow {
  phase_id: string | null;
  status: TaskStatus;
}

export interface ActiveClaimRow {
  user_id: string;
  agent: AgentKind;
  last_heartbeat: string;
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
