// Connecting GitHub, run as the `github-link` Supabase Edge Function so the GitHub App's private key and client secret
// never ship inside the desktop app. Plain TypeScript with its dependencies passed in, so the tests run it under Node;
// index.ts wires it to Deno and Supabase.
//
// The flow a person sees: Connect GitHub (install the App on the repos they choose, in their browser) → back in the app,
// pick a repo while creating a project → Orchestratr links it and commits its setup files. Routes:
//   POST /start    signed in: the GitHub URL that installs the App, carrying a signed state
//   POST /discover signed in: the GitHub URL that only refreshes what the person can reach (repos shared with them)
//   GET  /setup    GitHub's Setup URL after installing: asks the person to authorize, to prove who they are
//   GET  /callback records every installation the person can reach, then sends the browser back to the app
//   POST /repos    signed in: the repos the person can link
//   POST /connect  signed in, project owner: link a repo to the project and commit the setup files
//   POST /spec-files  signed in, project owner: Markdown files in the project's repo that look like a spec
//   POST /spec-file   signed in, project owner: one of those files' text, to import
//
// Collaborators: GitHub lets only a repository's owner install an App on it. Someone with write access to a repo
// whose owner installed the App sees it too: /callback asks GitHub, with the person's own token, which repositories
// they can reach and with what permission, and /connect checks that permission again, live, before committing.
import { signInstallState, verifyInstallState } from "../../../packages/core/src/signing.ts";
import { githubAppJwt } from "../../../packages/core/src/github-app-auth.ts";
import { parseRepoInput, planRepoSetup, repoSetupPaths, type ProjectConfig } from "../../../packages/core/src/repo-setup.ts";
import { SPEC_MAX_BYTES, specCandidates } from "../../../packages/core/src/spec.ts";
import { type GitHubIssueRow, type GitHubMilestoneRow, type GitHubPullRow, issueFromApi, milestoneFromApi, pullFromApi } from "../../../packages/core/src/github.ts";
import { commitFiles, type GitHubFiles } from "./github-repo.ts";

export type LinkResult = "connected" | "requested" | "not-configured" | "expired" | "not-owner" | "failed";

export interface LinkConfig {
  appSlug: string;
  appId: string;
  privateKey: string;
  clientId: string;
  clientSecret: string;
  /** This function's public URL, e.g. https://<ref>.supabase.co/functions/v1/github-link */
  functionUrl: string;
  /** The project's public Supabase URL, written into the repo's .orx/project.json. */
  supabaseUrl: string;
}

export interface LinkProject {
  id: string;
  slug: string;
  name: string;
  template: string;
  repo_full_name: string | null;
  default_branch: string;
  github_installation_id: number | null;
}

/** Database and auth lookups, made with the service role. */
export interface LinkStore {
  /** The user an access token belongs to, or null when it isn't a valid session. */
  userFromToken(token: string): Promise<string | null>;
  project(projectId: string): Promise<LinkProject | null>;
  role(projectId: string, userId: string): Promise<string | null>;
  /** The GitHub account id the user signed in to Orchestratr with. */
  githubIdOf(userId: string): Promise<string | null>;
  /** Replaces what the person can reach with what GitHub just said. */
  saveAccess(userId: string, installations: ReachableInstallation[]): Promise<boolean>;
  installationsOf(userId: string): Promise<{ id: number; owned: boolean }[]>;
  /** Repositories in other people's installations the person could push to when they last connected. */
  sharedRepos(userId: string): Promise<(SharedRepo & { installationId: number })[]>;
  forgetInstallation(installationId: number): Promise<void>;
  /** admin: whether the person linking administers the repo (branch protection is theirs to turn on). */
  connect(projectId: string, repo: string, branch: string, installationId: number, admin: boolean): Promise<boolean>;
  recordSetup(projectId: string, done: boolean, note: string | null): Promise<void>;
  /** When the GitHub copy was last filled in by a full sync (ms since epoch), or null. */
  syncedAt(projectId: string): Promise<number | null>;
  /** Replaces the project's GitHub copy with what the repository has now (complete: the listing wasn't cut short). */
  applySync(projectId: string, copy: GitHubCopy, complete: boolean): Promise<boolean>;
  recordSyncFailure(projectId: string, note: string): Promise<void>;
}

