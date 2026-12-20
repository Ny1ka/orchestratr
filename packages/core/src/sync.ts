import type { SyncResult } from "./domain";

export interface ConflictDetail {
  /** Branch or ref the dry-run merge was against: `main` or another task branch. */
  against: string;
  claimId: string | null;
  files: string[];
  /** The conflicted regions of each file, with markers, trimmed for transport. */
  hunks: Record<string, string>;
}

export interface OverlapDetail {
  against: string;
  claimId: string | null;
  files: string[];
}

export interface SyncReport {
  result: SyncResult;
  baseSha: string;
  behindBy: number;
  rebased: boolean;
  conflicts: ConflictDetail[];
  overlaps: OverlapDetail[];
  /** Every file named in a conflict or overlap, for the dashboard pill ("Overlap · 2 files"). */
  files: string[];
}

export function classifySync(conflicts: readonly ConflictDetail[], overlaps: readonly OverlapDetail[]): SyncResult {
  if (conflicts.some((conflict) => conflict.files.length > 0)) return "conflict";
  if (overlaps.some((overlap) => overlap.files.length > 0)) return "overlap";
  return "clean";
}

export function summarizeSync(report: Pick<SyncReport, "result" | "conflicts" | "overlaps">): string {
  if (report.result === "clean") return "In sync. No conflicts with main or other active branches.";
  if (report.result === "conflict") {
    const parts = report.conflicts.map((conflict) => `${conflict.files.length} ${conflict.files.length === 1 ? "file" : "files"} with ${conflict.against}`);
    return `Conflict in ${parts.join(", ")}. Resolve it on your branch.`;
  }
  const parts = report.overlaps.map((overlap) => `${overlap.files.join(", ")} (also changed on ${overlap.against})`);
  return `Overlap: ${parts.join("; ")}. No textual conflict yet.`;
}

const MAX_HUNK_CHARS = 4000;

/** Pulls `<<<<<<< ... >>>>>>>` regions (with two lines of context) out of a conflicted file. */
export function extractConflictHunks(content: string): string {
  const lines = content.split("\n");
  const hunks: string[] = [];
  let index = 0;
  while (index < lines.length) {
    if (lines[index]!.startsWith("<<<<<<< ")) {
      const start = Math.max(0, index - 2);
      let end = index;
      while (end < lines.length && !lines[end]!.startsWith(">>>>>>> ")) end += 1;
      end = Math.min(lines.length - 1, end + 2);
      hunks.push(lines.slice(start, end + 1).join("\n"));
      index = end + 1;
    } else {
      index += 1;
    }
  }
  const joined = hunks.join("\n...\n");
  return joined.length > MAX_HUNK_CHARS ? `${joined.slice(0, MAX_HUNK_CHARS)}\n... (truncated)` : joined;
}
