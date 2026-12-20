import "server-only";

export interface GitHubAppConfig {
  slug: string;
  clientId: string;
  clientSecret: string;
}

/** The App's public slug and OAuth client. Unset means this server has no GitHub App, and Settings says so. */
export function githubAppConfig(): GitHubAppConfig | null {
  const slug = process.env.GITHUB_APP_SLUG;
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET;
  if (!slug || !clientId || !clientSecret) return null;
  return { slug, clientId, clientSecret };
}

/** Signs the install state. Derived from the client secret so there is one less secret to manage. */
export function installStateKey(config: GitHubAppConfig): string {
  return `orx-install-state:${config.clientSecret}`;
}

export const INSTALL_COOKIE = "orx-gh-install";
export const INSTALL_TTL_MS = 15 * 60 * 1000;

export type GitHubLinkResult =
  | "linked"
  | "requested"
  | "not-configured"
  | "expired"
  | "not-owner"
  | "no-repo"
  | "no-access"
  | "failed";

/** Trades the OAuth code for a short-lived user token. The token is used once here and never stored or logged. */
export async function exchangeCodeForUserToken(config: GitHubAppConfig, code: string, redirectUri: string): Promise<string | null> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: redirectUri }),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { access_token?: unknown };
  return typeof body.access_token === "string" && body.access_token ? body.access_token : null;
}

const MAX_REPO_PAGES = 20;

/**
 * True when the person who just authorized can see `repoFullName` through this installation:
 * GET /user/installations/{id}/repositories lists only repos that both the installation and the user can access.
 */
export async function installationIncludesRepo(userToken: string, installationId: number, repoFullName: string): Promise<boolean> {
  const wanted = repoFullName.toLowerCase();
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const response = await fetch(`https://api.github.com/user/installations/${installationId}/repositories?per_page=100&page=${page}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${userToken}`, "X-GitHub-Api-Version": "2026-03-10" },
      cache: "no-store",
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { repositories?: { full_name?: string }[] };
    const repositories = body.repositories ?? [];
    if (repositories.some((repo) => repo.full_name?.toLowerCase() === wanted)) return true;
    if (repositories.length < 100) return false;
  }
  return false;
}
