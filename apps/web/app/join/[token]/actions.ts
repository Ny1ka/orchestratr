"use server";

import { redirect } from "next/navigation";
import { isPlausibleInviteToken } from "@orchestratr/core";
import { createClient } from "@/lib/supabase/server";

export interface JoinState {
  error: string | null;
}

export async function acceptInvite(token: string, _previous: JoinState): Promise<JoinState> {
  if (!isPlausibleInviteToken(token)) return { error: "This invite link is not valid." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invite", { raw_token: token });
  if (error || typeof data !== "string") {
    return { error: error?.code === "P0001" ? "This invite link has expired. Ask for a new one." : "This invite link is not valid." };
  }
  redirect(`/p/${data}/setup`);
}
