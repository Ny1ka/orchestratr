"use client";

import { useState, useTransition } from "react";
import { startGitHubInstall } from "@/app/p/[slug]/settings/github-actions";
import { type GitHubLinkResult, linkResultMessage } from "@/lib/github-link";

/** Asks the backend for the App's install page and opens it in the browser; GitHub sends the person back via orchestratr://. */
export function InstallGitHubButton({ projectId, linked }: { projectId: string; linked: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<GitHubLinkResult | null>(null);
  const [opened, setOpened] = useState(false);

  const onClick = () =>
    startTransition(async () => {
      setResult(null);
      const answer = await startGitHubInstall(projectId);
      if (answer.url) {
        window.open(answer.url, "_blank", "noopener,noreferrer");
        setOpened(true);
      } else setResult(answer.result ?? "failed");
    });

  const message = result ? linkResultMessage(result) : null;
  return (
    <span className="flex flex-col items-end gap-1">
      <button type="button" onClick={onClick} disabled={pending} className={linked ? "orx-btn orx-btn--ghost" : "orx-btn orx-btn--primary"}>
        {pending ? "Opening GitHub" : linked ? "Change access" : "Install the GitHub App"}
      </button>
      {opened && !message ? <span className="caption text-muted">Finish on GitHub in your browser.</span> : null}
      {message ? (
        <span role="status" className={`caption ${message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
          {message.text}
        </span>
      ) : null}
    </span>
  );
}
