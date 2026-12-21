import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signWebhookBody } from "../../packages/core/src/signing.ts";
import { PROJECT_CONFIG_PATH, RULES_BLOCK_START } from "../../packages/core/src/index.ts";
import { handleGitHubLink, type LinkDeps, type LinkProject, type ReachableInstallation, type SharedRepo } from "../functions/_shared/github-link.ts";
import { copyChangeFor, type CopyChange, handleGitHubWebhook, MAX_BODY_BYTES } from "../functions/_shared/github-webhook.ts";

const FUNCTION_URL = "https://ref.supabase.co/functions/v1/github-link";
const PROJECT: LinkProject = { id: "p1", slug: "skyrun", name: "Skyrun", template: "roblox", repo_full_name: null, default_branch: "main", github_installation_id: null };
const KEY = "sb_publishable_14pHPcRMTBmcNTKOzm5qFQ_GlcEVEAX";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

/** A GitHub repository held in memory, answering the contents and git APIs the setup commit uses. */
class FakeRepo {
  files = new Map<string, string>();
  commits: { sha: string; files: Map<string, string>; message: string }[] = [];
  /** Moves the branch once, right before the next ref update, as if someone pushed meanwhile. */
  raceOnce = false;
  refusePatch: { status: number; message: string } | null = null;

  constructor(initial: Record<string, string> | null) {
    if (initial) {
      for (const [path, content] of Object.entries(initial)) this.files.set(path, content);
      this.commits.push({ sha: "c0", files: new Map(this.files), message: "initial" });
    }
  }

  get head() {
    return this.commits.at(-1);
  }

  handle(method: string, path: string, body: Record<string, unknown> | undefined): { status: number; body: unknown } {
    const head = this.head;
    if (method === "GET" && path === "/git/ref/heads/main") return head ? { status: 200, body: { object: { sha: head.sha } } } : { status: 409, body: { message: "Git Repository is empty." } };
    const contents = /^\/contents\/(.+?)(?:\?ref=(.+))?$/.exec(path);
    if (method === "GET" && contents) {
      const at = this.commits.find((commit) => commit.sha === contents[2]) ?? head;
      const file = at?.files.get(decodeURIComponent(contents[1]!));
      return file === undefined ? { status: 404, body: { message: "Not Found" } } : { status: 200, body: { type: "file", encoding: "base64", content: Buffer.from(file).toString("base64") } };
    }
    if (method === "PUT" && contents) {
      expect(head).toBeUndefined();
      const files = new Map([[decodeURIComponent(contents[1]!), Buffer.from(String(body?.content), "base64").toString()]]);
      this.commits.push({ sha: "c1", files, message: String(body?.message) });
      return { status: 201, body: {} };
    }
    if (method === "GET" && path.startsWith("/git/commits/")) return { status: 200, body: { tree: { sha: `tree-${path.split("/").pop()}` } } };
    if (method === "POST" && path === "/git/trees") {
      this.pendingTree = { base: String(body?.base_tree), entries: body?.tree as { path: string; content: string }[] };
      return { status: 201, body: { sha: "tree-new" } };
    }
    if (method === "POST" && path === "/git/commits") {
      const parent = (body?.parents as string[])[0]!;
      const base = new Map(this.commits.find((commit) => commit.sha === parent)!.files);
      for (const entry of this.pendingTree!.entries) base.set(entry.path, entry.content);
      this.pendingCommit = { sha: `c${this.commits.length + 1}`, files: base, message: String(body?.message), parent };
      return { status: 201, body: { sha: this.pendingCommit.sha } };
    }
    if (method === "PATCH" && path === "/git/refs/heads/main") {
      if (this.refusePatch) return { status: this.refusePatch.status, body: { message: this.refusePatch.message } };
      if (this.raceOnce) {
        this.raceOnce = false;
        const files = new Map(head!.files);
        files.set("README.md", "pushed meanwhile\n");
        this.commits.push({ sha: `c${this.commits.length + 1}-race`, files, message: "someone else" });
      }
      if (this.pendingCommit!.parent !== this.head!.sha) return { status: 422, body: { message: "Update is not a fast forward" } };
      this.commits.push(this.pendingCommit!);
      return { status: 200, body: {} };
    }
    return { status: 404, body: { message: `unexpected ${method} ${path}` } };
  }

  private pendingTree: { base: string; entries: { path: string; content: string }[] } | null = null;
  private pendingCommit: { sha: string; files: Map<string, string>; message: string; parent: string } | null = null;
}

