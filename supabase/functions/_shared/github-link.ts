// Connecting GitHub, run as the `github-link` Supabase Edge Function so the GitHub App's private key and client secret
// never ship inside the desktop app. Plain TypeScript with its dependencies passed in, so the tests run it under Node;
// index.ts wires it to Deno and Supabase.
//
// The flow a person sees: Connect GitHub (install the App on the repos they choose, in their browser) → back in the app,
// pick a repo while creating a project → Orchestratr links it and commits its setup files. Routes:
//   POST /start    signed in: the GitHub URL that installs the App, carrying a signed state
//   GET  /setup    GitHub's Setup URL after installing: asks the person to authorize, to prove who they are
//   GET  /callback records the installation for that person, then sends the browser back to the app
//   POST /repos    signed in: the repos the person's installations can reach
//   POST /connect  signed in, project owner: link a repo to the project and commit the setup files
import { signInstallState, verifyInstallState } from "../../../packages/core/src/signing.ts";
import { githubAppJwt } from "../../../packages/core/src/github-app-auth.ts";
import { parseRepoInput, planRepoSetup, repoSetupPaths, type ProjectConfig } from "../../../packages/core/src/repo-setup.ts";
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
}

/** Database and auth lookups, made with the service role. */
export interface LinkStore {
  /** The user an access token belongs to, or null when it isn't a valid session. */
  userFromToken(token: string): Promise<string | null>;
  project(projectId: string): Promise<LinkProject | null>;
  role(projectId: string, userId: string): Promise<string | null>;
  /** The GitHub account id the user signed in to Orchestratr with. */
  githubIdOf(userId: string): Promise<string | null>;
  saveInstallation(installationId: number, userId: string, accountLogin: string): Promise<boolean>;
  installationsOf(userId: string): Promise<number[]>;
  forgetInstallation(installationId: number): Promise<void>;
  connect(projectId: string, repo: string, branch: string, installationId: number): Promise<boolean>;
  recordSetup(projectId: string, done: boolean, note: string | null): Promise<void>;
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

/** Back to the desktop app: the project's setup page when connecting started there, otherwise New project. */
function backToApp(slug: string | null, result: LinkResult): Response {
  const target = slug ? `orchestratr://p/${encodeURIComponent(slug)}/setup?github=${result}` : `orchestratr://new?github=${result}`;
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

/** The installation as the person who authorized sees it, or null when they can't reach it. */
async function userInstallation(deps: LinkDeps, token: string, installationId: number): Promise<{ account: string } | null> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await githubJson<{ installations?: { id?: number; account?: { login?: string } }[] }>(
      deps,
      `https://api.github.com/user/installations?per_page=100&page=${page}`,
      token,
    );
    const installations = body?.installations ?? [];
    const found = installations.find((installation) => installation.id === installationId);
    if (found) return { account: found.account?.login ?? "github" };
    if (installations.length < 100) return null;
  }
  return null;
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

/** Every repo the person's installations reach, with a token for each installation (for /connect). */
async function reachableRepos(deps: LinkDeps, config: LinkConfig, userId: string): Promise<{ repos: RepoOption[]; tokens: Map<number, string> }> {
  const repos: RepoOption[] = [];
  const tokens = new Map<number, string>();
  for (const installationId of await deps.store.installationsOf(userId)) {
    const token = await installationToken(deps, config, installationId);
    if (!token) {
      await deps.store.forgetInstallation(installationId);
      continue;
    }
    tokens.set(installationId, token);
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await githubJson<{ repositories?: { full_name?: string; default_branch?: string; private?: boolean; archived?: boolean }[] }>(
        deps,
        `https://api.github.com/installation/repositories?per_page=100&page=${page}`,
        token,
      );
      const page_repos = body?.repositories ?? [];
      for (const repo of page_repos) {
        if (!repo.full_name || repo.archived) continue;
        repos.push({ fullName: repo.full_name, defaultBranch: repo.default_branch || "main", private: Boolean(repo.private), installationId });
      }
      if (page_repos.length < 100) break;
    }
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

async function start(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  const config = deps.config;
  if (!config) return json({ result: "not-configured" satisfies LinkResult });

  // Connecting from a project's setup page comes back there; from New project, back there.
  const { projectId } = await readBody(request);
  let project = "";
  if (projectId !== undefined) {
    if (typeof projectId !== "string") return json({ error: "Send a project id." }, 400);
    const found = await deps.store.project(projectId);
    if (!found || (await deps.store.role(found.id, userId)) !== "owner") return json({ result: "not-owner" satisfies LinkResult });
    project = found.id;
  }
  const state = await signInstallState(stateKey(config), { projectId: project, userId, expiresAt: deps.now() + INSTALL_TTL_MS });
  const url = new URL(`https://github.com/apps/${encodeURIComponent(config.appSlug)}/installations/new`);
  url.searchParams.set("state", state);
  return json({ url: url.toString() });
}

async function slugFor(deps: LinkDeps, projectId: string): Promise<string | null> {
  return projectId ? ((await deps.store.project(projectId))?.slug ?? null) : null;
}

/**
 * GET /setup: reached in the browser after installing. installation_id is only a claim here, so this asks the person
 * to authorize, and /callback checks it with their own token.
 */
async function setup(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  const pending = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  if (!pending) return text("This GitHub connection link has expired. Go back to Orchestratr and press Connect GitHub again.", 400);
  const slug = await slugFor(deps, pending.projectId);
  if (url.searchParams.get("setup_action") === "request") return backToApp(slug, "requested");
  const installationId = Number(url.searchParams.get("installation_id"));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return backToApp(slug, "failed");

  const state = await signInstallState(stateKey(config), { ...pending, installationId, expiresAt: deps.now() + INSTALL_TTL_MS });
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", `${config.functionUrl}/callback`);
  authorize.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { location: authorize.toString() } });
}

