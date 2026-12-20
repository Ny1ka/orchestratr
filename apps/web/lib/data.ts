import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import type { SetupFacts } from "@orchestratr/core";
import { createClient } from "@/lib/supabase/server";
import type {
  AreaRow,
  ClaimRow,
  DeletedProjectRow,
  GitHubConnectionRow,
  MyProjectRow,
  EventRow,
  InviteRow,
  MemberRow,
  MergeQueueRow,
  PeopleActivity,
  PhaseRow,
  ProjectRow,
  ProjectSnapshot,
  ReleaseRow,
  SyncReportRow,
  TaskRow,
  UserRow,
} from "@/lib/types";

const PROJECT_COLUMNS =
  "id, name, slug, repo_full_name, default_branch, template, current_version, github_installation_id, github_protection, github_protection_note, repo_setup_at, repo_setup_note, deletion_requested_at, deletion_requested_by, created_at";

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
    .select(`${PROJECT_COLUMNS}, memberships!inner(user_id)`)
    .eq("memberships.user_id", user.id)
    .order("name");
  if (error) throw error;
  return (data ?? []).map(({ memberships: _memberships, ...project }) => project as ProjectRow);
});

export const getProjectBySlug = cache(async (slug: string): Promise<ProjectRow> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select(PROJECT_COLUMNS)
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

/** Who has agreed to delete the project, while a request waits. */
export async function getDeletionApprovals(projectId: string): Promise<Set<string>> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("project_deletion_votes").select("user_id").eq("project_id", projectId);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.user_id as string));
}

/** The person's projects with their role and head counts (for leaving), from the memberships they can see. */
export async function getMyProjectRoles(): Promise<MyProjectRow[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const [projects, memberships] = await Promise.all([
    getMyProjects(),
    supabase.from("memberships").select("project_id, user_id, role"),
  ]);
  if (memberships.error) throw memberships.error;
  const rows = memberships.data ?? [];
  return projects.flatMap((project) => {
    const mine = rows.find((row) => row.project_id === project.id && row.user_id === user.id);
    if (!mine) return [];
    const members = rows.filter((row) => row.project_id === project.id);
    return [
      {
        id: project.id,
        name: project.name,
        slug: project.slug,
        role: mine.role as MyProjectRow["role"],
        memberCount: members.length,
        ownerCount: members.filter((row) => row.role === "owner").length,
      },
    ];
  });
}

export async function getMyDeletedProjects(): Promise<DeletedProjectRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_deleted_projects");
  if (error) throw error;
  return (data ?? []) as DeletedProjectRow[];
}

/** The GitHub accounts whose Orchestratr App installations the person can reach. */
export async function getMyGitHubConnections(): Promise<GitHubConnectionRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("github_installations").select("installation_id, account_login, owned").order("account_login");
  if (error) throw error;
  return (data ?? []) as GitHubConnectionRow[];
}

const SNAPSHOT_EVENT_LIMIT = 50;

export const getProjectSnapshot = cache(async (slug: string): Promise<ProjectSnapshot> => {
  const project = await getProjectBySlug(slug);
  const supabase = await createClient();
  const [members, phases, areas, tasks, claims, mergeQueue, events] = await Promise.all([
    getMembers(project.id),
    supabase.from("phases").select("id, name, order, weight, target_date, status").eq("project_id", project.id).order("order"),
    supabase.from("areas").select("id, name, globs, exclusive").eq("project_id", project.id).order("name"),
    supabase
      .from("tasks")
      .select("id, number, title, description, status, order, phase_id, area_ids, assignee_id, updated_at")
      .eq("project_id", project.id),
    supabase
      .from("claims")
      .select("id, task_id, user_id, agent, branch, started_at, last_heartbeat")
      .eq("project_id", project.id)
      .eq("state", "active"),
    supabase
      .from("merge_queue")
      .select("claim_id, position, state, updated_at")
      .eq("project_id", project.id)
      .in("state", ["queued", "rebasing", "checking", "bounced"]),
    supabase
      .from("events")
      .select("id, type, actor_id, payload_json, created_at")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(SNAPSHOT_EVENT_LIMIT),
  ]);
  for (const result of [phases, areas, tasks, claims, mergeQueue, events]) {
    if (result.error) throw result.error;
  }

  const activeClaims = (claims.data ?? []) as ClaimRow[];
  let syncReports: SyncReportRow[] = [];
  if (activeClaims.length > 0) {
    const reports = await supabase
      .from("sync_reports")
      .select("claim_id, result, details_json, created_at")
      .in(
        "claim_id",
        activeClaims.map((claim) => claim.id),
      )
      .order("created_at", { ascending: false });
    if (reports.error) throw reports.error;
    syncReports = (reports.data ?? []) as SyncReportRow[];
  }

  return {
    project,
    members,
    phases: (phases.data ?? []) as PhaseRow[],
    areas: (areas.data ?? []) as AreaRow[],
    tasks: (tasks.data ?? []) as TaskRow[],
    claims: activeClaims,
    syncReports,
    mergeQueue: (mergeQueue.data ?? []) as MergeQueueRow[],
    events: (events.data ?? []) as EventRow[],
  };
});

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