/**
 * A fake backend: one project owned by u-owner (GitHub id 1001, login Ny1ka) and a builder u-ben; GitHub with
 * installation 77 (on Ny1ka) reaching Ny1ka/skyrun and Ny1ka/website, and installation 55 (on Sam, someone else) where
 * Ny1ka can push to Sam/coop-game and only read Sam/notes.
 */
function setup(
  overrides: Partial<LinkDeps> = {},
  github: { userId?: number; userInstallations?: number[]; repo?: FakeRepo; samRepo?: FakeRepo; samPermission?: { permission: string; role_name: string } } = {},
) {
  const saved: [string, ReachableInstallation[]][] = [];
  const installations = new Map<string, { id: number; owned: boolean }[]>([["u-owner", []]]);
  const shared = new Map<string, (SharedRepo & { installationId: number })[]>();
  const connected: [string, string, string, number, boolean][] = [];
  const setups: [string, boolean, string | null][] = [];
  const forgotten: number[] = [];
  const repo = github.repo ?? new FakeRepo({ "README.md": "# Skyrun\n" });
  const samRepo = github.samRepo ?? new FakeRepo({ "README.md": "# Co-op\n" });
  const accounts: Record<number, { login: string; id: number }> = { 77: { login: "Ny1ka", id: 1001 }, 55: { login: "Sam", id: 3003 }, 99: { login: "Ny1ka", id: 1001 } };
  const deps: LinkDeps = {
    config: { appSlug: "orchestratr-app", appId: "123", privateKey, clientId: "Iv1.abc", clientSecret: "shh", functionUrl: FUNCTION_URL, supabaseUrl: "https://ref.supabase.co" },
    now: () => 1_000_000,
    log: () => undefined,
    store: {
      userFromToken: async (token) => ({ "owner-jwt": "u-owner", "ben-jwt": "u-ben" })[token] ?? null,
      project: async (id) => (id === PROJECT.id ? PROJECT : null),
      role: async (projectId, userId) => (projectId === PROJECT.id ? ({ "u-owner": "owner", "u-ben": "builder" }[userId] ?? null) : null),
      githubIdOf: async (userId) => ({ "u-owner": "1001", "u-ben": "2002" })[userId] ?? null,
      saveAccess: async (userId, reachable) => {
        saved.push([userId, reachable]);
        installations.set(userId, reachable.map((installation) => ({ id: installation.id, owned: installation.owned })));
        shared.set(userId, reachable.flatMap((installation) => installation.repos.map((entry) => ({ ...entry, installationId: installation.id }))));
        return true;
      },
      installationsOf: async (userId) => installations.get(userId) ?? [],
      sharedRepos: async (userId) => shared.get(userId) ?? [],
      forgetInstallation: async (installationId) => {
        forgotten.push(installationId);
        for (const [user, ids] of installations) installations.set(user, ids.filter((entry) => entry.id !== installationId));
      },
      connect: async (projectId, repoName, branch, installationId, admin) => {
        connected.push([projectId, repoName, branch, installationId, admin]);
        return true;
      },
      recordSetup: async (projectId, done, note) => {
        setups.push([projectId, done, note]);
      },
      syncedAt: async () => null,
      applySync: async () => true,
      recordSyncFailure: async () => undefined,
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      if (url === "https://github.com/login/oauth/access_token") {
        const body = JSON.parse(String(init?.body)) as { code: string; redirect_uri: string };
        expect(body.redirect_uri).toBe(`${FUNCTION_URL}/callback`);
        return Response.json(body.code === "good-code" ? { access_token: "user-token" } : { error: "bad_verification_code" });
      }
      if (url === "https://api.github.com/user") return Response.json({ id: github.userId ?? 1001 });
      if (url.startsWith("https://api.github.com/user/installations?")) {
        expect(auth).toBe("Bearer user-token");
        return Response.json({ installations: (github.userInstallations ?? [77, 55]).map((id) => ({ id, account: accounts[id] ?? { login: "x", id: 1 } })) });
      }
      if (url.startsWith("https://api.github.com/user/installations/55/repositories?")) {
        expect(auth).toBe("Bearer user-token");
        return Response.json({ repositories: [
          { full_name: "Sam/coop-game", default_branch: "main", private: true, permissions: { admin: false, push: true, pull: true } },
          { full_name: "Sam/notes", default_branch: "main", private: true, permissions: { admin: false, push: false, pull: true } },
        ] });
      }
      if (url === "https://api.github.com/user/1001") return Response.json({ login: "Ny1ka" });
      if (url === "https://api.github.com/repos/Sam/coop-game/collaborators/Ny1ka/permission") {
        expect(auth).toBe("Bearer inst-55");
        return Response.json(github.samPermission ?? { permission: "write", role_name: "write" });
      }
      const minted = /^https:\/\/api\.github\.com\/app\/installations\/(\d+)\/access_tokens$/.exec(url);
      if (minted) {
        // Signed as the App: a three-part RS256 JWT.
        expect(auth).toMatch(/^Bearer eyJ[^.]+\.[^.]+\.[^.]+$/);
        return minted[1] === "77" || minted[1] === "55" ? Response.json({ token: `inst-${minted[1]}` }, { status: 201 }) : new Response("gone", { status: 404 });
      }
      if (url.startsWith("https://api.github.com/installation/repositories")) {
        expect(auth).toBe("Bearer inst-77");
        return Response.json({ repositories: [
          { full_name: "Ny1ka/website", default_branch: "main", private: false },
          { full_name: "Ny1ka/skyrun", default_branch: "main", private: true },
          { full_name: "Ny1ka/old", default_branch: "main", private: false, archived: true },
        ] });
      }
      const repoCall = /^https:\/\/api\.github\.com\/repos\/(Ny1ka\/skyrun|Sam\/coop-game)(\/.*)$/.exec(url);
      if (repoCall) {
        const sam = repoCall[1] === "Sam/coop-game";
        expect(auth).toBe(sam ? "Bearer inst-55" : "Bearer inst-77");
        const result = (sam ? samRepo : repo).handle(init?.method ?? "GET", repoCall[2]!, init?.body ? JSON.parse(String(init.body)) : undefined);
        return Response.json(result.body, { status: result.status });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch,
    ...overrides,
  };
  return { deps, saved, installations, connected, setups, forgotten, repo, samRepo };
}

async function post(deps: LinkDeps, route: string, jwt: string | null, body: unknown = {}) {
  const response = await handleGitHubLink(
    new Request(`${FUNCTION_URL}/${route}`, { method: "POST", headers: jwt ? { authorization: `Bearer ${jwt}` } : {}, body: JSON.stringify(body) }),
    deps,
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Runs install → setup → callback in order, the way the browser would. */
async function connectFlow(deps: LinkDeps, { code = "good-code", installationId = "77", body = {} as Record<string, unknown> } = {}) {
  const started = await post(deps, "start", "owner-jwt", body);
  const state = new URL(String(started.body.url)).searchParams.get("state")!;
  const setupResponse = await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=${installationId}&setup_action=install&state=${state}`), deps);
  const authorize = new URL(setupResponse.headers.get("location")!);
  const callbackResponse = await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=${code}&state=${authorize.searchParams.get("state")}`), deps);
  return { started, setupResponse, authorize, callbackResponse, location: callbackResponse.headers.get("location") };
}

describe("github-link: connecting GitHub", () => {
  it("records the installation for the person who installed and authorized, then returns to New project", async () => {
    const { deps, saved } = setup();
    const { started, setupResponse, authorize, location } = await connectFlow(deps);
    expect(String(started.body.url)).toMatch(/^https:\/\/github\.com\/apps\/orchestratr-app\/installations\/new\?state=/);
    expect(setupResponse.status).toBe(302);
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(authorize.searchParams.get("client_id")).toBe("Iv1.abc");
    expect(location).toBe("orchestratr://new?github=connected");
    expect(saved).toEqual([
      [
        "u-owner",
        [
          { id: 77, account: "Ny1ka", owned: true, repos: [] },
          { id: 55, account: "Sam", owned: false, repos: [{ fullName: "Sam/coop-game", defaultBranch: "main", private: true, admin: false }] },
        ],
      ],
    ]);
  });

  it("returns to the project's setup page when connecting started there, and only for its owner", async () => {
    const { deps } = setup();
    expect((await connectFlow(deps, { body: { projectId: "p1" } })).location).toBe("orchestratr://p/skyrun/setup?github=connected");
    expect((await post(deps, "start", "ben-jwt", { projectId: "p1" })).body.result).toBe("not-owner");
    expect((await post(deps, "start", "owner-jwt", { projectId: 5 })).status).toBe(400);
  });

  it("needs a signed-in person, and says when the App isn't set up", async () => {
    const { deps } = setup();
    expect((await post(deps, "start", null)).status).toBe(401);
    expect((await post(deps, "start", "forged-jwt")).status).toBe(401);
    expect((await post(setup({ config: null }).deps, "start", "owner-jwt")).body.result).toBe("not-configured");
  });

  it("refuses another GitHub account, an installation they can't reach, a bad code and a tampered or replayed state", async () => {
    expect((await connectFlow(setup({}, { userId: 2002 }).deps)).location).toBe("orchestratr://new?github=expired");
    const unreachable = setup({}, { userInstallations: [99] });
    expect((await connectFlow(unreachable.deps)).location).toBe("orchestratr://new?github=failed");
    expect(unreachable.saved).toEqual([]);
    const { deps, saved } = setup();
    expect((await connectFlow(deps, { code: "bad-code" })).location).toBe("orchestratr://new?github=failed");
    expect((await connectFlow(deps, { installationId: "abc" })).setupResponse.headers.get("location")).toBe("orchestratr://new?github=failed");
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=eyJwIjoicDEifQ.00`), deps)).status).toBe(400);
    const started = await post(deps, "start", "owner-jwt");
    const state = new URL(String(started.body.url)).searchParams.get("state")!;
    // A state from /start has no installation yet, so it can't be replayed straight into /callback.
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=${state}`), deps)).headers.get("location")).toBe("orchestratr://new?github=expired");
    const later = { ...deps, now: () => 1_000_000 + 16 * 60 * 1000 };
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=77&state=${state}`), later)).status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("reports an org approval request", async () => {
    const { deps } = setup();
    const started = await post(deps, "start", "owner-jwt");
    const state = new URL(String(started.body.url)).searchParams.get("state")!;
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?setup_action=request&state=${state}`), deps)).headers.get("location")).toBe("orchestratr://new?github=requested");
  });
});

