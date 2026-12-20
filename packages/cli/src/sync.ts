import {
  classifySync,
  describeArea,
  extractConflictHunks,
  globSetsOverlap,
  matchesAnyGlob,
  summarizeSync,
  type ConflictDetail,
  type OverlapDetail,
  type SyncReport,
} from "@orchestratr/core";
import type { ActiveWork } from "./api/types";
import type { LocalClaim, ProjectConfig } from "./config";
import { Git } from "./git";

export interface LeaseOverlap {
  claimId: string;
  userName: string;
  title: string;
  branch: string;
  globs: string[];
}

export interface FullSyncReport extends SyncReport {
  leaseOverlaps: LeaseOverlap[];
  dirtyFiles: string[];
  pushed: boolean;
  outsideLease: string[];
}

export interface SyncOptions {
  /** Rebase onto the main line when the worktree is clean. Off for check-only runs such as the pre-push hook. */
  rebase: boolean;
  /** Push the task branch so collaborators' dry-runs can see it. */
  push: boolean;
}

/** Matches the server's rule in claim_task; anything else is never passed to git. */
export function isSafeBranchName(branch: string): boolean {
  return /^orx\/[a-z0-9][a-z0-9._/-]{0,120}$/.test(branch) && !/\.\.|\/\/|\.lock$|\/$/.test(branch);
}

/** Other people's claims whose declared areas overlap this claim's lease. */
export function leaseOverlapsFor(claim: Pick<LocalClaim, "claimId" | "globs">, work: readonly ActiveWork[]): LeaseOverlap[] {
  return work
    .filter((other) => other.claim_id !== claim.claimId)
    .map((other) => ({ other, shared: globSetsOverlap(claim.globs, other.globs) }))
    .filter(({ shared }) => shared.length > 0)
    .map(({ other, shared }) => ({ claimId: other.claim_id, userName: other.user_name, title: other.title, branch: other.branch, globs: shared }));
}

export function leaseOverlapWarning(claim: Pick<LocalClaim, "title">, overlap: LeaseOverlap): string {
  const area = overlap.globs.map(describeArea).join(", ");
  return `Overlap with ${overlap.userName} in ${area}: they are working on "${overlap.title}" (${overlap.branch}) while you work on "${claim.title}". Coordinate before changing shared files there.`;
}

/**
 * Brings a task branch up to date and checks it against everything else in flight:
 * fetch, rebase onto origin/<main> when clean, dry-run merge against main and every active branch that
 * touches the same files, then push. Never resolves anything on its own.
 */
