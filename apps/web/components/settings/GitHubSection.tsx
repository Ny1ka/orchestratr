import type { GitHubLinkResult } from "@/lib/github-app";
import type { ProjectRow } from "@/lib/types";

const RESULT_TEXT: Record<GitHubLinkResult, { tone: "sync" | "conflict" | "neutral"; text: string }> = {
  linked: { tone: "sync", text: "Connected. Branch protection is set up within a minute." },
  requested: { tone: "neutral", text: "Install requested. An organization owner has to approve it on GitHub, then install again from here." },
  "not-configured": { tone: "conflict", text: "This server has no GitHub App configured. See “GitHub App” in the README." },
  expired: { tone: "conflict", text: "That install link expired or was started by someone else. Start again from here." },
  "not-owner": { tone: "conflict", text: "Only project owners can connect GitHub." },
  "no-repo": { tone: "conflict", text: "Set the repository above first." },
  "no-access": { tone: "conflict", text: "The App installation can't reach this repository, or you can't. Give the App access to it on GitHub." },
  failed: { tone: "conflict", text: "GitHub didn't confirm the install. Try again." },
};

const PROTECTION_TEXT = {
  on: "Pushes to {branch} are refused; changes land through the merge queue.",
  unavailable: "Branch protection isn't available for this repository, so pushes to {branch} aren't blocked on GitHub. The orx git hooks still refuse them locally.",
  failed: "Setting up branch protection failed. The worker tries again every minute.",
} as const;

export function parseLinkResult(value: string | string[] | undefined): GitHubLinkResult | null {
  return typeof value === "string" && value in RESULT_TEXT ? (value as GitHubLinkResult) : null;
}

export function GitHubSection({
  project,
  canEdit,
  configured,
  installHref,
  result,
}: {
  project: ProjectRow;
  canEdit: boolean;
  configured: boolean;
  installHref: string;
  result: GitHubLinkResult | null;
}) {
  const linked = project.github_installation_id !== null;
  const protection = project.github_protection;
  const message = result ? RESULT_TEXT[result] : null;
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
          {canEdit && configured && project.repo_full_name ? (
            <a href={installHref} className={linked ? "orx-btn orx-btn--ghost" : "orx-btn orx-btn--primary"}>
              {linked ? "Change access" : "Install the GitHub App"}
            </a>
          ) : null}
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
            {!configured
              ? "This server has no GitHub App configured yet, so merging and releases are off."
              : canEdit
                ? "Install the App on the repository's account and give it access to this repository."
                : "A project owner can connect GitHub."}
          </p>
        )}
      </div>
    </section>
  );
}
