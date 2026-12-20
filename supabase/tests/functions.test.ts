import { describe, expect, it } from "vitest";
import { signWebhookBody } from "../../packages/core/src/signing.ts";
import { handleGitHubLink, type LinkDeps, type LinkProject } from "../functions/_shared/github-link.ts";
import { handleGitHubWebhook, MAX_BODY_BYTES } from "../functions/_shared/github-webhook.ts";

const FUNCTION_URL = "https://ref.supabase.co/functions/v1/github-link";
const PROJECT: LinkProject = { id: "p1", slug: "blockstrike", repo_full_name: "Ny1ka/blockstrike" };

/** A fake backend: one project owned by u-owner (GitHub id 1001), a builder u-ben, and GitHub answering for one token. */
function setup(overrides: Partial<LinkDeps> = {}, github: { userId?: number; repos?: string[] } = {}) {
  const linked: [string, number][] = [];
  const calls: string[] = [];
  const deps: LinkDeps = {
    config: { appSlug: "orchestratr-app", clientId: "Iv1.abc", clientSecret: "shh", functionUrl: FUNCTION_URL },
    now: () => 1_000_000,
    log: () => undefined,
    store: {
      userFromToken: async (token) => ({ "owner-jwt": "u-owner", "ben-jwt": "u-ben" })[token] ?? null,
      project: async (id) => (id === PROJECT.id ? PROJECT : null),
      role: async (projectId, userId) => (projectId === PROJECT.id ? ({ "u-owner": "owner", "u-ben": "builder" }[userId] ?? null) : null),
      githubIdOf: async (userId) => ({ "u-owner": "1001", "u-ben": "2002" })[userId] ?? null,
      link: async (projectId, installationId) => {
        linked.push([projectId, installationId]);
        return true;
      },
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://github.com/login/oauth/access_token") {
        const body = JSON.parse(String(init?.body)) as { code: string; redirect_uri: string };
        expect(body.redirect_uri).toBe(`${FUNCTION_URL}/callback`);
        return Response.json(body.code === "good-code" ? { access_token: "user-token" } : { error: "bad_verification_code" });
      }
      if (url === "https://api.github.com/user") return Response.json({ id: github.userId ?? 1001 });
      if (url.startsWith("https://api.github.com/user/installations/77/repositories")) {
        return Response.json({ repositories: (github.repos ?? ["ny1ka/Blockstrike"]).map((full_name) => ({ full_name })) });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch,
    ...overrides,
  };
  return { deps, linked, calls };
}

async function startAs(deps: LinkDeps, jwt: string | null, body: unknown = { projectId: PROJECT.id }) {
  const response = await handleGitHubLink(
    new Request(`${FUNCTION_URL}/start`, { method: "POST", headers: jwt ? { authorization: `Bearer ${jwt}` } : {}, body: JSON.stringify(body) }),
    deps,
  );
  return { status: response.status, body: (await response.json()) as { url?: string; result?: string; error?: string } };
}

/** Runs install → setup → callback in order, the way the browser would. */
async function linkFlow(deps: LinkDeps, { code = "good-code", installationId = "77" } = {}) {
  const started = await startAs(deps, "owner-jwt");
  const state = new URL(started.body.url!).searchParams.get("state")!;
  const setupResponse = await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=${installationId}&setup_action=install&state=${state}`), deps);
  const authorize = new URL(setupResponse.headers.get("location")!);
  const callbackResponse = await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=${code}&state=${authorize.searchParams.get("state")}`), deps);
  return { setupResponse, authorize, callbackResponse, location: callbackResponse.headers.get("location") };
}