export interface GitHubCopy {
  issues: GitHubIssueRow[];
  pulls: GitHubPullRow[];
  milestones: GitHubMilestoneRow[];
}

export interface LinkDeps {
  config: LinkConfig | null;
  store: LinkStore;
  fetch: typeof fetch;
  now(): number;
  log(message: string): void;
}

export interface RepoOption {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  installationId: number;
  /** In someone else's installation: the person is a collaborator, not the owner. */
  shared: boolean;
}

export interface SharedRepo {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  admin: boolean;
}

/** An installation as the person reaches it. repos is filled only for installations on someone else's account. */
export interface ReachableInstallation {
  id: number;
  account: string;
  owned: boolean;
  repos: SharedRepo[];
}

export const INSTALL_TTL_MS = 15 * 60 * 1000;
const MAX_PAGES = 20;
export const GITHUB_API_VERSION = "2026-03-10";
const PUBLISHABLE_KEY = /^(sb_publishable_[A-Za-z0-9_-]{10,200}|eyJ[A-Za-z0-9_.-]{20,2000})$/;

function stateKey(config: LinkConfig): string {
  return `orx-install-state:${config.clientSecret}`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** Back to the desktop app: where connecting started (a project's setup page or account settings), otherwise New project. */
function backToApp(slug: string | null, result: LinkResult, toSettings = false): Response {
  const target = toSettings
    ? `orchestratr://settings?github=${result}`
    : slug
      ? `orchestratr://p/${encodeURIComponent(slug)}/setup?github=${result}`
      : `orchestratr://new?github=${result}`;
  return new Response(null, { status: 302, headers: { location: target } });
}

function githubHeaders(token: string): Record<string, string> {
  return { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": GITHUB_API_VERSION, "User-Agent": "orchestratr" };
}

async function githubJson<T>(deps: LinkDeps, url: string, token: string): Promise<T | null> {
  const response = await deps.fetch(url, { headers: githubHeaders(token) });
  return response.ok ? ((await response.json()) as T) : null;
}

/** Trades the OAuth code for a short-lived user token. Used once here and never stored or logged. */
async function exchangeCode(deps: LinkDeps, config: LinkConfig, code: string): Promise<string | null> {
  const response = await deps.fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: `${config.functionUrl}/callback` }),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { access_token?: unknown };
  return typeof body.access_token === "string" && body.access_token ? body.access_token : null;
}

/** Every installation of the App the person who authorized can reach, with the account it's on. */
async function userInstallations(deps: LinkDeps, token: string): Promise<{ id: number; account: string; accountId: number | null }[]> {
  const found: { id: number; account: string; accountId: number | null }[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await githubJson<{ installations?: { id?: number; account?: { login?: string; id?: number } }[] }>(
      deps,
      `https://api.github.com/user/installations?per_page=100&page=${page}`,
      token,
    );
    if (!body) throw new Error("GitHub didn't list the installations.");
    const installations = body.installations ?? [];
    for (const installation of installations) {
      if (typeof installation.id !== "number") continue;
      found.push({ id: installation.id, account: installation.account?.login ?? "github", accountId: installation.account?.id ?? null });
    }
    if (installations.length < 100) break;
  }
  return found;
}

/** The repositories in one installation the person can push to, as GitHub tells them with their own token. */
async function pushableRepos(deps: LinkDeps, token: string, installationId: number): Promise<SharedRepo[]> {
  const repos: SharedRepo[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await githubJson<{
      repositories?: { full_name?: string; default_branch?: string; private?: boolean; archived?: boolean; permissions?: Record<string, boolean> }[];
    }>(deps, `https://api.github.com/user/installations/${installationId}/repositories?per_page=100&page=${page}`, token);
    if (!body) throw new Error("GitHub didn't list the installation's repositories.");
    const pageRepos = body.repositories ?? [];
    for (const repo of pageRepos) {
      const can = repo.permissions ?? {};
      if (!repo.full_name || repo.archived || !parseRepoInput(repo.full_name) || !(can.admin || can.maintain || can.push)) continue;
      repos.push({ fullName: repo.full_name, defaultBranch: repo.default_branch || "main", private: Boolean(repo.private), admin: Boolean(can.admin) });
    }
    if (pageRepos.length < 100) break;
  }
  return repos;
}

/**
 * Whether the person can push to a repo in someone else's installation right now, asked with the installation's own
 * token: collaborators can lose access after they connected.
 */
async function liveAccess(deps: LinkDeps, token: string, repo: string, githubId: string): Promise<{ write: boolean; admin: boolean }> {
  const user = await githubJson<{ login?: string }>(deps, `https://api.github.com/user/${encodeURIComponent(githubId)}`, token);
  if (!user?.login) return { write: false, admin: false };
  const access = await githubJson<{ permission?: string; role_name?: string }>(
    deps,
    `https://api.github.com/repos/${repo}/collaborators/${encodeURIComponent(user.login)}/permission`,
    token,
  );
  const permission = access?.permission ?? "none";
  const role = access?.role_name ?? "";
  return { write: permission === "admin" || permission === "write" || ["admin", "maintain", "write"].includes(role), admin: permission === "admin" };
}

/** A token for one installation, minted with the App's own key. Null when the App was uninstalled there. */
async function installationToken(deps: LinkDeps, config: LinkConfig, installationId: number): Promise<string | null> {
  const jwt = await githubAppJwt(config.appId, config.privateKey, deps.now());
  const response = await deps.fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, { method: "POST", headers: githubHeaders(jwt) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub refused an installation token (HTTP ${response.status}).`);
  const body = (await response.json()) as { token?: unknown };
  if (typeof body.token !== "string") throw new Error("GitHub sent no installation token.");
  return body.token;
}

/**
 * Every repo the person can link: all of their own installations' repos, listed live, and the repos shared with them
 * through other people's installations. Tokens for their own installations come back for /connect.
 */
async function reachableRepos(deps: LinkDeps, config: LinkConfig, userId: string): Promise<{ repos: RepoOption[]; tokens: Map<number, string> }> {
  const repos: RepoOption[] = [];
  const tokens = new Map<number, string>();
  for (const installation of await deps.store.installationsOf(userId)) {
    if (!installation.owned) continue;
    const token = await installationToken(deps, config, installation.id);
    if (!token) {
      await deps.store.forgetInstallation(installation.id);
      continue;
    }
    tokens.set(installation.id, token);
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await githubJson<{ repositories?: { full_name?: string; default_branch?: string; private?: boolean; archived?: boolean }[] }>(
        deps,
        `https://api.github.com/installation/repositories?per_page=100&page=${page}`,
        token,
      );
      const pageRepos = body?.repositories ?? [];
      for (const repo of pageRepos) {
        if (!repo.full_name || repo.archived) continue;
        repos.push({ fullName: repo.full_name, defaultBranch: repo.default_branch || "main", private: Boolean(repo.private), installationId: installation.id, shared: false });
      }
      if (pageRepos.length < 100) break;
    }
  }
  const seen = new Set(repos.map((repo) => repo.fullName.toLowerCase()));
  for (const repo of await deps.store.sharedRepos(userId)) {
    if (seen.has(repo.fullName.toLowerCase())) continue;
    seen.add(repo.fullName.toLowerCase());
    repos.push({ fullName: repo.fullName, defaultBranch: repo.defaultBranch, private: repo.private, installationId: repo.installationId, shared: true });
  }
  repos.sort((a, b) => a.fullName.localeCompare(b.fullName, "en", { sensitivity: "base" }));
  return { repos, tokens };
}

