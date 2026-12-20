"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { type GitHubTripFrom, startGitHubConnect, startGitHubDiscover } from "@/lib/github-actions";
import { type GitHubLinkResult, linkResultMessage } from "@/lib/github-link";

/**
 * Opens GitHub in the person's browser: to install the Orchestratr GitHub App on the repositories they choose
 * ("install"), or only to refresh what they can reach, such as repositories someone else shared ("discover"). GitHub
 * sends them back to the app through an orchestratr:// link; the page also refreshes when they switch back to it.
 */
export function ConnectGitHubButton({
  projectId,
  label = "Connect GitHub",
  quiet = false,
  mode = "install",
  fromSettings = false,
  primary = mode === "install",
}: {
  /** The main action on its page. Defaults to true for installing. */
  primary?: boolean;
  projectId?: string;
  /** Started on account settings: GitHub comes back there. */
  fromSettings?: boolean;
  label?: string;
  quiet?: boolean;
  mode?: "install" | "discover";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<GitHubLinkResult | null>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    if (!opened) return;
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [opened, router]);

  const onClick = () =>
    startTransition(async () => {
      setResult(null);
      const from: GitHubTripFrom = projectId ? { projectId } : fromSettings ? { from: "settings" } : {};
      const answer = mode === "install" ? await startGitHubConnect(from) : await startGitHubDiscover(from);
      if (answer.url) {
        window.open(answer.url, "_blank", "noopener,noreferrer");
        setOpened(true);
      } else setResult(answer.result ?? "failed");
    });

  const message = result ? linkResultMessage(result) : null;
  return (
    <span className="flex flex-col items-start gap-1">
      <button type="button" onClick={onClick} disabled={pending} className={quiet ? "repo-picker__more" : primary ? "orx-btn orx-btn--primary" : "orx-btn"}>
        {pending ? "Opening GitHub" : label}
      </button>
      {opened && !message ? <span className="caption text-muted">Finish on GitHub in your browser. You&rsquo;ll come straight back here.</span> : null}
      {message ? (
        <span role="status" className={`caption ${message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
          {message.text}
        </span>
      ) : null}
    </span>
  );
}
