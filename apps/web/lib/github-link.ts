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
}

export interface RepoList {
  /** False when this backend has no GitHub App, so repos can't be listed. */
  configured: boolean;
  repos: RepoOption[];
  /** The list couldn't be loaded right now. */
  error: boolean;
}