async function signedInUser(request: Request, deps: LinkDeps): Promise<string | null> {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return token ? deps.store.userFromToken(token) : null;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Who is starting a GitHub trip and which project page to come back to; or the response that stops it. */
async function beginTrip(
  request: Request,
  deps: LinkDeps,
): Promise<{ userId: string; projectId: string; toSettings: boolean; config: LinkConfig } | Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  const config = deps.config;
  if (!config) return json({ result: "not-configured" satisfies LinkResult });

  // Connecting from a project's setup page comes back there; from New project, back there.
  const { projectId, from } = await readBody(request);
  if (projectId === undefined) return { userId, projectId: "", toSettings: from === "settings", config };
  if (typeof projectId !== "string") return json({ error: "Send a project id." }, 400);
  const found = await deps.store.project(projectId);
  if (!found || (await deps.store.role(found.id, userId)) !== "owner") return json({ result: "not-owner" satisfies LinkResult });
  return { userId, projectId: found.id, toSettings: false, config };
}

function authorizeUrl(config: LinkConfig, state: string): string {
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", `${config.functionUrl}/callback`);
  authorize.searchParams.set("state", state);
  return authorize.toString();
}

async function start(request: Request, deps: LinkDeps): Promise<Response> {
  const trip = await beginTrip(request, deps);
  if (trip instanceof Response) return trip;
  const state = await signInstallState(stateKey(trip.config), {
    projectId: trip.projectId,
    userId: trip.userId,
    expiresAt: deps.now() + INSTALL_TTL_MS,
    ...(trip.toSettings ? { toSettings: true } : {}),
  });
  const url = new URL(`https://github.com/apps/${encodeURIComponent(trip.config.appSlug)}/installations/new`);
  url.searchParams.set("state", state);
  return json({ url: url.toString() });
}