describe("github-link: picking a repo", () => {
  it("lists the repos the person's installations reach, sorted, without archived ones", async () => {
    const { deps } = setup();
    expect((await post(deps, "repos", "owner-jwt")).body).toEqual({ configured: true, appSlug: "orchestratr-app", repos: [] });
    await connectFlow(deps);
    expect((await post(deps, "repos", "owner-jwt")).body.repos).toEqual([
      { fullName: "Ny1ka/skyrun", defaultBranch: "main", private: true, installationId: 77, shared: false },
      { fullName: "Ny1ka/website", defaultBranch: "main", private: false, installationId: 77, shared: false },
      { fullName: "Sam/coop-game", defaultBranch: "main", private: true, installationId: 55, shared: true },
    ]);
    expect((await post(deps, "repos", null)).status).toBe(401);
    expect((await post(setup({ config: null }).deps, "repos", "owner-jwt")).body).toEqual({ configured: false, repos: [] });
  });

  it("forgets an installation GitHub says is gone", async () => {
    const { deps, installations, forgotten } = setup();
    installations.set("u-owner", [
      { id: 77, owned: true },
      { id: 88, owned: true },
    ]);
    expect((await post(deps, "repos", "owner-jwt")).body.repos).toHaveLength(2);
    expect(forgotten).toEqual([88]);
  });
});

