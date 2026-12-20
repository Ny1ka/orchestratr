"use client";

import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { cx } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { ownerInstallMessage, type RepoList } from "@/lib/github-link";
import { ConnectGitHubButton } from "./ConnectGitHubButton";

const SEARCH_FROM = 7;

/**
 * Picks the repository a project works in, from the ones the person's GitHub connection reaches. Before they've
 * connected GitHub it offers that instead. Without a GitHub App on this backend, they paste the repository's link.
 */
export function RepoPicker({
  list,
  value,
  onChange,
  name = "repo",
  projectId,
}: {
  list: RepoList;
  value: string;
  onChange(fullName: string): void;
  name?: string;
  projectId?: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? list.repos.filter((repo) => repo.fullName.toLowerCase().includes(needle)) : list.repos;
  }, [list.repos, query]);

  if (!list.configured) {
    return (
      <label className="flex flex-col gap-2">
        <input
          className="input input--mono"
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="https://github.com/you/your-game"
          autoComplete="off"
          spellCheck={false}
        />
        <input type="hidden" name="repoMode" value="manual" />
        <span className="field-hint">Paste the repository&rsquo;s GitHub link.</span>
      </label>
    );
  }

  if (list.error) {
    return (
      <div className="orx-card flex flex-col items-start gap-3 p-4">
        <p className="body m-0 text-muted">Your repositories didn&rsquo;t load. Check your connection and try again.</p>
        <button type="button" className="orx-btn" onClick={() => router.refresh()}>
          Try again
        </button>
      </div>
    );
  }

  if (list.repos.length === 0) {
    return (
      <div className="orx-card flex flex-col items-start gap-3 p-4">
        <div className="flex flex-col gap-1">
          <span className="title">Connect GitHub</span>
          <span className="body text-muted">
            Orchestratr needs to see the repository your project lives in. GitHub opens in your browser, where you choose which repositories it can see.
          </span>
        </div>
        <ConnectGitHubButton {...(projectId ? { projectId } : {})} />
        <SharedRepoHelp appSlug={list.appSlug} projectId={projectId} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {list.repos.length >= SEARCH_FROM ? (
        <input className="input" type="search" placeholder="Search your repositories" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search repositories" />
      ) : null}
      <div className="repo-picker" role="radiogroup" aria-label="Repository">
        {shown.map((repo) => (
          <label key={repo.fullName} className={cx("repo-picker__option", value === repo.fullName && "repo-picker__option--selected")}>
            <input type="radio" name={name} value={repo.fullName} checked={value === repo.fullName} onChange={() => onChange(repo.fullName)} className="sr-only" />
            <span className="repo-picker__name">{repo.fullName}</span>
            {repo.shared ? <span className="caption text-muted">shared with you</span> : null}
            {repo.private ? <Lock size={13} aria-label="Private" className="text-muted" /> : null}
          </label>
        ))}
        {shown.length === 0 ? <p className="caption m-0 p-3 text-muted">No repository matches &ldquo;{query}&rdquo;.</p> : null}
      </div>
      <ConnectGitHubButton {...(projectId ? { projectId } : {})} quiet label="Don't see it? Choose which of your repositories Orchestratr can see" />
      <SharedRepoHelp appSlug={list.appSlug} projectId={projectId} />
    </div>
  );
}

/**
 * For a repository someone else owns. GitHub lets only its owner install the App; once they have, anyone with write
 * access finds it here. The message for the owner carries the install link.
 */
function SharedRepoHelp({ appSlug, projectId }: { appSlug: string | null; projectId: string | undefined }) {
  return (
    <details className="flex flex-col gap-2">
      <summary className="repo-picker__more">Is the repository someone else&rsquo;s?</summary>
      <div className="flex flex-col gap-3 pt-2">
        <p className="caption m-0 text-muted">
          You can use a repository you can push to once its owner has installed the Orchestratr App on it. GitHub only lets the owner do that, and they
          don&rsquo;t need an Orchestratr account.
        </p>
        {appSlug ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="caption text-muted">Not installed yet? Send the owner this message:</span>
            <CopyButton value={ownerInstallMessage(appSlug)} label="Copy message for the owner" />
          </div>
        ) : null}
        <div className="flex flex-col items-start gap-1">
          <span className="caption text-muted">Once they have, or if it&rsquo;s already installed:</span>
          <ConnectGitHubButton {...(projectId ? { projectId } : {})} mode="discover" label="Find repositories shared with me" />
        </div>
      </div>
    </details>
  );
}
