"use server";

import type { BoardActionResult } from "@/lib/board-actions";

export async function previewMoveTask(): Promise<BoardActionResult> {
  return { error: process.env.NODE_ENV === "development" ? null : "Not available" };
}

export async function previewSaveTask(): Promise<BoardActionResult> {
  return { error: process.env.NODE_ENV === "development" ? null : "Not available" };
}

export async function previewPhaseAction(): Promise<{ error: string | null }> {
  return { error: process.env.NODE_ENV === "development" ? null : "Not available" };
}

export async function previewAreaAction(): Promise<{ error: string | null }> {
  return { error: process.env.NODE_ENV === "development" ? null : "Not available" };
}
