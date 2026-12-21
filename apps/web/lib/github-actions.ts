"use server";

import { parseRepoInput } from "@orchestratr/core";
import { revalidatePath } from "next/cache";
import { supabasePublicEnv } from "@/lib/env";
import { type GitHubLinkResult, parseLinkResult, type RepoList, type RepoOption } from "@/lib/github-link";
import { createClient } from "@/lib/supabase/server";

// The github-link Supabase function holds the GitHub App's keys; these ask it things as the signed-in person.

/** The GitHub page that installs the App (and lets the person choose repos), or why there isn't one. */
/** Where GitHub sends the person back to: a project's setup page, account settings, or (neither) New project. */
export interface GitHubTripFrom {
  projectId?: string;
  from?: "settings";
}

export async function startGitHubConnect(from: GitHubTripFrom = {}): Promise<{ url: string | null; result: GitHubLinkResult | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ url?: unknown; result?: unknown }>("github-link/start", { body: from });
  if (error || !data) return { url: null, result: "failed" };
  if (typeof data.url === "string" && data.url.startsWith("https://github.com/")) return { url: data.url, result: null };
  return { url: null, result: parseLinkResult(typeof data.result === "string" ? data.result : null) ?? "failed" };
}

/** GitHub's authorize page, to refresh which repositories (including other people's) the person can reach. */
export async function startGitHubDiscover(from: GitHubTripFrom = {}): Promise<{ url: string | null; result: GitHubLinkResult | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ url?: unknown; result?: unknown }>("github-link/discover", { body: from });
  if (error || !data) return { url: null, result: "failed" };
  if (typeof data.url === "string" && data.url.startsWith("https://github.com/")) return { url: data.url, result: null };
  return { url: null, result: parseLinkResult(typeof data.result === "string" ? data.result : null) ?? "failed" };
}

export async function listMyRepos(): Promise<RepoList> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ configured?: unknown; repos?: unknown; appSlug?: unknown }>("github-link/repos", { body: {} });
  if (error || !data) return { configured: true, repos: [], error: true, appSlug: null };
  const repos = Array.isArray(data.repos)
    ? data.repos.flatMap((repo): RepoOption[] => {
        const value = repo as { fullName?: unknown; defaultBranch?: unknown; private?: unknown; shared?: unknown };
        return typeof value.fullName === "string" && typeof value.defaultBranch === "string"
          ? [{ fullName: value.fullName, defaultBranch: value.defaultBranch, private: value.private === true, shared: value.shared === true }]
          : [];
      })
    : [];
  const appSlug = typeof data.appSlug === "string" && /^[a-z0-9-]{1,100}$/.test(data.appSlug) ? data.appSlug : null;
  return { configured: data.configured !== false, repos, error: false, appSlug };
}

export interface ConnectOutcome {
  result: GitHubLinkResult;
  /** Whether Orchestratr's files went into the repo: committed, already there, or GitHub refused (with why). */
  setup: "committed" | "unchanged" | "failed" | null;
  note: string | null;
}

/** Links the repository to the project and has Orchestratr commit its setup files to it. Owners only. */
export async function connectRepo(projectId: string, slug: string, repo: string): Promise<ConnectOutcome> {
  const fullName = parseRepoInput(repo);
  if (!fullName) return { result: "no-access", setup: null, note: null };
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ result?: unknown; setup?: unknown; note?: unknown }>("github-link/connect", {
    body: { projectId, repo: fullName, publishableKey: supabasePublicEnv().publishableKey },
  });
  revalidatePath(`/p/${slug}`, "layout");
  if (error || !data) return { result: "failed", setup: null, note: null };
  const setup = data.setup === "committed" || data.setup === "unchanged" || data.setup === "failed" ? data.setup : null;
  return {
    result: parseLinkResult(typeof data.result === "string" ? data.result : null) ?? "failed",
    setup,
    note: typeof data.note === "string" ? data.note : null,
  };
}

export type SyncOutcome = "synced" | "recent" | "no-permission" | "no-access" | "no-repo" | "failed";

/** Fills in the project's copy of its GitHub issues, milestones and pull requests now. Any member. */
export async function syncGitHubCopy(projectId: string, slug: string): Promise<{ result: SyncOutcome; note: string | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions.invoke<{ result?: unknown; note?: unknown }>("github-link/sync", { body: { projectId } });
  if (error || !data) return { result: "failed", note: "Orchestratr couldn't reach GitHub just now." };
  const known: SyncOutcome[] = ["synced", "recent", "no-permission", "no-access", "no-repo"];
  const result = known.find((value) => value === data.result) ?? "failed";
  if (result === "synced") revalidatePath(`/p/${slug}`, "layout");
  return { result, note: typeof data.note === "string" ? data.note : null };
}
