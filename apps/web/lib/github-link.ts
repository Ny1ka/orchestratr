// Results of connecting GitHub, as the github-link Supabase function reports them.

/** What the github-link Supabase function reports back, through the orchestratr:// link or its answers. */
export type GitHubLinkResult = "connected" | "requested" | "not-configured" | "expired" | "not-owner" | "no-access" | "failed";

const RESULT_TEXT: Record<GitHubLinkResult, { tone: "sync" | "conflict" | "neutral"; text: string }> = {
  connected: { tone: "sync", text: "GitHub is connected." },
  requested: { tone: "neutral", text: "GitHub sent your request to the organization's owners. Once one of them approves it, press Connect GitHub again." },
  "not-configured": { tone: "conflict", text: "This copy of Orchestratr has no GitHub App set up, so it can't see your repositories." },
  expired: { tone: "conflict", text: "That took too long, or a different GitHub account finished it. Try again, signed in to GitHub as yourself." },
  "not-owner": { tone: "conflict", text: "Only project owners can connect a repository." },
  "no-access": { tone: "conflict", text: "Orchestratr can't see that repository. Give it access on GitHub, then try again." },
  failed: { tone: "conflict", text: "GitHub didn't confirm it. Try again." },
};

export function parseLinkResult(value: string | string[] | undefined | null): GitHubLinkResult | null {
  return typeof value === "string" && value in RESULT_TEXT ? (value as GitHubLinkResult) : null;
}

export function linkResultMessage(result: GitHubLinkResult): { tone: "sync" | "conflict" | "neutral"; text: string } {
  return RESULT_TEXT[result];
}

/** A repository the person's GitHub connection reaches. */
export interface RepoOption {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  /** Someone else's repository the person can push to (they're a collaborator). */
  shared: boolean;
}

export interface RepoList {
  /** False when this backend has no GitHub App, so repos can't be listed. */
  configured: boolean;
  repos: RepoOption[];
  /** The list couldn't be loaded right now. */
  error: boolean;
  /** The GitHub App's slug, for the install link a collaborator sends a repository's owner. */
  appSlug: string | null;
}

/** The page where a repository's owner installs the Orchestratr App and picks repositories. */
export function appInstallUrl(appSlug: string): string {
  return `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`;
}

/** What a collaborator sends a repository's owner, so they install the App on it. */
export function ownerInstallMessage(appSlug: string, repo?: string): string {
  return [
    `Hi! I'd like to use Orchestratr to coordinate our AI coding agents${repo ? ` on ${repo}` : ""}. Could you install the Orchestratr App on the repository? It takes a minute:`,
    "",
    appInstallUrl(appSlug),
    "",
    "Choose the repository there and approve. You don't need an Orchestratr account. Thanks!",
  ].join("\n");
}
