// What an import did, as the import action and the comparison import report it.

export type SpecImportResult =
  | {
      ok: true;
      phasesAdded: number;
      phasesReplaced: number;
      tasksAdded: number;
      tasksAdvanced: number;
      tasksUnchanged: number;
      tasksMoved: number;
      tasksRemoved: number;
      tasksKept: number;
      phasesRemoved: number;
    }
  | { ok: false; error: string };

export interface ImportSummaryRow {
  phases_added: number;
  phases_replaced: number;
  tasks_added: number;
  tasks_advanced: number;
  tasks_unchanged: number;
  tasks_moved?: number;
  tasks_removed?: number;
  tasks_kept?: number;
  phases_removed?: number;
}

export function importResult(summary: ImportSummaryRow): Extract<SpecImportResult, { ok: true }> {
  return {
    ok: true,
    phasesAdded: summary.phases_added,
    phasesReplaced: summary.phases_replaced,
    tasksAdded: summary.tasks_added,
    tasksAdvanced: summary.tasks_advanced,
    tasksUnchanged: summary.tasks_unchanged,
    tasksMoved: summary.tasks_moved ?? 0,
    tasksRemoved: summary.tasks_removed ?? 0,
    tasksKept: summary.tasks_kept ?? 0,
    phasesRemoved: summary.phases_removed ?? 0,
  };
}

