import { existsSync } from "node:fs";
export { OrxError } from "./errors";
import { describeArea, taskBranchName, type AgentKind, type TaskStatus } from "@orchestratr/core";
import type { ActiveWork, ClaimResult, CoordinationApi, MergeStatus, ProjectContext, Suggestion, TaskListing } from "./api/types";
import {
  addWarning,
  claimForPath,
  readState,
  takeWarnings,
  updateState,
  worktreePathFor,
  type LocalClaim,
  type ProjectConfig,
  type Repo,
  type Warning,
} from "./config";
import { OrxError } from "./errors";
import { detectContractChanges } from "./contract-detection";
import { gitVersionSupportsMergeTree } from "./git";
import { leaseOverlapsFor, leaseOverlapWarning, reportDetails, summarizeFullSync, syncClaim, type FullSyncReport, type SyncOptions } from "./sync";

export type ClaimOutcome =
  | { ok: true; claim: LocalClaim; overlaps: string[]; reused: boolean }
  | { ok: false; message: string; suggestion: Suggestion | null };


function describeRefusal(result: Exclude<ClaimResult, { status: "claimed" | "already_yours" }>): string {
  const suggestion = result.suggestion ? ` Try #${result.suggestion.number} "${result.suggestion.title}" instead.` : "";
  switch (result.status) {
    case "taken":
      return `That task is already claimed by ${result.claimant}${result.branch ? ` on ${result.branch}` : ""}.${suggestion}`;
    case "area_locked":
      return `The ${result.area} area is exclusive and ${result.claimant} holds it right now.${suggestion}`;
    case "unavailable":
      return `That task is ${result.reason}.${suggestion}`;
  }
}

/** Every coordination operation, independent of whether a person (CLI) or an agent (MCP) asked for it. */
export class Coordinator {
  private gitChecked: boolean | undefined;

  constructor(
    readonly repo: Repo,
    readonly config: ProjectConfig,
    readonly api: CoordinationApi,
    readonly agent: AgentKind,
  ) {}

  get projectId(): string {
    return this.config.projectId;
  }

  localClaims(): LocalClaim[] {
    return Object.values(readState(this.repo).claims).filter((claim) => claim.projectId === this.projectId);
  }