/** POST /discover: straight to GitHub's authorize page (approved at once after the first time), to see what's shared. */
async function discover(request: Request, deps: LinkDeps): Promise<Response> {
  const trip = await beginTrip(request, deps);
  if (trip instanceof Response) return trip;
  const state = await signInstallState(stateKey(trip.config), {
    projectId: trip.projectId,
    userId: trip.userId,
    expiresAt: deps.now() + INSTALL_TTL_MS,
    discover: true,
    ...(trip.toSettings ? { toSettings: true } : {}),
  });
  return json({ url: authorizeUrl(trip.config, state) });
}

async function slugFor(deps: LinkDeps, projectId: string): Promise<string | null> {
  return projectId ? ((await deps.store.project(projectId))?.slug ?? null) : null;
}

/**
 * GET /setup: reached in the browser after installing. installation_id is only a claim here, so this asks the person
 * to authorize, and /callback checks it with their own token.
 */
async function setup(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  // Installed from a link someone sent (or from GitHub's own settings), not from a Connect GitHub button.
  if (!url.searchParams.get("state")) {
    return text(
      "The Orchestratr App is installed. If someone asked you to install it, let them know: in Orchestratr they press \"Find repositories shared with me\" and the repository shows up. You can close this tab.",
    );
  }
  const pending = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  if (!pending) return text("This GitHub connection link has expired. Go back to Orchestratr and press Connect GitHub again.", 400);
  const slug = await slugFor(deps, pending.projectId);
  if (url.searchParams.get("setup_action") === "request") return backToApp(slug, "requested", pending.toSettings);
  const installationId = Number(url.searchParams.get("installation_id"));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return backToApp(slug, "failed", pending.toSettings);

  const state = await signInstallState(stateKey(config), { ...pending, installationId, expiresAt: deps.now() + INSTALL_TTL_MS });
  return new Response(null, { status: 302, headers: { location: authorizeUrl(config, state) } });
}

/**
 * GET /callback: only when the signed state is intact and the GitHub account that authorized is the one the person
 * signs in to Orchestratr with, records every installation that account can reach (and, in other people's, the
 * repositories it can push to). After an install, the new installation has to be among them.
 */