describe("github-link: connecting a repo to a project", () => {
  const connect = (deps: LinkDeps, jwt = "owner-jwt", body: Record<string, unknown> = {}) =>
    post(deps, "connect", jwt, { projectId: "p1", repo: "https://github.com/Ny1ka/skyrun", publishableKey: KEY, ...body });

  it("links the repo and commits every setup file in one commit", async () => {
    const { deps, connected, setups, repo } = setup();
    await connectFlow(deps);
    expect((await connect(deps)).body).toEqual({ result: "connected", repo: "Ny1ka/skyrun", setup: "committed" });
    expect(connected).toEqual([["p1", "Ny1ka/skyrun", "main", 77, true]]);
    expect(setups).toEqual([["p1", true, null]]);
    expect(repo.commits).toHaveLength(2);
    const files = repo.head!.files;
    expect(repo.head!.message).toMatch(/^Set up Orchestratr/);
    expect(files.get("README.md")).toBe("# Skyrun\n");
    expect(files.get("CLAUDE.md")).toContain(RULES_BLOCK_START);
    expect(files.has("default.project.json")).toBe(true);
    expect(JSON.parse(files.get(PROJECT_CONFIG_PATH)!)).toMatchObject({ projectId: "p1", slug: "skyrun", supabaseUrl: "https://ref.supabase.co", publishableKey: KEY, template: "roblox" });

    // Connecting again changes nothing.
    expect((await connect(deps)).body).toEqual({ result: "connected", repo: "Ny1ka/skyrun", setup: "unchanged" });
    expect(repo.commits).toHaveLength(2);
  });

  it("starts an empty repository with a first commit, then adds the rest", async () => {
    const { deps, repo } = setup({}, { repo: new FakeRepo(null) });
    await connectFlow(deps);
    expect((await connect(deps)).body.setup).toBe("committed");
    expect(repo.commits).toHaveLength(2);
    expect(repo.head!.files.has("CLAUDE.md")).toBe(true);
    expect(repo.head!.files.has(PROJECT_CONFIG_PATH)).toBe(true);
  });

  it("plans again when someone pushes meanwhile, keeping their commit", async () => {
    const { deps, repo } = setup();
    await connectFlow(deps);
    repo.raceOnce = true;
    expect((await connect(deps)).body.setup).toBe("committed");
    expect(repo.head!.files.get("README.md")).toBe("pushed meanwhile\n");
    expect(repo.head!.files.has("CLAUDE.md")).toBe(true);
  });

  it("still links when GitHub refuses the commit, and says why", async () => {
    const { deps, setups, repo } = setup();
    await connectFlow(deps);
    repo.refusePatch = { status: 422, message: "Changes must be made through a pull request." };
    const { body } = await connect(deps);
    expect(body).toMatchObject({ result: "connected", setup: "failed" });
    expect(String(body.note)).toContain("pull request");
    expect(setups[0]).toEqual(["p1", false, expect.stringContaining("pull request")]);
  });

  it("only links repos the owner's own installations reach", async () => {
    const { deps, connected } = setup();
    expect((await connect(deps)).body.result).toBe("no-access");
    await connectFlow(deps);
    expect((await connect(deps, "owner-jwt", { repo: "Ny1ka/someone-elses" })).body.result).toBe("no-access");
    expect((await connect(deps, "ben-jwt")).body.result).toBe("not-owner");
    expect((await connect(deps, "owner-jwt", { repo: "not a repo" })).status).toBe(400);
    expect((await connect(deps, "owner-jwt", { publishableKey: "service_role_secret" })).status).toBe(400);
    expect(connected).toEqual([]);
  });

  it("answers 404 for other paths and 503 for setup without an App", async () => {
    const { deps } = setup();
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/elsewhere`), deps)).status).toBe(404);
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/setup`), setup({ config: null }).deps)).status).toBe(503);
  });
});

