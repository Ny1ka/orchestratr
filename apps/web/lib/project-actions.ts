"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Deleting, restoring and leaving projects. The rules live in the database (migration 20261220000012); these only
// call them and pass their messages on, which are written for people.

export interface DeletionFormState {
  error: string | null;
}

function message(error: { message: string; code?: string } | null, fallback: string): string {
  return error && (error.code === "P0001" || error.code === "42501") ? `${error.message}.` : fallback;
}

/** An owner asks to delete the project (typing its name). With no one else to ask it goes straight to the trash. */
export async function requestDeletion(projectId: string, slug: string, _previous: DeletionFormState, formData: FormData): Promise<DeletionFormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_project_deletion", { target_project_id: projectId, confirm_name: String(formData.get("confirm") ?? "") });
  if (error) return { error: message(error, "That didn't go through. Try again.") };
  if (data === "deleted") redirect("/settings?deleted=1");
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

/** Approve (true) or keep the project (false, which calls the deletion off for everyone). */
export async function voteDeletion(projectId: string, slug: string, approve: boolean): Promise<void> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("vote_project_deletion", { target_project_id: projectId, approve });
  if (data === "deleted") redirect("/settings?deleted=1");
  revalidatePath(`/p/${slug}`, "layout");
}

export async function cancelDeletion(projectId: string, slug: string): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc("cancel_project_deletion", { target_project_id: projectId });
  revalidatePath(`/p/${slug}`, "layout");
}

export async function restoreProject(projectId: string): Promise<void> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("restore_project", { target_project_id: projectId });
  if (error || typeof data !== "string") {
    revalidatePath("/settings");
    return;
  }
  redirect(`/p/${data}`);
}

export interface LeaveState {
  error: string | null;
}

export async function leaveProject(projectId: string, _previous: LeaveState): Promise<LeaveState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_project", { target_project_id: projectId });
  if (error) return { error: message(error, "You weren't able to leave. Try again.") };
  redirect("/");
}

/** Owners hand ownership to someone (so they can leave). The database allows only owners to change roles. */
export async function makeOwner(projectId: string, slug: string, formData: FormData): Promise<void> {
  const userId = String(formData.get("user") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(userId)) return;
  const supabase = await createClient();
  await supabase.from("memberships").update({ role: "owner" }).eq("project_id", projectId).eq("user_id", userId);
  revalidatePath(`/p/${slug}`, "layout");
  revalidatePath("/settings");
}