async function callback(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  const state = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  if (!state) return text("This GitHub connection link has expired. Go back to Orchestratr and press Connect GitHub again.", 400);
  const slug = await slugFor(deps, state.projectId);
  if (!state.installationId && !state.discover) return backToApp(slug, "expired", state.toSettings);
  const code = url.searchParams.get("code");
  if (!code) return backToApp(slug, "failed", state.toSettings);

  try {
    const token = await exchangeCode(deps, config, code);
    if (!token) return backToApp(slug, "failed", state.toSettings);
    const githubUser = await githubJson<{ id?: number }>(deps, "https://api.github.com/user", token);
    const expected = await deps.store.githubIdOf(state.userId);
    if (!githubUser?.id || !expected || String(githubUser.id) !== expected) return backToApp(slug, "expired", state.toSettings);
    const installations = await userInstallations(deps, token);
    if (state.installationId && !installations.some((installation) => installation.id === state.installationId)) return backToApp(slug, "failed", state.toSettings);
    const reachable: ReachableInstallation[] = [];
    for (const installation of installations) {
      const owned = installation.accountId !== null && String(installation.accountId) === expected;
      reachable.push({ id: installation.id, account: installation.account, owned, repos: owned ? [] : await pushableRepos(deps, token, installation.id) });
    }
    return backToApp(slug, (await deps.store.saveAccess(state.userId, reachable)) ? "connected" : "failed", state.toSettings);
  } catch (error) {
    deps.log(`Connecting GitHub failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return backToApp(slug, "failed", state.toSettings);
  }
}

/** POST /repos: what the repo picker shows. */
async function repos(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  if (!deps.config) return json({ configured: false, repos: [] });
  const { repos: found } = await reachableRepos(deps, deps.config, userId);
  return json({ configured: true, appSlug: deps.config.appSlug, repos: found });
}

/** GitHub's contents and git APIs for one repo, through an installation token. */
function repoFiles(deps: LinkDeps, token: string, repo: string): GitHubFiles {
  return {
    async request(method, path, body) {
      const response = await deps.fetch(`https://api.github.com/repos/${repo}${path}`, {
        method,
        headers: { ...githubHeaders(token), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { status: response.status, body: parsed };
    },
  };
}

/**
 * POST /connect { projectId, repo, publishableKey }: the owner picked a repo. Links it (only if one of their own
 * installations reaches it) and commits Orchestratr's setup files to its default branch in one commit.
 */
async function connect(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  const config = deps.config;
  if (!config) return json({ result: "not-configured" satisfies LinkResult });

  const body = await readBody(request);
  const project = typeof body.projectId === "string" ? await deps.store.project(body.projectId) : null;
  if (!project || (await deps.store.role(project.id, userId)) !== "owner") return json({ result: "not-owner" satisfies LinkResult });
  const wanted = typeof body.repo === "string" ? parseRepoInput(body.repo) : null;
  if (!wanted) return json({ error: "Pick a repository." }, 400);
  if (typeof body.publishableKey !== "string" || !PUBLISHABLE_KEY.test(body.publishableKey)) return json({ error: "Send the app's publishable key." }, 400);

  const { repos: reachable, tokens } = await reachableRepos(deps, config, userId);
  const repo = reachable.find((option) => option.fullName.toLowerCase() === wanted.toLowerCase());
  if (!repo) return json({ result: "no-access" });
  let token = tokens.get(repo.installationId) ?? null;
  let admin = true;
  if (repo.shared) {
    token = await installationToken(deps, config, repo.installationId);
    const githubId = await deps.store.githubIdOf(userId);
    if (!token || !githubId) return json({ result: "no-access" });
    const access = await liveAccess(deps, token, repo.fullName, githubId);
    if (!access.write) return json({ result: "no-access" });
    admin = access.admin;
  }
  if (!token) return json({ result: "no-access" });
  if (!(await deps.store.connect(project.id, repo.fullName, repo.defaultBranch, repo.installationId, admin))) {
    return json({ result: "failed" satisfies LinkResult });
  }

  const projectConfig: ProjectConfig = {
    version: 1,
    projectId: project.id,
    slug: project.slug,
    name: project.name,
    supabaseUrl: config.supabaseUrl,
    publishableKey: body.publishableKey,
    defaultBranch: repo.defaultBranch,
    remote: "origin",
    template: project.template,
  };
  const input = { projectName: project.name, slug: project.slug, defaultBranch: repo.defaultBranch, template: project.template, projectConfig };
  try {
    const outcome = await commitFiles(repoFiles(deps, token, repo.fullName), {
      branch: repo.defaultBranch,
      paths: repoSetupPaths(input),
      plan: (read) => planRepoSetup(read, input),
      message: "Set up Orchestratr\n\nAgent rules, MCP config and the project link, added by Orchestratr when this repository was connected.",
    });
    await deps.store.recordSetup(project.id, true, null);
    return json({ result: "connected" satisfies LinkResult, repo: repo.fullName, setup: outcome.committed ? "committed" : "unchanged" });
  } catch (error) {
    const note = error instanceof Error ? error.message : "unknown error";
    deps.log(`Committing the setup files to ${repo.fullName} failed: ${note}`);
    await deps.store.recordSetup(project.id, false, note);
    return json({ result: "connected" satisfies LinkResult, repo: repo.fullName, setup: "failed", note });
  }
}

/**
 * The project's repo and a token for it, when the caller owns a connected project. Owners only: the App's token can read
 * a private repo, and a builder on Orchestratr isn't necessarily a collaborator on GitHub (they can upload a spec instead).
 */
async function projectRepo(request: Request, deps: LinkDeps): Promise<{ repo: string; branch: string; token: string; body: Record<string, unknown> } | Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  if (!deps.config) return json({ result: "not-configured" satisfies LinkResult });
  const body = await readBody(request);
  const project = typeof body.projectId === "string" ? await deps.store.project(body.projectId) : null;
  const role = project ? await deps.store.role(project.id, userId) : null;
  if (!project || role !== "owner") return json({ result: "not-owner" satisfies LinkResult });
  if (!project.repo_full_name || !project.github_installation_id) return json({ result: "no-access" });
  const token = await installationToken(deps, deps.config, project.github_installation_id);
  if (!token) return json({ result: "no-access" });
  return { repo: project.repo_full_name, branch: project.default_branch, token, body };
}