describe("github-link: repositories shared with a collaborator", () => {
  const connectSam = (deps: LinkDeps) => post(deps, "connect", "owner-jwt", { projectId: "p1", repo: "Sam/coop-game", publishableKey: KEY });

  /** Refresh without installing anything: /discover goes straight to GitHub's authorize page. */
  async function discoverFlow(deps: LinkDeps, body: Record<string, unknown> = {}) {
    const started = await post(deps, "discover", "owner-jwt", body);
    const authorize = new URL(String(started.body.url));
    const response = await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=${authorize.searchParams.get("state")}`), deps);
    return { authorize, location: response.headers.get("location") };
  }

  it("finds what's shared without installing anything, keeping only repos the person can push to", async () => {
    const { deps, saved } = setup();
    const { authorize, location } = await discoverFlow(deps, { projectId: "p1" });
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location).toBe("orchestratr://p/skyrun/setup?github=connected");
    expect(saved[0]![1].find((installation) => installation.id === 55)!.repos.map((repo) => repo.fullName)).toEqual(["Sam/coop-game"]);
    const names = ((await post(deps, "repos", "owner-jwt")).body.repos as { fullName: string }[]).map((repo) => repo.fullName);
    expect(names).toContain("Sam/coop-game");
    expect(names).not.toContain("Sam/notes");
    expect((await post(deps, "discover", null)).status).toBe(401);
  });

  it("links a shared repo after checking write access live, and leaves branch protection to its admin", async () => {
    const { deps, connected, samRepo } = setup();
    await discoverFlow(deps);
    expect((await connectSam(deps)).body).toEqual({ result: "connected", repo: "Sam/coop-game", setup: "committed" });
    expect(connected).toEqual([["p1", "Sam/coop-game", "main", 55, false]]);
    expect(samRepo.head!.files.has("CLAUDE.md")).toBe(true);
  });

  it("refuses a shared repo once the person can only read it", async () => {
    const { deps, connected, samRepo } = setup({}, { samPermission: { permission: "read", role_name: "triage" } });
    await discoverFlow(deps);
    expect((await connectSam(deps)).body.result).toBe("no-access");
    expect(connected).toEqual([]);
    expect(samRepo.commits).toHaveLength(1);
  });

  it("treats an admin collaborator as able to protect the branch", async () => {
    const { deps, connected } = setup({}, { samPermission: { permission: "admin", role_name: "admin" } });
    await discoverFlow(deps);
    await connectSam(deps);
    expect(connected[0]![4]).toBe(true);
  });

  it("goes back to account settings when the person started there", async () => {
    const { deps } = setup();
    expect((await discoverFlow(deps, { from: "settings" })).location).toBe("orchestratr://settings?github=connected");
  });

  it("thanks an owner who installed from a link someone sent", async () => {
    const { deps } = setup();
    const response = await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=55&setup_action=install`), deps);
    expect(response.status).toBe(200);
    expect(await response.text()).toMatch(/Find repositories shared with me/);
  });
});

