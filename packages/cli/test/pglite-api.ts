import { EventEmitter } from "node:events";
import type { PGlite } from "@electric-sql/pglite";
import type { SpecPlan, TaskStatus } from "@orchestratr/core";
import { asService, asUser } from "../../../supabase/tests/harness";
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
} from "../src/api/types";

/** One database shared by every simulated person, with a lock because PGlite has a single connection. */
export class TestServer {
  private queue: Promise<unknown> = Promise.resolve();
  readonly changes = new EventEmitter();

  constructor(readonly db: PGlite) {
    this.changes.setMaxListeners(50);
  }

  run<T>(userId: string, fn: (db: PGlite) => Promise<T>): Promise<T> {
    const next = this.queue.then(() => asUser(this.db, userId, () => fn(this.db)));
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Runs as the service role, the way the merge queue worker does. */
  service<T>(fn: (db: PGlite) => Promise<T>): Promise<T> {
    const next = this.queue.then(() => asService(this.db, () => fn(this.db)));
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Stands in for Supabase Realtime: tells subscribers about a change shortly after it commits. */
  changed(projectId: string): void {
    setTimeout(() => this.changes.emit(projectId), 20);
  }

  apiFor(userId: string): PgliteCoordinationApi {
    return new PgliteCoordinationApi(this, userId);
  }
}

export class PgliteCoordinationApi implements CoordinationApi {
  constructor(
    private readonly server: TestServer,
    private readonly userId: string,
  ) {}

  private async one<T>(sql: string, params: unknown[]): Promise<T> {
    const result = await this.server.run(this.userId, (db) => db.query<{ value: T }>(sql, params));
    return result.rows[0]!.value;
  }

  private async exec(sql: string, params: unknown[], projectId?: string): Promise<void> {
    await this.server.run(this.userId, (db) => db.query(sql, params));
    if (projectId) this.server.changed(projectId);
  }

  private async projectOfClaim(claimId: string): Promise<string> {
    const result = await this.server.db.query<{ project_id: string }>(`select project_id from public.claims where id = $1`, [claimId]);
    return result.rows[0]!.project_id;
  }

  async currentUserId(): Promise<string> {
    return this.userId;
  }

  async findProjects(slug?: string): Promise<ProjectSummary[]> {
    const result = await this.server.run(this.userId, (db) =>
      db.query<{ id: string; name: string; slug: string; repo_full_name: string | null; default_branch: string; template: string }>(
        `select id, name, slug, repo_full_name, default_branch, template from public.projects where $1::text is null or slug = $1 order by name`,
        [slug ?? null],
      ),
    );
    return result.rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug, repo: row.repo_full_name, defaultBranch: row.default_branch, template: row.template }));
  }

  projectContext(projectId: string): Promise<ProjectContext> {
    return this.one(`select public.project_context($1) as value`, [projectId]);
  }

  listTasks(projectId: string, statuses?: TaskStatus[]): Promise<TaskListing[]> {
    return this.one(`select public.list_tasks($1, $2::text[]::public.task_status[]) as value`, [projectId, statuses ?? null]);
  }

  activeWork(projectId: string): Promise<ActiveWork[]> {
    return this.one(`select public.active_work($1) as value`, [projectId]);
  }

  async claimTask(request: ClaimRequest): Promise<ClaimResult> {
    const result = await this.one<ClaimResult>(`select public.claim_task($1, $2::public.agent_kind, $3, $4, $5::text[]) as value`, [
      request.taskId,
      request.agent,
      request.branch,
      request.worktreePath,
      request.globs,
    ]);
    if (result.status === "claimed") this.server.changed(result.project_id);
    return result;
  }

  async releaseClaim(claimId: string): Promise<void> {
    await this.exec(`select public.release_claim($1)`, [claimId], await this.projectOfClaim(claimId));
  }

  heartbeat(claimIds: string[]): Promise<number> {
    return this.one(`select public.heartbeat($1::uuid[]) as value`, [claimIds]);
  }

  async declareFiles(claimId: string, globs: string[]): Promise<string[]> {
    const value = await this.one<string[]>(`select public.declare_files($1, $2::text[]) as value`, [claimId, globs]);
    this.server.changed(await this.projectOfClaim(claimId));
    return value;
  }

  async recordSyncReport(record: SyncReportRecord): Promise<void> {
    await this.exec(
      `insert into public.sync_reports (project_id, claim_id, base_sha, result, details_json) values ($1, $2, $3, $4, $5)`,
      [record.projectId, record.claimId, record.baseSha, record.result, JSON.stringify(record.details)],
      record.projectId,
    );
  }

  async recordContractChange(record: ContractChangeRecord): Promise<void> {
    await this.exec(
      `insert into public.contract_changes (project_id, claim_id, kind, name, summary) values ($1, $2, $3, $4, $5)`,
      [record.projectId, record.claimId, record.kind, record.name, record.summary],
      record.projectId,
    );
  }

  async acknowledgeContractChanges(ids: string[]): Promise<void> {
    if (ids.length > 0) await this.exec(`select public.acknowledge_contract_changes($1::uuid[])`, [ids]);
  }

  async logProgress(claimId: string, note: string): Promise<void> {
    await this.exec(`select public.log_progress($1, $2)`, [claimId, note]);
  }

  async updateTask(taskId: string, changes: { status?: TaskStatus; description?: string }): Promise<void> {
    await this.exec(
      `update public.tasks set status = coalesce($2::public.task_status, status), description = coalesce($3, description) where id = $1`,
      [taskId, changes.status ?? null, changes.description ?? null],
    );
  }

  async requestMerge(claimId: string): Promise<number> {
    const value = await this.one<number>(`select public.request_merge($1) as value`, [claimId]);
    this.server.changed(await this.projectOfClaim(claimId));
    return value;
  }

  myMergeStatus(projectId: string): Promise<MergeStatus[]> {
    return this.one(`select public.my_merge_status($1) as value`, [projectId]);
  }

  lastMerge(projectId: string): Promise<LastMerge | null> {
    return this.one(`select public.last_merge($1) as value`, [projectId]);
  }

  async getSpec(projectId: string): Promise<ProjectSpec | null> {
    const result = await this.server.run(this.userId, (db) =>
      db.query<ProjectSpec>(`select source, path, content, imported_at::text from public.project_specs where project_id = $1`, [projectId]),
    );
    return result.rows[0] ?? null;
  }

  async importPlan(projectId: string, plan: SpecPlan, spec?: { source: ProjectSpec["source"]; path: string | null; content: string }, replaceEarlier?: boolean): Promise<PlanImportSummary> {
    const value = await this.one<PlanImportSummary>(`select public.import_project_plan($1, $2::jsonb, $3::jsonb, $4) as value`, [projectId, JSON.stringify(plan), spec ? JSON.stringify(spec) : null, replaceEarlier === true]);
    this.server.changed(projectId);
    return value;
  }

  subscribe(projectId: string, onChange: () => void): () => void {
    this.server.changes.on(projectId, onChange);
    return () => {
      this.server.changes.off(projectId, onChange);
    };
  }
}
