import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BounceReport } from "@orchestratr/core";
import type { InboxItem, LinkedProject, MergeJob, MergeJobPatch, ReleaseRecord, WorkerStore } from "./types";

function fail(context: string, error: { message: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? "unknown error"}`);
}

/** The worker's database access over Supabase with the secret (service role) key. Server-side only. */
export class SupabaseWorkerStore implements WorkerStore {
  private readonly client: SupabaseClient;

  constructor(url: string, secretKey: string) {
    this.client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  private async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(name, args);
    if (error) fail(name, error);
    return data as T;
  }

  nextMergeJob(lockSeconds: number): Promise<MergeJob | null> {
    return this.rpc("merge_queue_next", { lock_seconds: lockSeconds });
  }

  async updateMergeJob(id: string, patch: MergeJobPatch): Promise<void> {
    const { error } = await this.client.from("merge_queue").update(patch).eq("id", id);
    if (error) fail("merge_queue", error);
  }

  async finishMerge(id: string, mergedSha: string): Promise<void> {
    await this.rpc("merge_queue_finish", { entry_id: id, merged_commit: mergedSha });
  }

  async bounceMerge(id: string, report: BounceReport): Promise<void> {
    await this.rpc("merge_queue_bounce", { entry_id: id, report });
  }

  async tasksByNumbers(projectId: string, numbers: number[]) {
    const { data, error } = await this.client.from("tasks").select("number, title, description").eq("project_id", projectId).in("number", numbers);
    if (error) fail("tasks", error);
    return data ?? [];
  }

  async nextInboxItem(): Promise<InboxItem | null> {
    const { data, error } = await this.client.from("github_inbox").select("id, event, payload").is("processed_at", null).order("id").limit(1);
    if (error) fail("github_inbox", error);
    return (data?.[0] as InboxItem | undefined) ?? null;
  }

  async finishInboxItem(id: number, failure: string | null): Promise<void> {
    const { error } = await this.client.from("github_inbox").update({ processed_at: new Date().toISOString(), error: failure }).eq("id", id);
    if (error) fail("github_inbox", error);
  }

  private async linked(query: (base: ReturnType<SupabaseClient["from"]>) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<LinkedProject[]> {
    const { data, error } = await query(this.client.from("projects"));
    if (error) fail("projects", error);
    return ((data as { id: string; repo_full_name: string; default_branch: string; github_installation_id: number }[] | null) ?? []).map((row) => ({
      id: row.id,
      repo: row.repo_full_name,
      default_branch: row.default_branch,
      installation_id: row.github_installation_id,
    }));
  }

  projectsForRepo(repo: string): Promise<LinkedProject[]> {
    return this.linked((projects) =>
      projects.select("id, repo_full_name, default_branch, github_installation_id").ilike("repo_full_name", repo.replace(/[%_\\]/g, "\\$&")).not("github_installation_id", "is", null),
    );
  }

  projectsNeedingProtection(): Promise<LinkedProject[]> {
    return this.linked((projects) =>
      projects.select("id, repo_full_name, default_branch, github_installation_id").not("github_installation_id", "is", null).is("github_protection", null).not("repo_full_name", "is", null),
    );
  }

  async setProtection(projectId: string, state: "on" | "unavailable" | "failed", note: string | null): Promise<void> {
    const { error } = await this.client.from("projects").update({ github_protection: state, github_protection_note: note }).eq("id", projectId);
    if (error) fail("projects", error);
  }

  async releaseTags(projectId: string): Promise<{ tag: string; sha: string }[]> {
    const { data, error } = await this.client.from("releases").select("tag, sha").eq("project_id", projectId);
    if (error) fail("releases", error);
    return data ?? [];
  }

  recordRelease(release: ReleaseRecord): Promise<boolean> {
    return this.rpc("record_release", {
      target_project_id: release.projectId,
      release_tag: release.tag,
      release_sha: release.sha,
      changelog: release.changelog,
      previous: release.previousTag,
      changed_files: release.filesChanged,
      numbers: release.taskNumbers,
      make_current: release.makeCurrent,
    });
  }

  markBranchMerged(projectId: string, branch: string, sha: string, prNumber: number): Promise<boolean> {
    return this.rpc("mark_branch_merged", { target_project_id: projectId, merged_branch: branch, merged_commit: sha, merged_pr: prNumber });
  }

  forgetInstallation(installationId: number): Promise<number> {
    return this.rpc("forget_github_installation", { installation: installationId });
  }
}
