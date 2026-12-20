"use server";

import { revalidatePath } from "next/cache";
import {
  generateInviteToken,
  hashInviteToken,
  INVITE_EXPIRY_CHOICES_DAYS,
  inviteExpiryDate,
  invitePath,
  isValidRepoFullName,
} from "@orchestratr/core";
import { getCurrentUser } from "@/lib/data";
import { siteOrigin } from "@/lib/origin";
import { createClient } from "@/lib/supabase/server";

export interface CreateInviteState {
  link: string | null;
  error: string | null;
}

const MAX_USES_LIMIT = 100;

export async function createInvite(projectId: string, slug: string, _previous: CreateInviteState, formData: FormData): Promise<CreateInviteState> {
  const user = await getCurrentUser();
  if (!user) return { link: null, error: "Sign in again to create invites." };

  const role = formData.get("role") === "viewer" ? "viewer" : "builder";
  const expiresInDays = Number(formData.get("expires"));
  const maxUsesRaw = String(formData.get("max_uses") ?? "").trim();
  const maxUses = maxUsesRaw === "" ? null : Number(maxUsesRaw);

  if (!(INVITE_EXPIRY_CHOICES_DAYS as readonly number[]).includes(expiresInDays)) return { link: null, error: "Pick an expiry." };
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > MAX_USES_LIMIT)) {
    return { link: null, error: `Max uses must be between 1 and ${MAX_USES_LIMIT}, or blank for no limit.` };
  }

  const token = generateInviteToken();
  const supabase = await createClient();
  const { error } = await supabase.from("invites").insert({
    project_id: projectId,
    token_hash: await hashInviteToken(token),
    role,
    expires_at: inviteExpiryDate(expiresInDays).toISOString(),
    max_uses: maxUses,
    created_by: user.id,
  });
  if (error) return { link: null, error: "Only owners can create invite links." };

  await supabase.from("events").insert({
    project_id: projectId,
    actor_id: user.id,
    agent: "human",
    type: "invite_created",
    payload_json: { role, expires_in_days: expiresInDays },
  });

  revalidatePath(`/p/${slug}/settings`);
  return { link: `${await siteOrigin()}${invitePath(token)}`, error: null };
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
  const repo = String(formData.get("repo") ?? "").trim();
  const branch = String(formData.get("branch") ?? "").trim() || "main";

  if (!name || name.length > 80) return { error: "Give the project a name under 80 characters.", saved: false };
  if (repo && !isValidRepoFullName(repo)) return { error: "Use the owner/name form for the repository.", saved: false };
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) return { error: "That is not a valid branch name.", saved: false };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .update({ name, repo_full_name: repo || null, default_branch: branch })
    .eq("id", projectId)
    .select("id");
  if (error || !data?.length) return { error: "Only owners can change project details.", saved: false };

  revalidatePath(`/p/${slug}`, "layout");
  return { error: null, saved: true };
}