  /** The claim to act on: an explicit task number, else the worktree we are in, else the only claim. */
  resolveClaim(taskNumber?: number, cwd: string = this.repo.current): LocalClaim {
    const claims = this.localClaims();
    if (taskNumber !== undefined) {
      const match = claims.find((claim) => claim.number === taskNumber);
      if (!match) throw new OrxError(`You don't hold a claim on #${taskNumber} in this clone.`);
      return match;
    }
    const here = claimForPath(readState(this.repo), cwd);
    if (here) return here;
    if (claims.length === 1) return claims[0]!;
    if (claims.length === 0) throw new OrxError("You have no claimed task here. Claim one first (claim_task, or `orx claim <number>`).");
    throw new OrxError(`You hold ${claims.length} claims. Say which task: ${claims.map((claim) => `#${claim.number}`).join(", ")}.`);
  }

  async context(): Promise<ProjectContext & { my_claims: LocalClaim[]; warnings: Warning[] }> {
    const fetchedAt = Date.now();
    const context = await this.api.projectContext(this.projectId);
    if (!context) throw new OrxError("This project was not found, or you are not a member of it.");
    const unacknowledged = context.contract_changes.filter((change) => !change.acknowledged).map((change) => change.id);
    await this.api.acknowledgeContractChanges(unacknowledged);
    await this.reconcileClaims(context.active_work, fetchedAt);
    return { ...context, my_claims: this.localClaims(), warnings: takeWarnings(this.repo) };
  }

  listTasks(statuses?: TaskStatus[]): Promise<TaskListing[]> {
    return this.api.listTasks(this.projectId, statuses);
  }

  async findTask(taskNumber: number): Promise<TaskListing> {
    const tasks = await this.api.listTasks(this.projectId);
    const task = tasks.find((entry) => entry.number === taskNumber);
    if (!task) throw new OrxError(`There is no task #${taskNumber} in ${this.config.name}.`);
    return task;
  }

  async claim(taskNumber: number, globs: string[] = []): Promise<ClaimOutcome> {
    const task = await this.findTask(taskNumber);
    const branch = taskBranchName(task.number, task.title);
    const worktreePath = worktreePathFor(this.repo, branch);
    const result = await this.api.claimTask({ taskId: task.task_id, agent: this.agent, branch, worktreePath, globs });

    if (result.status !== "claimed" && result.status !== "already_yours") {
      return { ok: false, message: describeRefusal(result), suggestion: result.suggestion };
    }

    const claimId = result.claim_id;
    const claimBranch = result.branch;
    const reused = result.status === "already_yours";
    try {
      await this.ensureWorktree(claimBranch, worktreePathFor(this.repo, claimBranch));
    } catch (error) {
      // Don't leave a claim on the board that has no worktree behind it.
      if (!reused) await this.api.releaseClaim(claimId).catch(() => undefined);
      throw new OrxError(`Could not create the worktree for #${task.number}, so the claim was released: ${(error as Error).message}`);
    }

    const work = await this.api.activeWork(this.projectId);
    const mine = work.find((entry) => entry.claim_id === claimId);
    const claim: LocalClaim = {
      claimId,
      projectId: this.projectId,
      taskId: task.task_id,
      number: task.number,
      title: task.title,
      branch: claimBranch,
      worktreePath: worktreePathFor(this.repo, claimBranch),
      globs: result.status === "claimed" ? result.globs : (mine?.globs ?? []),
      claimedAt: new Date().toISOString(),
    };
    updateState(this.repo, (state) => {
      state.claims[claimId] = claim;
    });

    const { texts: overlaps } = await this.checkLeaseOverlaps(claim, work, { deliver: true });
    return { ok: true, claim, overlaps, reused };
  }

  private async ensureWorktree(branch: string, path: string): Promise<void> {
    const git = this.repo.git;
    const remote = this.config.remote;
    if (existsSync(path)) return;
    await git.raw(["fetch", "--quiet", remote], { allowFailure: true });
    const localExists = await git.refExists(`refs/heads/${branch}`);
    const remoteExists = await git.refExists(`${remote}/${branch}`);
    if (localExists) {
      await git.run(["worktree", "add", "--quiet", path, branch]);
    } else if (remoteExists) {
      await git.run(["worktree", "add", "--quiet", "--track", "-b", branch, path, `${remote}/${branch}`]);
    } else {
      await git.run(["worktree", "add", "--quiet", "--no-track", "-b", branch, path, `${remote}/${this.config.defaultBranch}`]);
      await git.at(path).raw(["push", "--quiet", "-u", remote, `HEAD:refs/heads/${branch}`], { allowFailure: true, env: { ORX_SKIP_PRE_PUSH_SYNC: "1" } });
    }
  }

  /**
   * Compares a claim's lease with everyone else's. Overlaps not seen before become warnings (for the agent
   * and hooks) and a sync report (for the dashboard). Returns every current overlap and the new ones.
   */
  async checkLeaseOverlaps(
    claim: LocalClaim,
    work?: readonly ActiveWork[],
    options: { deliver?: boolean } = {},
  ): Promise<{ texts: string[]; fresh: string[] }> {
    const active = work ?? (await this.api.activeWork(this.projectId));
    const overlaps = leaseOverlapsFor(claim, active);
    const keyed = overlaps.map((overlap) => ({ overlap, key: `${overlap.claimId}:${[...overlap.globs].sort().join(",")}`, text: leaseOverlapWarning(claim, overlap) }));
    const known = new Set(readState(this.repo).claims[claim.claimId]?.knownOverlaps ?? []);
    const fresh = keyed.filter((entry) => !known.has(entry.key));
    updateState(this.repo, (state) => {
      const stored = state.claims[claim.claimId];
      if (stored) stored.knownOverlaps = keyed.map((entry) => entry.key);
    });
    for (const entry of fresh) {
      const warning = addWarning(this.repo, claim.claimId, entry.text);
      if (warning && options.deliver) {
        updateState(this.repo, (state) => {
          for (const stored of state.warnings) if (stored.id === warning.id) stored.delivered = true;
        });
      }
    }
    const stored = readState(this.repo).claims[claim.claimId];
    if (keyed.length === 0 && known.size > 0 && (stored?.lastFileResult ?? "clean") === "clean") {
      // The other claim moved on: clear the amber pill on the dashboard.
      await this.api.recordSyncReport({ projectId: this.projectId, claimId: claim.claimId, baseSha: "lease", result: "clean", details: { files: [] } });
    }
    if (fresh.length > 0) {
      await this.api.recordSyncReport({
        projectId: this.projectId,
        claimId: claim.claimId,
        baseSha: "lease",
        result: "overlap",
        details: {
          files: [],
          area: overlaps[0]?.globs[0] ? describeArea(overlaps[0].globs[0]) : null,
          lease_overlaps: overlaps.map(({ claimId, userName, branch, globs }) => ({ claim_id: claimId, user: userName, branch, globs })),
        },
      });
    }
    return { texts: keyed.map((entry) => entry.text), fresh: fresh.map((entry) => entry.text) };
  }

  /** Runs the lease check for every local claim; the MCP watcher calls this on each realtime change. Returns new warnings. */
  async checkAllLeaseOverlaps(): Promise<string[]> {
    if (this.localClaims().length === 0) return [];
    const fetchedAt = Date.now();
    const work = await this.api.activeWork(this.projectId);
    await this.reconcileClaims(work, fetchedAt);
    const fresh: string[] = [];
    for (const claim of this.localClaims()) fresh.push(...(await this.checkLeaseOverlaps(claim, work)).fresh);
    return fresh;
  }

  /**
   * Reacts to the merge queue: a bounce of your own task comes with its report, a merge of your own task
   * tidies its worktree, and a teammate's merge (main moved) triggers a check of every branch you hold.
   * Each update is reported once. Returns the new warnings.
   */
  async checkMergeQueue(): Promise<string[]> {
    const claims = this.localClaims();
    if (claims.length === 0) return [];
    const state = readState(this.repo);
    const seen = new Set(state.seenQueueUpdates ?? []);
    const fresh: string[] = [];
    const finished: string[] = [];

    for (const status of await this.api.myMergeStatus(this.projectId)) {
      const claim = claims.find((entry) => entry.claimId === status.claim_id);
      const key = `${status.entry_id}:${status.state}`;
      if (!claim || seen.has(key)) continue;
      if (status.state === "bounced") {
        seen.add(key);
        const files = status.report.files?.length ? ` Files: ${status.report.files.join(", ")}.` : "";
        fresh.push(`The merge of #${claim.number} bounced. ${status.report.summary ?? ""}${files} check_conflicts shows the full report.`.replace(/\s+/g, " ").trim());
      } else if (status.state === "merged") {
        seen.add(key);
        finished.push(claim.claimId);
        const removed = await this.removeWorktreeIfClean(claim);
        fresh.push(`#${claim.number} "${claim.title}" is merged into ${this.config.defaultBranch}.${removed ? " Its worktree was removed." : ` Its worktree at ${claim.worktreePath} still has changes, so it was kept.`}`);
      }
    }

    const last = await this.api.lastMerge(this.projectId);
    let lastSeenMerge = state.lastSeenMerge ?? null;
    if (last && last.entry_id !== lastSeenMerge) {
      lastSeenMerge = last.entry_id;
      const waiting = claims.filter((claim) => !finished.includes(claim.claimId) && claim.claimId !== last.claim_id && Date.parse(last.at) > Date.parse(claim.claimedAt));
      for (const claim of waiting) {
        const report = await this.sync(claim.number, { rebase: false, push: false }).catch(() => null);
        const status = report ? report.summary : "Run check_conflicts to see how your branch stands.";
        fresh.push(`${this.config.defaultBranch} moved: #${last.number} "${last.title}" by ${last.by} was merged. For your #${claim.number}: ${status}`);
      }
    }

    updateState(this.repo, (next) => {
      next.seenQueueUpdates = [...seen].slice(-100);
      next.lastSeenMerge = lastSeenMerge;
      for (const claimId of finished) delete next.claims[claimId];
    });
    return fresh.filter((text) => addWarning(this.repo, null, text) !== null);
  }

  /** The newest merge queue entry for a claim, with its bounce report if it bounced. */
  async mergeStatus(claimId: string): Promise<MergeStatus | null> {
    return (await this.api.myMergeStatus(this.projectId)).find((status) => status.claim_id === claimId) ?? null;
  }

  private async removeWorktreeIfClean(claim: LocalClaim): Promise<boolean> {
    if (!existsSync(claim.worktreePath)) return true;
    const dirty = await this.repo.git.at(claim.worktreePath).dirtyFiles().catch(() => ["?"]);
    if (dirty.length > 0) return false;
    return (await this.repo.git.raw(["worktree", "remove", claim.worktreePath], { allowFailure: true })).code === 0;
  }

  /** Drops local claims the server no longer considers active (released elsewhere, merged, or gone stale). */
  private async reconcileClaims(work: readonly ActiveWork[], fetchedAt: number): Promise<void> {
    const me = await this.api.currentUserId();
    const activeIds = new Set(work.filter((entry) => entry.user_id === me).map((entry) => entry.claim_id));
    const fresh = new Map(work.map((entry) => [entry.claim_id, entry]));
    updateState(this.repo, (state) => {
      for (const [claimId, claim] of Object.entries(state.claims)) {
        if (claim.projectId !== this.projectId) continue;
        // A claim saved after this snapshot was taken may simply be missing from it.
        if (!activeIds.has(claimId) && Date.parse(claim.claimedAt) < fetchedAt) delete state.claims[claimId];
        else claim.globs = fresh.get(claimId)?.globs ?? claim.globs;
      }
    });
  }

  async sync(taskNumber?: number, options: SyncOptions = { rebase: true, push: true }): Promise<FullSyncReport & { claim: LocalClaim; summary: string; contracts: string | null }> {
    const claim = this.resolveClaim(taskNumber);
    if (!(this.gitChecked ??= await gitVersionSupportsMergeTree(this.repo.git))) {
      throw new OrxError("orx needs git 2.38 or newer for dry-run merges. Update git and try again.");
    }
    const work = await this.api.activeWork(this.projectId);
    const report = await syncClaim(claim, this.config, work, options);
    await this.api.recordSyncReport({ projectId: this.projectId, claimId: claim.claimId, baseSha: report.baseSha, result: report.result, details: reportDetails(report) });
    await this.api.heartbeat([claim.claimId]);
    updateState(this.repo, (state) => {
      state.lastSyncAt = new Date().toISOString();
      const stored = state.claims[claim.claimId];
      if (stored) {
        stored.lastFileResult = report.conflicts.length > 0 ? "conflict" : report.overlaps.length > 0 ? "overlap" : "clean";
        stored.knownOverlaps = report.leaseOverlaps.map((overlap) => `${overlap.claimId}:${[...overlap.globs].sort().join(",")}`);
      }
    });
    for (const conflict of report.conflicts) {
      addWarning(this.repo, claim.claimId, `Conflict with ${conflict.against} in ${conflict.files.join(", ")}. Resolve it on ${claim.branch}.`);
    }
    const contracts = await this.announceContractChanges(claim);
    const summary = summarizeFullSync(report);
    return { ...report, claim, contracts, summary: contracts ? `${summary}\nContract change recorded for your teammates: ${contracts}` : summary };
  }

  /**
   * For templates with contract rules (Roblox): records what changed in remotes and Shared exports on this
   * branch, once per distinct change, so every other agent hears about it. Returns the new summary, if any.
   */
  async announceContractChanges(claim: LocalClaim): Promise<string | null> {
    if (this.config.template !== "roblox") return null;
    const { changes, summary } = await detectContractChanges(claim.worktreePath, `${this.config.remote}/${this.config.defaultBranch}`);
    const previous = readState(this.repo).claims[claim.claimId]?.recordedContracts ?? "";
    if (summary === previous) return null;
    updateState(this.repo, (state) => {
      const stored = state.claims[claim.claimId];
      if (stored) stored.recordedContracts = summary;
    });
    if (!summary) return null;
    const first = changes[0]!;
    await this.api.recordContractChange({
      projectId: this.projectId,
      claimId: claim.claimId,
      kind: changes.every((change) => change.kind === "remote") ? "remote" : changes.every((change) => change.kind === "export") ? "module_export" : "luau",
      name: changes.length === 1 ? first.name : `${changes.length} changes`,
      summary,
    });
    return summary;
  }

  async declareFiles(globs: string[], taskNumber?: number): Promise<{ claim: LocalClaim; globs: string[]; overlaps: string[] }> {
    const claim = this.resolveClaim(taskNumber);
    const merged = await this.api.declareFiles(claim.claimId, globs);
    const updated = { ...claim, globs: merged };
    updateState(this.repo, (state) => {
      state.claims[claim.claimId] = updated;
    });
    const { texts: overlaps } = await this.checkLeaseOverlaps(updated, undefined, { deliver: true });
    return { claim: updated, globs: merged, overlaps };
  }

  async recordContractChange(kind: string, name: string, summary: string, taskNumber?: number): Promise<void> {
    const claim = this.resolveClaim(taskNumber);
    await this.api.recordContractChange({ projectId: this.projectId, claimId: claim.claimId, kind, name, summary });
  }

  async logProgress(note: string, taskNumber?: number): Promise<void> {
    const claim = this.resolveClaim(taskNumber);
    await this.api.logProgress(claim.claimId, note);
  }

  async updateTask(changes: { status?: TaskStatus; notes?: string; files?: string[] }, taskNumber?: number): Promise<void> {
    const claim = this.resolveClaim(taskNumber);
    if (changes.status || changes.notes !== undefined) {
      await this.api.updateTask(claim.taskId, {
        ...(changes.status ? { status: changes.status } : {}),
        ...(changes.notes !== undefined ? { description: changes.notes } : {}),
      });
    }
    if (changes.files && changes.files.length > 0) await this.declareFiles(changes.files, claim.number);
  }

  /** `orx done`: a final sync, then the merge queue. Refuses on uncommitted work or a conflict. */
  async done(taskNumber?: number): Promise<{ claim: LocalClaim; position: number; report: FullSyncReport; summary: string }> {
    const claim = this.resolveClaim(taskNumber);
    const report = await this.sync(claim.number);
    if (report.dirtyFiles.length > 0) {
      throw new OrxError(`Commit or discard your changes first: ${report.dirtyFiles.slice(0, 5).join(", ")}${report.dirtyFiles.length > 5 ? "..." : ""}.`);
    }
    if (report.result === "conflict") throw new OrxError(`${report.summary} Then run done again.`);
    const ahead = await this.repo.git.at(claim.worktreePath).countCommits(`${this.config.remote}/${this.config.defaultBranch}..HEAD`);
    if (ahead === 0) throw new OrxError(`${claim.branch} has no commits beyond ${this.config.defaultBranch}. Nothing to merge.`);
    const position = await this.api.requestMerge(claim.claimId);
    return { claim, position, report, summary: report.summary };
  }

  /** Drops a claim and its lease without merging. The worktree is removed only if it has no uncommitted work. */
  async release(taskNumber?: number): Promise<{ claim: LocalClaim; removedWorktree: boolean }> {
    const claim = this.resolveClaim(taskNumber);
    await this.api.releaseClaim(claim.claimId);
    let removedWorktree = false;
    if (existsSync(claim.worktreePath)) {
      const dirty = await this.repo.git.at(claim.worktreePath).dirtyFiles();
      if (dirty.length === 0) {
        removedWorktree = (await this.repo.git.raw(["worktree", "remove", claim.worktreePath], { allowFailure: true })).code === 0;
      }
    }
    updateState(this.repo, (state) => {
      delete state.claims[claim.claimId];
      state.warnings = state.warnings.filter((warning) => warning.claimId !== claim.claimId);
    });
    return { claim, removedWorktree };
  }

  async heartbeat(): Promise<number> {
    const ids = this.localClaims().map((claim) => claim.claimId);
    if (ids.length === 0) return 0;
    const touched = await this.api.heartbeat(ids);
    updateState(this.repo, (state) => {
      state.lastHeartbeatAt = new Date().toISOString();
    });
    return touched;
  }

  pendingWarnings(): Warning[] {
    return takeWarnings(this.repo);
  }
}
