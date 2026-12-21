"use server";

import { revalidatePath } from "next/cache";
import {
  generateInviteToken,
  hashInviteToken,
  inviteAppLink,
  inviteExpiresAt,
  inviteMessage,
} from "@orchestratr/core";
import { getCurrentUser } from "@/lib/data";
import { desktopDownloadUrl } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export interface CreatedInvite {
  /** orchestratr://join/<token>: opens the desktop app on the join screen. */
  link: string;
  /** The token itself, to paste under Join a project. */
  code: string;
  /** Ready to send: where to download the app, the link, and the code. */
  message: string;
}

export interface CreateInviteState {
  invite: CreatedInvite | null;
  error: string | null;
}

const MAX_USES_LIMIT = 100;

export async function createInvite(projectId: string, slug: string, projectName: string, _previous: CreateInviteState, formData: FormData): Promise<CreateInviteState> {
  const user = await getCurrentUser();
  if (!user) return { invite: null, error: "Sign in again to create invites." };

  const role = formData.get("role") === "viewer" ? "viewer" : "builder";
  const expiresAt = inviteExpiresAt(String(formData.get("expires") ?? ""));
  const maxUsesRaw = String(formData.get("max_uses") ?? "").trim();
  const maxUses = maxUsesRaw === "" ? null : Number(maxUsesRaw);

  if (!expiresAt) return { invite: null, error: "Pick an expiry." };
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > MAX_USES_LIMIT)) {
    return { invite: null, error: `Max uses must be between 1 and ${MAX_USES_LIMIT}, or blank for no limit.` };
  }

  const token = generateInviteToken();
  const supabase = await createClient();
  const { error } = await supabase.from("invites").insert({
    project_id: projectId,
    token_hash: await hashInviteToken(token),
    role,
    expires_at: expiresAt,
    max_uses: maxUses,
    created_by: user.id,
  });
  if (error) return { invite: null, error: "Only owners can create invites." };

  revalidatePath(`/p/${slug}/settings`);
  return {
    invite: { link: inviteAppLink(token), code: token, message: inviteMessage({ projectName, token, downloadUrl: desktopDownloadUrl() }) },
    error: null,
  };
}

/** Gives an invite more time (or no expiry), bringing an expired one back. Owners only (row-level security). */
export async function extendInvite(inviteId: string, slug: string, formData: FormData): Promise<void> {
  const expiresAt = inviteExpiresAt(String(formData.get("expires") ?? ""));
  if (!expiresAt) return;
  const supabase = await createClient();
  await supabase.from("invites").update({ expires_at: expiresAt }).eq("id", inviteId).is("revoked_at", null);
  revalidatePath(`/p/${slug}/settings`);
}

export async function revokeInvite(inviteId: string, slug: string): Promise<void> {
  const supabase = await createClient();
  await supabase.from("invites").update({ revoked_at: new Date().toISOString() }).eq("id", inviteId).is("revoked_at", null);
  revalidatePath(`/p/${slug}/settings`);
}

export interface UpdateProjectState {
  error: string | null;
  saved: boolean;
}

export async function updateProjectDetails(projectId: string, slug: string, _previous: UpdateProjectState, formData: FormData): Promise<UpdateProjectState> {
  const name = String(formData.get("name") ?? "").trim();
  const branch = String(formData.get("branch") ?? "").trim() || "main";

  if (!name || name.length > 80) return { error: "Give the project a name under 80 characters.", saved: false };
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) return { error: "That is not a valid branch name.", saved: false };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .update({ name, default_branch: branch })
    .eq("id", projectId)
    .select("id");
  if (error || !data?.length) return { error: "Only owners can change project details.", saved: false };

  revalidatePath(`/p/${slug}`, "layout");
  return { error: null, saved: true };
}