describe("github-link: finding the spec in the repo", () => {
  const linked = { ...PROJECT, repo_full_name: "Ny1ka/skyrun", github_installation_id: 77 };
  function withRepo() {
    const made = setup();
    made.deps.store.project = async (id) => (id === "p1" ? linked : null);
    const baseFetch = made.deps.fetch;
    made.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/Ny1ka/skyrun/git/trees/main?recursive=1") {
        return Response.json({ tree: [
          { path: "README.md", type: "blob", size: 900 },
          { path: "docs/SPEC.md", type: "blob", size: 4000 },
          { path: "docs", type: "tree" },
        ] });
      }
      if (url === "https://api.github.com/repos/Ny1ka/skyrun/contents/docs/SPEC.md?ref=main") {
        return Response.json({ type: "file", encoding: "base64", size: 30, content: Buffer.from("## Phase 1: Core\n- Movement ✅\n").toString("base64") });
      }
      return baseFetch(input, init);
    }) as typeof fetch;
    return made;
  }

  it("lists spec-like files and reads one, for the owner only", async () => {
    const { deps } = withRepo();
    expect((await post(deps, "spec-files", "owner-jwt", { projectId: "p1" })).body).toEqual({ files: [{ path: "docs/SPEC.md", size: 4000 }] });
    expect((await post(deps, "spec-file", "owner-jwt", { projectId: "p1", path: "docs/SPEC.md" })).body).toEqual({ path: "docs/SPEC.md", content: "## Phase 1: Core\n- Movement ✅\n" });
    expect((await post(deps, "spec-file", "ben-jwt", { projectId: "p1", path: "docs/SPEC.md" })).body.result).toBe("not-owner");
  });

  it("refuses strangers, other file types and paths that climb out", async () => {
    const { deps } = withRepo();
    expect((await post(deps, "spec-files", null, { projectId: "p1" })).status).toBe(401);
    expect((await post(deps, "spec-file", "owner-jwt", { projectId: "p1", path: "../secrets.md" })).status).toBe(400);
    expect((await post(deps, "spec-file", "owner-jwt", { projectId: "p1", path: ".env" })).status).toBe(400);
    expect((await post(setup().deps, "spec-files", "owner-jwt", { projectId: "p1" })).body.result).toBe("no-access");
  });
});