export const getReleases = cache(async (projectId: string): Promise<ReleaseRow[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("releases")
    .select("id, tag, sha, changelog_md, previous_tag, files_changed, task_numbers, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ReleaseRow[];
});

const MERGE_EVENT_LIMIT = 300;

/** Merges for the timeline, newest first. The snapshot's event list is too short to cover months. */
export async function getMergeEvents(projectId: string): Promise<EventRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("events")
    .select("id, type, actor_id, payload_json, created_at")
    .eq("project_id", projectId)
    .eq("type", "merged")
    .order("created_at", { ascending: false })
    .limit(MERGE_EVENT_LIMIT);
  if (error) throw error;
  return (data ?? []) as EventRow[];
}

const CHART_MERGE_LIMIT = 10_000;

/** Merge times since a date, for the spotlight chart: only timestamps, so long ranges stay cheap. */
export async function getMergeTimes(projectId: string, since: Date): Promise<{ created_at: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("events")
    .select("created_at")
    .eq("project_id", projectId)
    .eq("type", "merged")
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(CHART_MERGE_LIMIT);
  if (error) throw error;
  return (data ?? []) as { created_at: string }[];
}

const PEOPLE_AGENT_WINDOW_DAYS = 90;
const PEOPLE_DONE_WINDOW_DAYS = 7;

export async function getPeopleActivity(projectId: string, now: Date = new Date()): Promise<PeopleActivity> {
  const supabase = await createClient();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  const [claims, events] = await Promise.all([
    supabase.from("claims").select("user_id, agent").eq("project_id", projectId).gte("started_at", daysAgo(PEOPLE_AGENT_WINDOW_DAYS)),
    supabase
      .from("events")
      .select("id, type, actor_id, payload_json, created_at")
      .eq("project_id", projectId)
      .in("type", ["merged", "task_moved"])
      .gte("created_at", daysAgo(PEOPLE_DONE_WINDOW_DAYS)),
  ]);
  if (claims.error) throw claims.error;
  if (events.error) throw events.error;
  return { agentHistory: (claims.data ?? []) as PeopleActivity["agentHistory"], recentEvents: (events.data ?? []) as EventRow[] };
}

/** What the setup guide can see for itself: the GitHub link, the team, the tasks, and whether anyone (or you) has claimed a task. */
export async function getSetupFacts(snapshot: ProjectSnapshot, userId: string): Promise<SetupFacts> {
  const supabase = await createClient();
  const { project } = snapshot;
  const [anyone, mine] = await Promise.all([
    supabase.from("claims").select("id", { count: "exact", head: true }).eq("project_id", project.id),
    supabase.from("claims").select("id", { count: "exact", head: true }).eq("project_id", project.id).eq("user_id", userId),
  ]);
  if (anyone.error) throw anyone.error;
  if (mine.error) throw mine.error;
  return {
    repoNamed: Boolean(project.repo_full_name),
    githubLinked: project.github_installation_id !== null,
    repoSetUp: project.repo_setup_at !== null,
    memberCount: snapshot.members.length,
    taskCount: snapshot.tasks.length,
    anyoneClaimed: (anyone.count ?? 0) > 0,
    iClaimed: (mine.count ?? 0) > 0,
  };
}
