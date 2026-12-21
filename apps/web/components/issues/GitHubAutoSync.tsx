"use client";

import { useEffect } from "react";
import { syncGitHubCopy } from "@/lib/github-actions";

/** Older than this, the copy of the repository's issues is brought up to date when someone opens the project. */
const STALE_MS = 5 * 60_000;
// Across pages in this window, so moving between tabs doesn't ask again.
const asked = new Map<string, number>();

/**
 * Webhooks keep the copy current as things change on GitHub; this catches up when one was missed (or before the first
 * sync): on opening the project and on coming back to the window, at most every five minutes.
 */
export function GitHubAutoSync({ projectId, slug, syncedAt }: { projectId: string; slug: string; syncedAt: string | null }) {
  useEffect(() => {
    const maybeSync = () => {
      const last = Math.max(syncedAt ? Date.parse(syncedAt) : 0, asked.get(projectId) ?? 0);
      if (document.hidden || Date.now() - last < STALE_MS) return;
      asked.set(projectId, Date.now());
      void syncGitHubCopy(projectId, slug);
    };
    maybeSync();
    window.addEventListener("focus", maybeSync);
    return () => window.removeEventListener("focus", maybeSync);
  }, [projectId, slug, syncedAt]);
  return null;
}