/** POST /spec-files { projectId }: the repo's Markdown files that look like a spec (none for a repo with only a README). */
async function specFiles(request: Request, deps: LinkDeps): Promise<Response> {
  const found = await projectRepo(request, deps);
  if (found instanceof Response) return found;
  const tree = await githubJson<{ tree?: { path?: string; type?: string; size?: number }[] }>(
    deps,
    `https://api.github.com/repos/${found.repo}/git/trees/${encodeURIComponent(found.branch)}?recursive=1`,
    found.token,
  );
  if (!tree) return json({ files: [] });
  const files = (tree.tree ?? []).flatMap((entry) => (entry.type === "blob" && entry.path ? [{ path: entry.path, size: entry.size ?? 0 }] : []));
  return json({ files: specCandidates(files).slice(0, 8).map(({ path, size }) => ({ path, size })) });
}

/** POST /spec-file { projectId, path }: a Markdown file's text from the default branch. */
async function specFile(request: Request, deps: LinkDeps): Promise<Response> {
  const found = await projectRepo(request, deps);
  if (found instanceof Response) return found;
  const path = found.body.path;
  if (typeof path !== "string" || !/\.(md|markdown|mdx)$/i.test(path) || path.length > 500 || path.split("/").some((part) => part === ".." || part === "")) {
    return json({ error: "Pick a Markdown file." }, 400);
  }
  const file = await githubJson<{ type?: string; encoding?: string; content?: string; size?: number }>(
    deps,
    `https://api.github.com/repos/${found.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(found.branch)}`,
    found.token,
  );
  if (!file || file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") return json({ error: "That file couldn't be read." }, 404);
  if ((file.size ?? 0) > SPEC_MAX_BYTES) return json({ error: "That file is too big to import." }, 413);
  const bytes = Uint8Array.from(atob(file.content.replace(/\s/g, "")), (char) => char.charCodeAt(0));
  return json({ path, content: new TextDecoder().decode(bytes) });
}

/** A full sync waits this long after the last one, so opening a page doesn't hammer GitHub. */
export const SYNC_GAP_MS = 15_000;
/** Issues and pull requests come 100 to a page; past this many pages the listing is cut short. */
const SYNC_MAX_PAGES = 50;

/** Every page of a GitHub listing, until a short page or the limit. status is the first failing response's. */
async function listAll(deps: LinkDeps, url: string, token: string, maxPages: number): Promise<{ items: unknown[]; status: number | null; cut: boolean }> {
  const items: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await deps.fetch(`${url}${url.includes("?") ? "&" : "?"}per_page=100&page=${page}`, { headers: githubHeaders(token) });
    if (!response.ok) return { items, status: response.status, cut: true };
    const body: unknown = await response.json();
    const pageItems = Array.isArray(body) ? body : [];
    items.push(...pageItems);
    if (pageItems.length < 100) return { items, status: null, cut: false };
  }
  return { items, status: null, cut: true };
}

