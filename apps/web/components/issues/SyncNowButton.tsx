"use client";

import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { syncGitHubCopy } from "@/lib/github-actions";

/** Brings the copy of the repository's issues up to date now (webhooks normally keep it current on their own). */
export function SyncNowButton({ projectId, slug, label = "Sync now" }: { projectId: string; slug: string; label?: string }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className="orx-btn orx-btn--ghost"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const outcome = await syncGitHubCopy(projectId, slug);
            setMessage(outcome.result === "synced" || outcome.result === "recent" ? null : (outcome.note ?? "That didn't work. Try again in a minute."));
          })
        }
      >
        <RefreshCw size={14} aria-hidden className={pending ? "issues-sync--spinning" : undefined} /> {pending ? "Syncing…" : label}
      </button>
      {message ? (
        <span role="alert" className="caption text-danger">
          {message}
        </span>
      ) : null}
    </span>
  );
}
