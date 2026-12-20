import type { ProjectRow } from "@/lib/types";
import { type GitHubLinkResult, linkResultMessage } from "@/lib/github-link";
import { InstallGitHubButton } from "./InstallGitHubButton";

const PROTECTION_TEXT = {
  on: "Pushes to {branch} are refused; changes land through the merge queue.",
  unavailable: "Branch protection isn't available for this repository, so pushes to {branch} aren't blocked on GitHub. The orx git hooks still refuse them locally.",
  failed: "Setting up branch protection failed. The worker tries again every minute.",
} as const;

export function GitHubSection({
  project,
  canEdit,
  result,
}: {
  project: ProjectRow;
  canEdit: boolean;
  result: GitHubLinkResult | null;
}) {
  const linked = project.github_installation_id !== null;
  const protection = project.github_protection;
  const message = result ? linkResultMessage(result) : null;
  return (
    <section id="github" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="github-heading">
      <div className="flex flex-col gap-1">
        <h2 id="github-heading" className="label m-0">
          GitHub
        </h2>
        <p className="caption m-0 text-muted">
          The Orchestratr GitHub App opens pull requests, merges them from the queue once checks pass, protects {project.default_branch}, and turns version tags into
          releases.
        </p>
      </div>

      {message ? (
        <p role="status" className={`caption m-0 ${message.tone === "sync" ? "text-success" : message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
          {message.text}
        </p>
      ) : null}

      <div className="orx-card flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="title">{project.repo_full_name ?? "No repository set"}</span>
          <span className={linked ? "orx-pill orx-pill--sync" : "orx-pill orx-pill--neutral"}>{linked ? "App installed" : "Not connected"}</span>
          <span className="flex-1" />
          {canEdit && project.repo_full_name ? <InstallGitHubButton projectId={project.id} linked={linked} /> : null}
        </div>
        {linked ? (
          <p className="caption m-0 text-muted">
            <span className="text-text">Branch protection: </span>
            {protection
              ? PROTECTION_TEXT[protection].replace("{branch}", project.default_branch)
              : "Not set up yet. The worker sets it within a minute of connecting."}
            {project.github_protection_note ? <span className="mono-meta"> ({project.github_protection_note})</span> : null}
          </p>
        ) : (
          <p className="caption m-0 text-muted">
            {canEdit
              ? project.repo_full_name
                ? "Install the App on the repository's account and give it access to this repository. GitHub opens in your browser, then sends you back here."
                : "Set the repository above first."
              : "A project owner can connect GitHub."}
          </p>
        )}
      </div>
    </section>
  );
}
