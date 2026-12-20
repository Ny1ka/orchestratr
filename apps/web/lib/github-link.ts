// Results of connecting a project to the GitHub App, as the github-link Supabase function reports them.

/** What the github-link Supabase function reports back, through the orchestratr:// link or its /start answer. */
export type GitHubLinkResult = "linked" | "requested" | "not-configured" | "expired" | "not-owner" | "no-repo" | "no-access" | "failed";

const RESULT_TEXT: Record<GitHubLinkResult, { tone: "sync" | "conflict" | "neutral"; text: string }> = {
  linked: { tone: "sync", text: "Connected. Branch protection is set up within a minute." },
  requested: { tone: "neutral", text: "Install requested. An organization owner has to approve it on GitHub, then install again from here." },
  "not-configured": { tone: "conflict", text: "This Orchestratr backend has no GitHub App set up yet, so merging and releases are off. See “GitHub App” in the README." },
  expired: { tone: "conflict", text: "That install expired, or a different GitHub account finished it. Start again from here, signed in to GitHub as yourself." },
  "not-owner": { tone: "conflict", text: "Only project owners can connect GitHub." },
  "no-repo": { tone: "conflict", text: "Set the repository above first." },
  "no-access": { tone: "conflict", text: "The App installation can't reach this repository, or you can't. Give the App access to it on GitHub." },
  failed: { tone: "conflict", text: "GitHub didn't confirm the install. Try again." },
};

export function parseLinkResult(value: string | string[] | undefined | null): GitHubLinkResult | null {
  return typeof value === "string" && value in RESULT_TEXT ? (value as GitHubLinkResult) : null;
}

export function linkResultMessage(result: GitHubLinkResult): { tone: "sync" | "conflict" | "neutral"; text: string } {
  return RESULT_TEXT[result];
}
