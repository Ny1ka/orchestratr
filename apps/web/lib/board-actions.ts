import type { TaskStatus } from "@orchestratr/core";

export interface BoardActionResult {
  error: string | null;
}

export interface TaskFields {
  title: string;
  description: string;
  status: TaskStatus;
  phaseId: string | null;
  areaIds: string[];
  assigneeId: string | null;
}

export type MoveTaskAction = (taskId: string, status: TaskStatus, order: number) => Promise<BoardActionResult>;
export type SaveTaskAction = (taskId: string | null, fields: TaskFields, order: number) => Promise<BoardActionResult>;
