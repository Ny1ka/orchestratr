import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { ActiveClaimRow, InviteRow, MemberRow, PhaseRow, ProjectRow, TaskSummaryRow, UserRow } from "@/lib/types";

const PRESENCE_WINDOW_MS = 5 * 60 * 1000;

export const getCurrentUser = cache(async (): Promise<UserRow | null> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return null;
  const { data } = await supabase.from("users").select("id, github_login, display_name, avatar_url").eq("id", userId).maybeSingle();
  if (data) return data as UserRow;
  const metadata = (claimsData.claims.user_metadata ?? {}) as Record<string, unknown>;
  const login = typeof metadata.user_name === "string" ? metadata.user_name : null;
  return {
    id: userId,
    github_login: login,
    display_name: (typeof metadata.full_name === "string" && metadata.full_name) || login || claimsData.claims.email || "You",
    avatar_url: typeof metadata.avatar_url === "string" ? metadata.avatar_url : null,
  };
});

export async function requireUser(): Promise<UserRow> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export const getMyProjects = cache(async (): Promise<ProjectRow[]> => {
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, slug, repo_full_name, default_branch, template, current_version, memberships!inner(user_id)")
    .eq("memberships.user_id", user.id)
    .order("name");
  if (error) throw error;
  return (data ?? []).map(({ memberships: _memberships, ...project }) => project as ProjectRow);
});

export const getProjectBySlug = cache(async (slug: string): Promise<ProjectRow> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, slug, repo_full_name, default_branch, template, current_version")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  return data as ProjectRow;
});

export const getMembers = cache(async (projectId: string): Promise<MemberRow[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memberships")
    .select("role, joined_at, user:users(id, github_login, display_name, avatar_url)")
    .eq("project_id", projectId)
    .order("joined_at");
  if (error) throw error;
  return (data ?? []) as unknown as MemberRow[];
});

export async function getMyRole(projectId: string): Promise<MemberRow["role"] | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const members = await getMembers(projectId);
  return members.find((member) => member.user.id === user.id)?.role ?? null;
}

export async function getPhasesWithTasks(projectId: string): Promise<{ phases: PhaseRow[]; tasks: TaskSummaryRow[] }> {
  const supabase = await createClient();
  const [phases, tasks] = await Promise.all([
    supabase.from("phases").select("id, name, order, weight, target_date, status").eq("project_id", projectId).order("order"),
    supabase.from("tasks").select("phase_id, status").eq("project_id", projectId),
  ]);
  if (phases.error) throw phases.error;
  if (tasks.error) throw tasks.error;
  return { phases: (phases.data ?? []) as PhaseRow[], tasks: (tasks.data ?? []) as TaskSummaryRow[] };
}

export async function getLiveUserIds(projectId: string): Promise<Set<string>> {
  const supabase = await createClient();
  const since = new Date(Date.now() - PRESENCE_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("claims")
    .select("user_id, agent, last_heartbeat")
    .eq("project_id", projectId)
    .eq("state", "active")
    .gte("last_heartbeat", since);
  if (error) throw error;
  return new Set(((data ?? []) as ActiveClaimRow[]).map((claim) => claim.user_id));
}

export async function getInvites(projectId: string): Promise<InviteRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invites")
    .select("id, role, expires_at, max_uses, uses, revoked_at, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as InviteRow[];
}
