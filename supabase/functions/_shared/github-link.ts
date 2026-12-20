// Connecting a project to the Orchestratr GitHub App, run as the `github-link` Supabase Edge Function so the App's
// client secret never ships inside the desktop app. Plain TypeScript with its dependencies passed in, so the tests run it
// under Node; index.ts wires it to Deno and Supabase.
import { signInstallState, verifyInstallState } from "../../../packages/core/src/signing.ts";

export type LinkResult = "linked" | "requested" | "not-configured" | "expired" | "not-owner" | "no-repo" | "no-access" | "failed";

export interface LinkConfig {
  appSlug: string;
  clientId: string;
  clientSecret: string;
  /** This function's public URL, e.g. https://<ref>.supabase.co/functions/v1/github-link */
  functionUrl: string;
}

export interface LinkProject {
  id: string;
  slug: string;
  repo_full_name: string | null;
}

/** Database and auth lookups, made with the service role. */
export interface LinkStore {
  /** The user an access token belongs to, or null when it isn't a valid session. */
  userFromToken(token: string): Promise<string | null>;
  project(projectId: string): Promise<LinkProject | null>;
  role(projectId: string, userId: string): Promise<string | null>;
  /** The GitHub account id the user signed in to Orchestratr with. */
  githubIdOf(userId: string): Promise<string | null>;
  link(projectId: string, installationId: number): Promise<boolean>;
}

export interface LinkDeps {
  config: LinkConfig | null;
  store: LinkStore;
  fetch: typeof fetch;
  now(): number;
  log(message: string): void;
}

export const INSTALL_TTL_MS = 15 * 60 * 1000;
const MAX_REPO_PAGES = 20;
const GITHUB_API_VERSION = "2026-03-10";

function stateKey(config: LinkConfig): string {
  return `orx-install-state:${config.clientSecret}`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** Back to the desktop app's Settings page for the project, with the result to show. */
function backToApp(slug: string | null, result: LinkResult): Response {
  if (!slug) return text(`Orchestratr couldn't finish connecting GitHub (${result}). Open Orchestratr and start again from the project's Settings.`, 400);
  return new Response(null, { status: 302, headers: { location: `orchestratr://p/${encodeURIComponent(slug)}/settings?github=${result}` } });
}

async function githubJson<T>(deps: LinkDeps, url: string, token: string): Promise<T | null> {
  const response = await deps.fetch(url, {
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": GITHUB_API_VERSION },
  });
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

/** True when the person who authorized can see the repo through this installation (the list holds only repos both can reach). */
async function installationIncludesRepo(deps: LinkDeps, token: string, installationId: number, repoFullName: string): Promise<boolean> {
  const wanted = repoFullName.toLowerCase();
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    const body = await githubJson<{ repositories?: { full_name?: string }[] }>(
      deps,
      `https://api.github.com/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
      token,
    );
    if (!body) return false;
    const repositories = body.repositories ?? [];
    if (repositories.some((repo) => repo.full_name?.toLowerCase() === wanted)) return true;
    if (repositories.length < 100) return false;
  }
  return false;
}

/**
 * POST /start (from the desktop app, with the owner's session): checks they own the project, then returns the
 * GitHub URL that installs the App, carrying a signed state naming the project and the person.
 */
async function start(request: Request, deps: LinkDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const userId = token ? await deps.store.userFromToken(token) : null;
  if (!userId) return json({ error: "Sign in again." }, 401);
  const config = deps.config;
  if (!config) return json({ result: "not-configured" satisfies LinkResult });

  let projectId: unknown;
  try {
    projectId = ((await request.json()) as { projectId?: unknown }).projectId;
  } catch {
    return json({ error: "Send the project id." }, 400);
  }
  if (typeof projectId !== "string") return json({ error: "Send the project id." }, 400);
  const project = await deps.store.project(projectId);
  if (!project || (await deps.store.role(project.id, userId)) !== "owner") return json({ result: "not-owner" satisfies LinkResult });
  if (!project.repo_full_name) return json({ result: "no-repo" satisfies LinkResult });

  const state = await signInstallState(stateKey(config), { projectId: project.id, userId, expiresAt: deps.now() + INSTALL_TTL_MS });
  const url = new URL(`https://github.com/apps/${encodeURIComponent(config.appSlug)}/installations/new`);
  url.searchParams.set("state", state);
  return json({ url: url.toString() });
}

/**
 * GET /setup: GitHub's Setup URL, reached in the browser after installing. installation_id is only a claim here, so
 * this asks the person to authorize, and /callback checks it with their own token.
 */
async function setup(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  const pending = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  const project = pending ? await deps.store.project(pending.projectId) : null;
  if (!pending || !project) return backToApp(project?.slug ?? null, "expired");
  if (url.searchParams.get("setup_action") === "request") return backToApp(project.slug, "requested");
  const installationId = Number(url.searchParams.get("installation_id"));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return backToApp(project.slug, "failed");

  const state = await signInstallState(stateKey(config), { ...pending, installationId, expiresAt: deps.now() + INSTALL_TTL_MS });
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", `${config.functionUrl}/callback`);
  authorize.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { location: authorize.toString() } });
}

/**
 * GET /callback: links the project only when the signed state is intact, the person who authorized on GitHub is the
 * owner who started it (same GitHub account they sign in to Orchestratr with), and that account can reach the repo
 * through the installation.
 */
async function callback(url: URL, deps: LinkDeps, config: LinkConfig): Promise<Response> {
  const state = await verifyInstallState(stateKey(config), url.searchParams.get("state"), deps.now());
  const project = state ? await deps.store.project(state.projectId) : null;
  if (!state?.installationId || !project) return backToApp(project?.slug ?? null, "expired");
  if ((await deps.store.role(project.id, state.userId)) !== "owner") return backToApp(project.slug, "not-owner");
  if (!project.repo_full_name) return backToApp(project.slug, "no-repo");
  const code = url.searchParams.get("code");
  if (!code) return backToApp(project.slug, "failed");

  try {
    const token = await exchangeCode(deps, config, code);
    if (!token) return backToApp(project.slug, "failed");
    const githubUser = await githubJson<{ id?: number }>(deps, "https://api.github.com/user", token);
    const expected = await deps.store.githubIdOf(state.userId);
    if (!githubUser?.id || !expected || String(githubUser.id) !== expected) return backToApp(project.slug, "expired");
    if (!(await installationIncludesRepo(deps, token, state.installationId, project.repo_full_name))) return backToApp(project.slug, "no-access");
    return backToApp(project.slug, (await deps.store.link(project.id, state.installationId)) ? "linked" : "failed");
  } catch (error) {
    deps.log(`Linking the GitHub installation failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return backToApp(project.slug, "failed");
  }
}

export async function handleGitHubLink(request: Request, deps: LinkDeps): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, "").split("/").pop();
  if (route === "start") return start(request, deps);
  if (request.method !== "GET") return text("Not found.", 404);
  if (route !== "setup" && route !== "callback") return text("Not found.", 404);
  if (!deps.config) return text("This Orchestratr backend has no GitHub App configured yet.", 503);
  return route === "setup" ? setup(url, deps, deps.config) : callback(url, deps, deps.config);
}
