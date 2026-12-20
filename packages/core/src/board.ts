import { TASK_STATUSES, type TaskStatus } from "./domain";

/** A sort key strictly between two neighbours; either side may be missing. */
export function orderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return 1;
  if (before === null) return (after as number) - 1;
  if (after === null) return before + 1;
  return (before + after) / 2;
}

export interface BoardPosition {
  column: number;
  row: number;
}

export type BoardDirection = "up" | "down" | "left" | "right";

/**
 * Arrow-key focus movement on the board. Moving sideways keeps the row when it can, clamps when the
 * target column is shorter, and skips empty columns.
 */
export function moveBoardFocus(columnLengths: readonly number[], from: BoardPosition, direction: BoardDirection): BoardPosition {
  const length = columnLengths[from.column] ?? 0;
  if (direction === "up") return { column: from.column, row: Math.max(0, from.row - 1) };
  if (direction === "down") return { column: from.column, row: Math.min(Math.max(0, length - 1), from.row + 1) };

  const step = direction === "left" ? -1 : 1;
  for (let column = from.column + step; column >= 0 && column < columnLengths.length; column += step) {
    const targetLength = columnLengths[column] ?? 0;
    if (targetLength > 0) return { column, row: Math.min(from.row, targetLength - 1) };
  }
  return from;
}

export function adjacentStatus(status: TaskStatus, step: -1 | 1): TaskStatus {
  const index = TASK_STATUSES.indexOf(status);
  const next = Math.min(TASK_STATUSES.length - 1, Math.max(0, index + step));
  return TASK_STATUSES[next]!;
}

export const DONE_COLUMN_LIMIT = 10;
