"use server";

import { type GitHubLinkResult, parseLinkResult } from "@/lib/github-link";
import { createClient } from "@/lib/supabase/server";

/**
 * Asks the github-link Supabase function, as the signed-in owner, for the GitHub page that installs the App.
 * The App's secrets live only in that function, never in the desktop app.
 */
export async function startGitHubInstall(projectId: string): Promise<{ url: string | null; result: GitHubLinkResult | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ url?: unknown; result?: unknown }>("github-link/start", { body: { projectId } });
  if (error || !data) return { url: null, result: "failed" };
  if (typeof data.url === "string" && data.url.startsWith("https://github.com/")) return { url: data.url, result: null };
  return { url: null, result: parseLinkResult(typeof data.result === "string" ? data.result : null) ?? "failed" };
}