/**
 * GET /callback: records the installation for the person only when the signed state is intact, the GitHub account
 * that authorized is the one they sign in to Orchestratr with, and that account can reach the installation.
 */
async function callback(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  const state = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  if (!state) return text("This GitHub connection link has expired. Go back to Orchestratr and press Connect GitHub again.", 400);
  const slug = await slugFor(deps, state.projectId);
  if (!state.installationId) return backToApp(slug, "expired");
  const code = url.searchParams.get("code");
  if (!code) return backToApp(slug, "failed");

  try {
    const token = await exchangeCode(deps, config, code);
    if (!token) return backToApp(slug, "failed");
    const githubUser = await githubJson<{ id?: number }>(deps, "https://api.github.com/user", token);
    const expected = await deps.store.githubIdOf(state.userId);
    if (!githubUser?.id || !expected || String(githubUser.id) !== expected) return backToApp(slug, "expired");
    const installation = await userInstallation(deps, token, state.installationId);
    if (!installation) return backToApp(slug, "failed");
    return backToApp(slug, (await deps.store.saveInstallation(state.installationId, state.userId, installation.account)) ? "connected" : "failed");
  } catch (error) {
    deps.log(`Connecting GitHub failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return backToApp(slug, "failed");
  }
}

/** POST /repos: what the repo picker shows. */
async function repos(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const userId = await signedInUser(request, deps);
  if (!userId) return json({ error: "Sign in again." }, 401);
  if (!deps.config) return json({ configured: false, repos: [] });
  const { repos: found } = await reachableRepos(deps, deps.config, userId);
  return json({ configured: true, repos: found });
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
  if (!(await deps.store.connect(project.id, repo.fullName, repo.defaultBranch, repo.installationId))) return json({ result: "failed" satisfies LinkResult });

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
    const outcome = await commitFiles(repoFiles(deps, tokens.get(repo.installationId)!, repo.fullName), {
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

export async function handleGitHubLink(request: Request, deps: LinkDeps): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, "").split("/").pop();
  if (route === "start") return start(request, deps);
  if (route === "repos") return repos(request, deps);
  if (route === "connect") return connect(request, deps);
  if (request.method !== "GET") return text("Not found.", 404);
  if (route !== "setup" && route !== "callback") return text("Not found.", 404);
  if (!deps.config) return text("This Orchestratr backend has no GitHub App configured yet.", 503);
  return route === "setup" ? setup(url, deps, deps.config) : callback(url, deps, deps.config);
}