describe("github-webhook function", () => {
  const secret = "hook-secret";
  const deliver = async (body: string, headers: Record<string, string>, deps = { secret, saved: [] as unknown[][] }) => {
    const response = await handleGitHubWebhook(new Request("https://ref.supabase.co/functions/v1/github-webhook", { method: "POST", body, headers }), {
      secret: deps.secret,
      log: () => undefined,
      saveDelivery: async (...args) => {
        deps.saved.push(args);
        return true;
      },
      applyCopy: async () => true,
    });
    return { status: response.status, saved: deps.saved };
  };

  it("stores a signed push once, and refuses bad or missing signatures", async () => {
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const signature = await signWebhookBody(secret, body);
    const good = await deliver(body, { "x-hub-signature-256": signature, "x-github-event": "push", "x-github-delivery": "d1" });
    expect(good).toEqual({ status: 202, saved: [["d1", "push", { ref: "refs/heads/main" }]] });
    expect((await deliver(body, { "x-hub-signature-256": "sha256=00", "x-github-event": "push", "x-github-delivery": "d1" })).status).toBe(401);
    expect((await deliver(body, { "x-github-event": "push", "x-github-delivery": "d1" })).status).toBe(401);
  });

  it("acknowledges pings and events the worker ignores without storing them", async () => {
    const body = "{}";
    const signature = await signWebhookBody(secret, body);
    expect(await deliver(body, { "x-hub-signature-256": signature, "x-github-event": "ping" })).toEqual({ status: 200, saved: [] });
    expect(await deliver(body, { "x-hub-signature-256": signature, "x-github-event": "star", "x-github-delivery": "d2" })).toEqual({ status: 200, saved: [] });
  });

  it("refuses oversized bodies even without a Content-Length, and answers 503 without a secret", async () => {
    const big = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(1024 * 1024);
        for (let index = 0; index <= MAX_BODY_BYTES / chunk.byteLength; index += 1) controller.enqueue(chunk);
        controller.close();
      },
    });
    const response = await handleGitHubWebhook(
      new Request("https://ref.supabase.co/functions/v1/github-webhook", { method: "POST", body: big, duplex: "half" } as RequestInit),
      { secret, log: () => undefined, saveDelivery: async () => true, applyCopy: async () => true },
    );
    expect(response.status).toBe(413);
    expect((await deliver("{}", {}, { secret: null as unknown as string, saved: [] })).status).toBe(503);
  });
});

describe("github-link: syncing the GitHub copy", () => {
  const connected: LinkProject = { ...PROJECT, repo_full_name: "Ny1ka/skyrun", github_installation_id: 77 };
  const issueItem = (number: number, extra: Record<string, unknown> = {}) => ({ number, title: `Issue ${number}`, state: "open", html_url: `https://github.com/Ny1ka/skyrun/issues/${number}`, user: { login: "nia" }, assignees: [], labels: [], milestone: null, comments: 0, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", closed_at: null, ...extra });

  function syncSetup({ issuesStatus = 200, issueCount = 3, syncedAt = null as number | null } = {}) {
    const base = setup();
    const applied: { copy: Parameters<LinkDeps["store"]["applySync"]>[1]; complete: boolean }[] = [];
    const failures: string[] = [];
    const listed: string[] = [];
    const deps: LinkDeps = {
      ...base.deps,
      store: {
        ...base.deps.store,
        project: async (id) => (id === connected.id ? connected : null),
        syncedAt: async () => syncedAt,
        applySync: async (_projectId, copy, complete) => {
          applied.push({ copy, complete });
          return true;
        },
        recordSyncFailure: async (_projectId, note) => {
          failures.push(note);
        },
      },
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname === "/repos/Ny1ka/skyrun/issues" || url.pathname === "/repos/Ny1ka/skyrun/milestones") {
          expect(new Headers(init?.headers).get("authorization")).toBe("Bearer inst-77");
          listed.push(`${url.pathname} page ${url.searchParams.get("page")}`);
          if (url.pathname.endsWith("/milestones")) return Response.json([{ number: 1, title: "Stage 0", state: "open", due_on: null, open_issues: 1, closed_issues: 0, html_url: "m", updated_at: "t" }]);
          if (issuesStatus !== 200) return Response.json({ message: "Resource not accessible by integration" }, { status: issuesStatus });
          const page = Number(url.searchParams.get("page"));
          const start = (page - 1) * 100;
          const items: Record<string, unknown>[] = Array.from({ length: Math.max(0, Math.min(100, issueCount - start)) }, (_, index) => issueItem(start + index + 1));
          if (page === 1 && items.length > 0) items[0] = { ...issueItem(1), pull_request: { merged_at: null }, body: "Fixes #2" };
          return Response.json(items);
        }
        return base.deps.fetch(input, init);
      }) as typeof fetch,
    };
    return { deps, applied, failures, listed };
  }

  it("lists every issue, pull request and milestone and replaces the copy, for any member", async () => {
    const { deps, applied } = syncSetup();
    const synced = await post(deps, "sync", "ben-jwt", { projectId: "p1" });
    expect(synced.body).toEqual({ result: "synced", issues: 2, pulls: 1, milestones: 1 });
    expect(applied[0]!.complete).toBe(true);
    expect(applied[0]!.copy.pulls[0]).toMatchObject({ number: 1, closes: [2] });
    expect(applied[0]!.copy.issues.map((issue) => issue.number)).toEqual([2, 3]);
  });

  it("pages through big repositories", async () => {
    const { deps, applied, listed } = syncSetup({ issueCount: 250 });
    expect((await post(deps, "sync", "owner-jwt", { projectId: "p1" })).body.result).toBe("synced");
    expect(listed.filter((line) => line.includes("/issues"))).toEqual(["/repos/Ny1ka/skyrun/issues page 1", "/repos/Ny1ka/skyrun/issues page 2", "/repos/Ny1ka/skyrun/issues page 3"]);
    expect(applied[0]!.copy.issues).toHaveLength(249);
  });

  it("explains a missing issues permission, and waits between syncs", async () => {
    const refused = syncSetup({ issuesStatus: 403 });
    const result = await post(refused.deps, "sync", "owner-jwt", { projectId: "p1" });
    expect(result.body.result).toBe("no-permission");
    expect(refused.failures[0]).toMatch(/needs permission to read issues/);
    expect(refused.applied).toEqual([]);
    const recent = syncSetup({ syncedAt: 1_000_000 - 5_000 });
    expect((await post(recent.deps, "sync", "owner-jwt", { projectId: "p1" })).body).toEqual({ result: "recent" });
  });

  it("is for signed-in members of connected projects only", async () => {
    const { deps } = syncSetup();
    expect((await post(deps, "sync", null, { projectId: "p1" })).status).toBe(401);
    expect((await post(deps, "sync", "owner-jwt", { projectId: "other" })).body).toEqual({ result: "not-member" });
    const unlinked = setup();
    expect((await post(unlinked.deps, "sync", "owner-jwt", { projectId: "p1" })).body).toEqual({ result: "no-repo" });
  });
});