export async function syncClaim(
  claim: LocalClaim,
  config: ProjectConfig,
  work: readonly ActiveWork[],
  options: SyncOptions,
): Promise<FullSyncReport> {
  const git = new Git(claim.worktreePath);
  const remote = config.remote;
  const mainRef = `${remote}/${config.defaultBranch}`;

  await git.raw(["fetch", "--quiet", "--prune", remote], { allowFailure: true });
  const dirtyFiles = await git.dirtyFiles();
  const behindBy = await git.countCommits(`HEAD..${mainRef}`);
  let rebased = false;
  const conflicts: ConflictDetail[] = [];

  if (options.rebase && behindBy > 0 && dirtyFiles.length === 0) {
    const rebase = await git.raw(["rebase", "--quiet", mainRef], { allowFailure: true, env: { GIT_EDITOR: "true" } });
    if (rebase.code === 0) {
      rebased = true;
    } else {
      await git.raw(["rebase", "--abort"], { allowFailure: true });
    }
  }

  const mainMerge = await git.mergeTree("HEAD", mainRef);
  if (!mainMerge.clean) {
    conflicts.push({ against: config.defaultBranch, claimId: null, files: mainMerge.conflictedFiles, hunks: await hunksFor(git, mainMerge.tree, mainMerge.conflictedFiles) });
  }

  const base = (await git.mergeBase("HEAD", mainRef)) ?? mainRef;
  const myFiles = new Set([...(await git.changedSince(base)), ...dirtyFiles]);
  const overlaps: OverlapDetail[] = [];

  for (const other of work) {
    if (other.claim_id === claim.claimId || !isSafeBranchName(other.branch)) continue;
    const otherRef = `${remote}/${other.branch}`;
    if (!(await git.refExists(otherRef))) continue;
    const otherBase = (await git.mergeBase(otherRef, mainRef)) ?? mainRef;
    const theirFiles = await git.changedSince(otherBase, otherRef);
    const shared = theirFiles.filter((file) => myFiles.has(file));
    if (shared.length === 0) continue;

    const merge = await git.mergeTree("HEAD", otherRef);
    const conflicted = merge.conflictedFiles.filter((file) => shared.includes(file));
    if (conflicted.length > 0) {
      conflicts.push({ against: other.branch, claimId: other.claim_id, files: conflicted, hunks: await hunksFor(git, merge.tree, conflicted) });
    }
    const overlapping = shared.filter((file) => !conflicted.includes(file));
    if (overlapping.length > 0) overlaps.push({ against: other.branch, claimId: other.claim_id, files: overlapping });
  }

  const leaseOverlaps = leaseOverlapsFor(claim, work);
  let result = classifySync(conflicts, overlaps);
  if (result === "clean" && leaseOverlaps.length > 0) result = "overlap";

  let pushed = false;
  if (options.push) {
    const remoteBranch = `${remote}/${claim.branch}`;
    const needsPush = !(await git.refExists(remoteBranch)) || (await git.revParse("HEAD")) !== (await git.revParse(remoteBranch));
    if (needsPush) {
      const push = await git.raw(["push", "--quiet", "--force-with-lease", "-u", remote, `HEAD:refs/heads/${claim.branch}`], {
        allowFailure: true,
        env: { ORX_SKIP_PRE_PUSH_SYNC: "1" },
      });
      pushed = push.code === 0;
    }
  }

  const files = [...new Set([...conflicts.flatMap((conflict) => conflict.files), ...overlaps.flatMap((overlap) => overlap.files)])];
  const outsideLease = claim.globs.length > 0 ? [...myFiles].filter((file) => !matchesAnyGlob(file, claim.globs)) : [];

  return {
    result,
    baseSha: await git.revParse(mainRef),
    behindBy: rebased ? 0 : behindBy,
    rebased,
    conflicts,
    overlaps,
    files,
    leaseOverlaps,
    dirtyFiles,
    pushed,
    outsideLease,
  };
}

async function hunksFor(git: Git, tree: string, files: readonly string[]): Promise<Record<string, string>> {
  const hunks: Record<string, string> = {};
  for (const file of files) hunks[file] = extractConflictHunks(await git.showFile(tree, file));
  return hunks;
}

/** What the server stores for the dashboard: small, no file contents beyond conflict hunks. */
export function reportDetails(report: FullSyncReport): Record<string, unknown> {
  return {
    files: report.files,
    area: report.leaseOverlaps[0]?.globs[0] ? describeArea(report.leaseOverlaps[0].globs[0]) : null,
    behind_by: report.behindBy,
    conflicts: report.conflicts.map(({ against, claimId, files }) => ({ against, claim_id: claimId, files })),
    overlaps: report.overlaps.map(({ against, claimId, files }) => ({ against, claim_id: claimId, files })),
    lease_overlaps: report.leaseOverlaps.map(({ claimId, userName, branch, globs }) => ({ claim_id: claimId, user: userName, branch, globs })),
  };
}

/** One readable paragraph for an agent or a terminal. */
export function summarizeFullSync(report: FullSyncReport): string {
  const parts: string[] = [];
  if (report.result === "overlap" && report.overlaps.length === 0) {
    parts.push(`No file-level overlap yet, but your lease shares ${report.leaseOverlaps.map((overlap) => `${overlap.globs.map(describeArea).join(", ")} with ${overlap.userName} (${overlap.branch})`).join("; ")}.`);
  } else {
    parts.push(summarizeSync(report));
  }
  if (report.rebased) parts.push("Rebased onto the latest main.");
  else if (report.behindBy > 0) parts.push(`${report.behindBy} commit${report.behindBy === 1 ? "" : "s"} behind main${report.dirtyFiles.length > 0 ? " (not rebased: you have uncommitted changes)" : ""}.`);
  if (report.outsideLease.length > 0) parts.push(`Changed outside your lease: ${report.outsideLease.slice(0, 5).join(", ")}. Declare them with declare_files.`);
  return parts.join(" ");
}
