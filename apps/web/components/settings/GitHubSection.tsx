import { ConnectRepoPanel, RetrySetupButton } from "@/components/github/ConnectRepoPanel";
import { type GitHubLinkResult, linkResultMessage, type RepoList } from "@/lib/github-link";
import type { ProjectRow } from "@/lib/types";

const PROTECTION_TEXT = {
  on: "Pushes to {branch} are refused; changes land through the merge queue.",
  unavailable: "Branch protection isn't available for this repository, so pushes to {branch} aren't blocked on GitHub. The orx git hooks still refuse them locally.",
  failed: "Setting up branch protection failed. The worker tries again every minute.",
} as const;

export function GitHubSection({
  project,
  canEdit,
  result,
  repos,
}: {
  project: ProjectRow;
  canEdit: boolean;
  result: GitHubLinkResult | null;
  /** The owner's repositories, for connecting one or switching to another. */
  repos: RepoList | null;
}) {
  const linked = project.repo_full_name !== null && project.github_installation_id !== null;
  const protection = project.github_protection;
  const message = result ? linkResultMessage(result) : null;
  return (
    <section id="github" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="github-heading">
      <div className="flex flex-col gap-1">
        <h2 id="github-heading" className="label m-0">
          GitHub
        </h2>
        <p className="caption m-0 text-muted">
          Orchestratr opens pull requests, merges them from the queue once checks pass, protects {project.default_branch}, and turns version tags into releases.
        </p>
      </div>

      {message ? (
        <p role="status" className={`caption m-0 ${message.tone === "sync" ? "text-success" : message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
          {message.text}
        </p>
      ) : null}

      <div className="orx-card flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="title">{project.repo_full_name ?? "No repository yet"}</span>
          <span className={linked ? "orx-pill orx-pill--sync" : "orx-pill orx-pill--neutral"}>{linked ? "Connected" : "Not connected"}</span>
        </div>
        {linked ? (
          <>
            <p className="caption m-0 text-muted">
              <span className="text-text">Setup files: </span>
              {project.repo_setup_at
                ? "Committed. Agents in this repository follow the project's rules."
                : `Not added${project.repo_setup_note ? `: ${project.repo_setup_note}` : "."}`}
            </p>
            {canEdit && !project.repo_setup_at && project.repo_full_name ? (
              <RetrySetupButton projectId={project.id} slug={project.slug} repo={project.repo_full_name} />
            ) : null}
            <p className="caption m-0 text-muted">
              <span className="text-text">Branch protection: </span>
              {protection
                ? PROTECTION_TEXT[protection].replace("{branch}", project.default_branch)
                : "Not set up yet. The worker sets it within a minute of connecting."}
              {project.github_protection_note ? <span className="mono-meta"> ({project.github_protection_note})</span> : null}
            </p>
            {canEdit && repos ? (
              <details className="flex flex-col gap-3">
                <summary className="caption cursor-pointer text-muted">Connect a different repository</summary>
                <div className="pt-3">
                  <ConnectRepoPanel projectId={project.id} slug={project.slug} repos={repos} current={null} />
                </div>
              </details>
            ) : null}
          </>
        ) : canEdit && repos ? (
          <ConnectRepoPanel projectId={project.id} slug={project.slug} repos={repos} current={project.repo_full_name} />
        ) : (
          <p className="caption m-0 text-muted">A project owner can connect GitHub.</p>
        )}
      </div>
    </section>
  );
}
