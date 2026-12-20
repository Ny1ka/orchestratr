"use server";

import { parseSpec, SPEC_MAX_BYTES } from "@orchestratr/core";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// Importing a project's spec into the board. The github-link function reads files from the connected repository; the
// database merges the plan (import_project_plan in migration 20261220000013), so a re-import never duplicates anything.

export interface SpecFile {
  path: string;
  size: number;
}

/** Markdown files in the project's repository that look like a spec, best first. Empty when there are none (or no repo). */
export async function findSpecFiles(projectId: string): Promise<{ files: SpecFile[]; error: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ files?: unknown }>("github-link/spec-files", { body: { projectId } });
  if (error || !data) return { files: [], error: true };
  const files = Array.isArray(data.files)
    ? data.files.flatMap((file): SpecFile[] => {
        const value = file as { path?: unknown; size?: unknown };
        return typeof value.path === "string" ? [{ path: value.path, size: typeof value.size === "number" ? value.size : 0 }] : [];
      })
    : [];
  return { files, error: false };
}

/** One of those files' text. */
export async function readSpecFile(projectId: string, path: string): Promise<{ content: string } | { error: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ content?: unknown; error?: unknown }>("github-link/spec-file", { body: { projectId, path } });
  if (error || !data || typeof data.content !== "string") {
    return { error: typeof data?.error === "string" ? data.error : "That file couldn't be read from GitHub. Try again, or upload it instead." };
  }
  return { content: data.content };
}

export interface SpecImportInput {
  source: "repo" | "upload";
  path: string | null;
  content: string;
}

export type SpecImportResult =
  | { ok: true; phasesAdded: number; phasesReplaced: number; tasksAdded: number; tasksAdvanced: number; tasksUnchanged: number }
  | { ok: false; error: string };

/** Reads the spec again here (never trusting the preview) and merges it into the board. Owners and builders only. */
export async function importSpec(projectId: string, slug: string, input: SpecImportInput): Promise<SpecImportResult> {
  if (new TextEncoder().encode(input.content).length > SPEC_MAX_BYTES) return { ok: false, error: "That file is over 512 KB. Import a shorter spec." };
  const plan = parseSpec(input.content);
  if (plan.phases.every((phase) => phase.tasks.length === 0)) {
    return { ok: false, error: "No phases or tasks were found in that file. Ask Claude Code to read it instead (below)." };
  }
  const path = input.path ? input.path.slice(0, 500) : null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_project_plan", {
    target_project_id: projectId,
    plan,
    spec: { source: input.source === "repo" ? "repo" : "upload", path, content: input.content },
  });
  if (error || !data) {
    const known = error && (error.code === "P0001" || error.code === "42501");
    return { ok: false, error: known ? `${error.message}.` : "The import didn't go through. Try again." };
  }
  revalidatePath(`/p/${slug}`, "layout");
  const summary = data as { phases_added: number; phases_replaced: number; tasks_added: number; tasks_advanced: number; tasks_unchanged: number };
  return {
    ok: true,
    phasesAdded: summary.phases_added,
    phasesReplaced: summary.phases_replaced,
    tasksAdded: summary.tasks_added,
    tasksAdvanced: summary.tasks_advanced,
    tasksUnchanged: summary.tasks_unchanged,
  };
}

/** Notes that the person has opened a page the setup guide asks them to look at. */
export async function markSetupSeen(projectId: string, slug: string, which: "board" | "invites"): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_setup_seen", { target_project_id: projectId, which });
  if (!error) revalidatePath(`/p/${slug}`, "layout");
}
