"use client";

import { useState, useTransition } from "react";
import { Button } from "@orchestratr/ui";
import { connectRepo, type ConnectOutcome } from "@/lib/github-actions";
import { linkResultMessage, type RepoList } from "@/lib/github-link";
import { RepoPicker } from "./RepoPicker";

/** For a project without a connected repository: pick one, and Orchestratr links it and commits its files. */
export function ConnectRepoPanel({ projectId, slug, repos, current }: { projectId: string; slug: string; repos: RepoList; current: string | null }) {
  const [repo, setRepo] = useState(current ?? "");
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  const canPick = repos.configured && !repos.error && repos.repos.length > 0;

  const connect = () =>
    startTransition(async () => {
      setOutcome(await connectRepo(projectId, slug, repo));
    });

  const message = outcome && outcome.result !== "connected" ? linkResultMessage(outcome.result) : null;
  return (
    <div className="flex flex-col gap-3">
      <RepoPicker list={repos} value={repo} onChange={setRepo} name="connect-repo" projectId={projectId} />
      {canPick || !repos.configured ? (
        <div className="flex flex-col items-start gap-2">
          <Button variant="primary" onClick={connect} disabled={pending || !repo}>
            {pending ? "Connecting" : "Connect this repository"}
          </Button>
          {pending ? <span className="caption text-muted">Linking it and adding Orchestratr&rsquo;s files. This takes a few seconds.</span> : null}
        </div>
      ) : null}
      {message ? (
        <p role="status" className="caption m-0 text-danger">
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

/** When the repository is linked but GitHub refused Orchestratr's commit: say why, and try again. */
export function RetrySetupButton({ projectId, slug, repo }: { projectId: string; slug: string; repo: string }) {
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="primary" onClick={() => startTransition(async () => setOutcome(await connectRepo(projectId, slug, repo)))} disabled={pending}>
        {pending ? "Trying again" : "Try again"}
      </Button>
      {outcome?.setup === "failed" && outcome.note ? <span className="caption text-danger">{outcome.note}</span> : null}
    </div>
  );
}
