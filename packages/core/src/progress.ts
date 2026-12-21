import type { TaskStatus } from "./domain";

export const TASK_STATUS_SCORES: Record<TaskStatus, number> = {
  backlog: 0,
  ready: 0,
  in_progress: 0.5,
  in_review: 0.8,
  done: 1,
};

/** GitHub's own rule, for projects whose work is GitHub issues: closed counts, nothing else does. */
export const CLOSED_ONLY_SCORES: Record<TaskStatus, number> = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, done: 1 };

export const PROGRESS_RULE_TEXT =
  "Tasks count 0 in Backlog and Ready, 0.5 In progress, 0.8 In review, 1 Done. Phase progress is the average; overall progress is the weighted average of phases.";

export interface PhaseProgressInput {
  weight: number;
  taskStatuses: readonly TaskStatus[];
}

/** Returns a fraction in [0, 1]. A phase with no tasks counts as 0. */
export function phaseProgress(taskStatuses: readonly TaskStatus[], scores: Record<TaskStatus, number> = TASK_STATUS_SCORES): number {
  if (taskStatuses.length === 0) return 0;
  const total = taskStatuses.reduce((sum, status) => sum + scores[status], 0);
  return total / taskStatuses.length;
}

/** Weighted average of phase progress. Phases with weight <= 0 are ignored. */
export function overallProgress(phases: readonly PhaseProgressInput[]): number {
  const weighted = phases.filter((phase) => phase.weight > 0);
  const totalWeight = weighted.reduce((sum, phase) => sum + phase.weight, 0);
  if (totalWeight === 0) return 0;
  const sum = weighted.reduce((acc, phase) => acc + phase.weight * phaseProgress(phase.taskStatuses), 0);
  return sum / totalWeight;
}

export function toPercent(fraction: number): number {
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}
