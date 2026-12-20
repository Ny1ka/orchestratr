"use server";

import { revalidatePath } from "next/cache";
import { TASK_STATUSES, type TaskStatus } from "@orchestratr/core";
import type { BoardActionResult, TaskFields } from "@/lib/board-actions";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 10_000;

function isStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export async function moveTask(slug: string, taskId: string, status: TaskStatus, order: number): Promise<BoardActionResult> {
  if (!isUuid(taskId) || !isStatus(status) || !Number.isFinite(order)) return { error: "That move was not valid." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("tasks").update({ status, order }).eq("id", taskId).select("id");
  if (error || !data?.length) return { error: "The card was not moved. Viewers can't change the board." };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function saveTask(slug: string, projectId: string, taskId: string | null, fields: TaskFields, order: number): Promise<BoardActionResult> {
  const title = fields.title.trim();
  if (!title || title.length > TITLE_MAX) return { error: `Give the task a title under ${TITLE_MAX} characters.` };
  if (fields.description.length > DESCRIPTION_MAX) return { error: "The description is too long." };
  if (!isStatus(fields.status) || !Number.isFinite(order)) return { error: "That status is not valid." };
  if (fields.phaseId !== null && !isUuid(fields.phaseId)) return { error: "That phase is not valid." };
  if (fields.assigneeId !== null && !isUuid(fields.assigneeId)) return { error: "That assignee is not valid." };
  if (!fields.areaIds.every(isUuid)) return { error: "A file area is not valid." };

  const row = {
    title,
    description: fields.description,
    status: fields.status,
    phase_id: fields.phaseId,
    area_ids: fields.areaIds,
    assignee_id: fields.assigneeId,
    order,
  };

  const supabase = await createClient();
  const result = taskId
    ? isUuid(taskId)
      ? await supabase.from("tasks").update(row).eq("id", taskId).select("id")
      : null
    : isUuid(projectId)
      ? await supabase.from("tasks").insert({ ...row, project_id: projectId }).select("id")
      : null;

  if (result?.error?.code === "23503") return { error: "That assignee or file area isn't part of this project." };
  if (!result || result.error || !result.data?.length) return { error: "The task was not saved. Viewers can't change tasks." };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}