describe("github-webhook: keeping the GitHub copy current", () => {
  const secret = "hook-secret";
  const base = { repository: { full_name: "Ny1ka/skyrun" }, installation: { id: 77 } };

  async function deliver(event: string, payload: unknown, applyOk = true) {
    const body = JSON.stringify(payload);
    const applied: CopyChange[] = [];
    const saved: string[] = [];
    const response = await handleGitHubWebhook(
      new Request("https://ref.supabase.co/functions/v1/github-webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": await signWebhookBody(secret, body), "x-github-event": event, "x-github-delivery": `d-${event}` },
      }),
      {
        secret,
        log: () => undefined,
        saveDelivery: async (_id, name) => {
          saved.push(name);
          return true;
        },
        applyCopy: async (change) => {
          applied.push(change);
          return applyOk;
        },
      },
    );
    return { status: response.status, applied, saved };
  }

  it("applies issue and milestone events at once, without storing them for the worker", async () => {
    const opened = await deliver("issues", { ...base, action: "opened", issue: { number: 4, title: "Camera", state: "open", user: { login: "nia" }, assignees: [], labels: [] } });
    expect(opened).toMatchObject({ status: 200, saved: [], applied: [{ repo: "Ny1ka/skyrun", installation: 77, kind: "issue", removed: false, item: { number: 4, title: "Camera" } }] });
    const deleted = await deliver("milestone", { ...base, action: "deleted", milestone: { number: 2 } });
    expect(deleted.applied).toEqual([{ repo: "Ny1ka/skyrun", installation: 77, kind: "milestone", removed: true, item: { number: 2 } }]);
  });

  it("applies pull requests and still stores them for the merge worker", async () => {
    const result = await deliver("pull_request", { ...base, action: "opened", pull_request: { number: 9, title: "Camera", state: "open", merged: false, body: "Closes #4", head: { ref: "orx/4-camera" } } });
    expect(result).toMatchObject({ status: 202, saved: ["pull_request"], applied: [{ kind: "pull", item: { number: 9, closes: [4] } }] });
  });

  it("answers 500 when the copy couldn't be updated, so the failure shows in GitHub's delivery log", async () => {
    expect((await deliver("issues", { ...base, action: "edited", issue: { number: 4, title: "x", state: "open" } }, false)).status).toBe(500);
  });

  it("ignores events it can't place", () => {
    expect(copyChangeFor("issues", { action: "opened", issue: { number: 1 } })).toBeNull();
    expect(copyChangeFor("star", base)).toBeNull();
    expect(copyChangeFor("issues", { ...base, action: "transferred", issue: { number: 3 } })).toMatchObject({ removed: true, item: { number: 3 } });
  });
});