/**
 * POST /sync { projectId }: fills in the project's copy of the repository's issues, milestones and pull requests.
 * Any member can ask (the copy is what members see anyway); at most once every 15 seconds.
 */
async function syncCopy(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  if (!deps.config) return json({ result: "not-configured" satisfies LinkResult });
  const body = await readBody(request);
  const project = typeof body.projectId === "string" ? await deps.store.project(body.projectId) : null;
  if (!project || !(await deps.store.role(project.id, userId))) return json({ result: "not-member" });
  if (!project.repo_full_name || !project.github_installation_id) return json({ result: "no-repo" });
  const last = await deps.store.syncedAt(project.id);
  if (last !== null && deps.now() - last < SYNC_GAP_MS) return json({ result: "recent" });

  const repo = project.repo_full_name;
  const token = await installationToken(deps, deps.config, project.github_installation_id);
  if (!token) {
    await deps.store.recordSyncFailure(project.id, `Orchestratr's GitHub App can't reach ${repo} any more.`);
    return json({ result: "no-access" });
  }
  const base = `https://api.github.com/repos/${repo.split("/").map(encodeURIComponent).join("/")}`;
  const [milestones, items] = await Promise.all([listAll(deps, `${base}/milestones?state=all`, token, 10), listAll(deps, `${base}/issues?state=all`, token, SYNC_MAX_PAGES)]);
  const failed = milestones.status ?? items.status;
  if (failed !== null) {
    const note =
      failed === 403 || failed === 404
        ? "Orchestratr's GitHub App needs permission to read issues. Accept the new permissions for the installation on GitHub."
        : `GitHub didn't list the issues (HTTP ${failed}). Try again in a minute.`;
    await deps.store.recordSyncFailure(project.id, note);
    return json({ result: failed === 403 || failed === 404 ? "no-permission" : "failed", note });
  }
  const copy: GitHubCopy = {
    issues: items.items.map(issueFromApi).filter((row): row is GitHubIssueRow => row !== null),
    pulls: items.items.map((item) => pullFromApi(item, repo)).filter((row): row is GitHubPullRow => row !== null),
    milestones: milestones.items.map(milestoneFromApi).filter((row): row is GitHubMilestoneRow => row !== null),
  };
  if (!(await deps.store.applySync(project.id, copy, !items.cut && !milestones.cut))) return json({ result: "failed" }, 500);
  return json({ result: "synced", issues: copy.issues.length, pulls: copy.pulls.length, milestones: copy.milestones.length });
}

export async function handleGitHubLink(request: Request, deps: LinkDeps): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, "").split("/").pop();
  if (route === "start") return start(request, deps);
  if (route === "discover") return discover(request, deps);
  if (route === "spec-files") return specFiles(request, deps);
  if (route === "spec-file") return specFile(request, deps);
  if (route === "sync") return syncCopy(request, deps);
  if (route === "repos") return repos(request, deps);
  if (route === "connect") return connect(request, deps);
  if (request.method !== "GET") return text("Not found.", 404);
  if (route !== "setup" && route !== "callback") return text("Not found.", 404);
  if (!deps.config) return text("This Orchestratr backend has no GitHub App configured yet.", 503);
  return route === "setup" ? setup(url, deps, deps.config) : callback(url, deps, deps.config);
}