describe("github-link function", () => {
  it("links the project when its owner installs and authorizes with their own GitHub account", async () => {
    const { deps, linked } = setup();
    const started = await startAs(deps, "owner-jwt");
    expect(started.body.url).toMatch(/^https:\/\/github\.com\/apps\/orchestratr-app\/installations\/new\?state=/);
    const { setupResponse, authorize, location } = await linkFlow(deps);
    expect(setupResponse.status).toBe(302);
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(authorize.searchParams.get("client_id")).toBe("Iv1.abc");
    expect(authorize.searchParams.get("redirect_uri")).toBe(`${FUNCTION_URL}/callback`);
    expect(location).toBe("orchestratr://p/blockstrike/settings?github=linked");
    expect(linked).toEqual([["p1", 77]]);
  });

  it("only lets a signed-in owner start, and says when GitHub isn't set up", async () => {
    const { deps } = setup();
    expect((await startAs(deps, null)).status).toBe(401);
    expect((await startAs(deps, "forged-jwt")).status).toBe(401);
    expect((await startAs(deps, "ben-jwt")).body.result).toBe("not-owner");
    expect((await startAs(deps, "owner-jwt", { projectId: "nope" })).body.result).toBe("not-owner");
    expect((await startAs(deps, "owner-jwt", {})).status).toBe(400);
    expect((await startAs(setup({ config: null }).deps, "owner-jwt")).body.result).toBe("not-configured");
    const noRepo = setup();
    noRepo.deps.store.project = async () => ({ ...PROJECT, repo_full_name: null });
    expect((await startAs(noRepo.deps, "owner-jwt")).body.result).toBe("no-repo");
  });

  it("refuses when someone else's GitHub account authorizes", async () => {
    const { deps, linked } = setup({}, { userId: 2002 });
    expect((await linkFlow(deps)).location).toBe("orchestratr://p/blockstrike/settings?github=expired");
    expect(linked).toEqual([]);
  });

  it("refuses when the installation can't reach the project's repo", async () => {
    const { deps, linked } = setup({}, { repos: ["Ny1ka/other"] });
    expect((await linkFlow(deps)).location).toBe("orchestratr://p/blockstrike/settings?github=no-access");
    expect(linked).toEqual([]);
  });

  it("refuses a bad code, a tampered or expired state, and a non-number installation", async () => {
    const { deps, linked } = setup();
    expect((await linkFlow(deps, { code: "bad-code" })).location).toBe("orchestratr://p/blockstrike/settings?github=failed");
    expect((await linkFlow(deps, { installationId: "abc" })).setupResponse.headers.get("location")).toBe("orchestratr://p/blockstrike/settings?github=failed");

    const tampered = await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=eyJwIjoicDEifQ.00`), deps);
    expect(tampered.status).toBe(400);
    expect(await tampered.text()).toContain("start again");

    const started = await startAs(deps, "owner-jwt");
    const state = new URL(started.body.url!).searchParams.get("state")!;
    const later = { ...deps, now: () => 1_000_000 + 16 * 60 * 1000 };
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=77&state=${state}`), later)).status).toBe(400);
    // A state from /start has no installation yet, so it can't be replayed straight into /callback.
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=${state}`), deps)).headers.get("location")).toBe(
      "orchestratr://p/blockstrike/settings?github=expired",
    );
    expect(linked).toEqual([]);
  });

  it("re-checks ownership at the end, and reports an org approval request", async () => {
    const { deps, linked } = setup();
    const started = await startAs(deps, "owner-jwt");
    const state = new URL(started.body.url!).searchParams.get("state")!;
    const requested = await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?setup_action=request&state=${state}`), deps);
    expect(requested.headers.get("location")).toBe("orchestratr://p/blockstrike/settings?github=requested");

    const setupResponse = await handleGitHubLink(new Request(`${FUNCTION_URL}/setup?installation_id=77&state=${state}`), deps);
    const next = new URL(setupResponse.headers.get("location")!).searchParams.get("state");
    deps.store.role = async () => "builder";
    const demoted = await handleGitHubLink(new Request(`${FUNCTION_URL}/callback?code=good-code&state=${next}`), deps);
    expect(demoted.headers.get("location")).toBe("orchestratr://p/blockstrike/settings?github=not-owner");
    expect(linked).toEqual([]);
  });

  it("answers 404 for other paths and 503 for setup without an App", async () => {
    const { deps } = setup();
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/elsewhere`), deps)).status).toBe(404);
    expect((await handleGitHubLink(new Request(`${FUNCTION_URL}/setup`), setup({ config: null }).deps)).status).toBe(503);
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
      { secret, log: () => undefined, saveDelivery: async () => true },
    );
    expect(response.status).toBe(413);
    expect((await deliver("{}", {}, { secret: null as unknown as string, saved: [] })).status).toBe(503);
  });
});
