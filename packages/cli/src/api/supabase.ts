import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SpecPlan, TaskStatus } from "@orchestratr/core";
import type { SessionStore } from "../session";
import type {
  ActiveWork,
  ClaimRequest,
  ClaimResult,
  ContractChangeRecord,
  CoordinationApi,
  LastMerge,
  MergeStatus,
  PlanImportSummary,
  ProjectContext,
  ProjectSpec,
  ProjectSummary,
  SyncReportRecord,
  TaskListing,
} from "./types";

export interface ServerConfig {
  supabaseUrl: string;
  publishableKey: string;
}

import { OrxError } from "../errors";

export class NotSignedInError extends OrxError {
  constructor() {
    super("Not signed in. Open the Orchestratr app and sign in (it signs orx in too), or run `orx login`.");
  }
}

function fail(context: string, error: { message: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? "unknown error"}`);
}

export function createSupabaseClient(server: ServerConfig, store: SessionStore): SupabaseClient {
  return createClient(server.supabaseUrl, server.publishableKey, {
    auth: { flowType: "pkce", storage: store, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
}

export class SupabaseCoordinationApi implements CoordinationApi {
  constructor(private readonly client: SupabaseClient) {}

  async currentUserId(): Promise<string> {
    const { data } = await this.client.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) throw new NotSignedInError();
    return userId;
  }

  private async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    await this.currentUserId();
    const { data, error } = await this.client.rpc(name, args);
    if (error) fail(name, error);
    return data as T;
  }

  async findProjects(slug?: string): Promise<ProjectSummary[]> {
    await this.currentUserId();
    let query = this.client.from("projects").select("id, name, slug, repo_full_name, default_branch, template").order("name");
    if (slug) query = query.eq("slug", slug);
    const { data, error } = await query;
    if (error) fail("projects", error);
    return (data ?? []).map((row) => ({ id: row.id, name: row.name, slug: row.slug, repo: row.repo_full_name, defaultBranch: row.default_branch, template: row.template }));
  }

  projectContext(projectId: string): Promise<ProjectContext> {
    return this.rpc("project_context", { target_project_id: projectId });
  }

  listTasks(projectId: string, statuses?: TaskStatus[]): Promise<TaskListing[]> {
    return this.rpc("list_tasks", { target_project_id: projectId, only_statuses: statuses ?? null });
  }

  activeWork(projectId: string): Promise<ActiveWork[]> {
    return this.rpc("active_work", { target_project_id: projectId });
  }

  claimTask(request: ClaimRequest): Promise<ClaimResult> {
    return this.rpc("claim_task", {
      target_task_id: request.taskId,
      claim_agent: request.agent,
      claim_branch: request.branch,
      claim_worktree_path: request.worktreePath,
      claim_globs: request.globs,
    });
  }

  async releaseClaim(claimId: string): Promise<void> {
    await this.rpc("release_claim", { target_claim_id: claimId });
  }

  heartbeat(claimIds: string[]): Promise<number> {
    return this.rpc("heartbeat", { claim_ids: claimIds });
  }

  declareFiles(claimId: string, globs: string[]): Promise<string[]> {
    return this.rpc("declare_files", { target_claim_id: claimId, extra_globs: globs });
  }

  async recordSyncReport(record: SyncReportRecord): Promise<void> {
    await this.currentUserId();
    const { error } = await this.client.from("sync_reports").insert({
      project_id: record.projectId,
      claim_id: record.claimId,
      base_sha: record.baseSha,
      result: record.result,
      details_json: record.details,
    });
    if (error) fail("sync report", error);
  }

  async recordContractChange(record: ContractChangeRecord): Promise<void> {
    await this.currentUserId();
    const { error } = await this.client.from("contract_changes").insert({
      project_id: record.projectId,
      claim_id: record.claimId,
      kind: record.kind,
      name: record.name,
      summary: record.summary,
    });
    if (error) fail("contract change", error);
  }

  async acknowledgeContractChanges(ids: string[]): Promise<void> {
    if (ids.length > 0) await this.rpc("acknowledge_contract_changes", { change_ids: ids });
  }

  async logProgress(claimId: string, note: string): Promise<void> {
    await this.rpc("log_progress", { target_claim_id: claimId, note });
  }

  async updateTask(taskId: string, changes: { status?: TaskStatus; description?: string }): Promise<void> {
    await this.currentUserId();
    const { error } = await this.client.from("tasks").update(changes).eq("id", taskId);
    if (error) fail("task", error);
  }

  requestMerge(claimId: string): Promise<number> {
    return this.rpc("request_merge", { target_claim_id: claimId });
  }

  myMergeStatus(projectId: string): Promise<MergeStatus[]> {
    return this.rpc("my_merge_status", { target_project_id: projectId });
  }

  lastMerge(projectId: string): Promise<LastMerge | null> {
    return this.rpc("last_merge", { target_project_id: projectId });
  }

  async getSpec(projectId: string): Promise<ProjectSpec | null> {
    await this.currentUserId();
    const { data, error } = await this.client.from("project_specs").select("source, path, content, imported_at").eq("project_id", projectId).maybeSingle();
    if (error) fail("spec", error);
    return (data as ProjectSpec | null) ?? null;
  }

  importPlan(projectId: string, plan: SpecPlan, spec?: { source: ProjectSpec["source"]; path: string | null; content: string }, replaceEarlier?: boolean): Promise<PlanImportSummary> {
    return this.rpc("import_project_plan", { target_project_id: projectId, plan, spec: spec ?? null, replace_earlier: replaceEarlier === true });
  }

  subscribe(projectId: string, onChange: () => void): () => void {
    const channel = this.client.channel(`orx:${projectId}:${Math.random().toString(36).slice(2)}`);
    for (const table of ["claims", "leases", "sync_reports", "contract_changes", "merge_queue"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `project_id=eq.${projectId}` }, onChange);
    }
    channel.subscribe();
    return () => {
      void this.client.removeChannel(channel);
    };
  }
}
