// GitHub App webhooks, run as the `github-webhook` Supabase Edge Function. Checks the signature, keeps Orchestratr's
// copy of the repository's issues, milestones and pull requests current, stores what the merge worker needs, and
// answers at once (GitHub wants a reply within 10 seconds). Redeliveries share a delivery id and are stored once.
// Plain TypeScript with dependencies passed in; index.ts wires it to Deno and Supabase.
import { issueFromApi, milestoneFromApi, pullFromApi } from "../../../packages/core/src/github.ts";
import { verifyWebhookSignature } from "../../../packages/core/src/signing.ts";

/** Events the worker acts on: stored for it. */
const WORKER_EVENTS = new Set(["push", "pull_request", "installation"]);
/** Events that change the GitHub copy: applied here, at once. */
const COPIED_EVENTS = new Set(["issues", "milestone", "pull_request"]);

/** A change to the GitHub copy: a row to upsert, or (removed) one to delete. */
export interface CopyChange {
  repo: string;
  installation: number;
  kind: "issue" | "pull" | "milestone";
  removed: boolean;
  item: Record<string, unknown>;
}

/** What a webhook changes in the copy, or null when it changes nothing there. */
export function copyChangeFor(event: string, payload: unknown): CopyChange | null {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const repo = (body.repository as { full_name?: unknown } | undefined)?.full_name;
  const installation = (body.installation as { id?: unknown } | undefined)?.id;
  if (typeof repo !== "string" || typeof installation !== "number") return null;
  const action = typeof body.action === "string" ? body.action : "";
  const base = { repo, installation };
  if (event === "issues") {
    const number = (body.issue as { number?: unknown } | undefined)?.number;
    if ((action === "deleted" || action === "transferred") && typeof number === "number") return { ...base, kind: "issue", removed: true, item: { number } };
    const issue = issueFromApi(body.issue);
    return issue ? { ...base, kind: "issue", removed: false, item: { ...issue } } : null;
  }
  if (event === "milestone") {
    const number = (body.milestone as { number?: unknown } | undefined)?.number;
    if (action === "deleted" && typeof number === "number") return { ...base, kind: "milestone", removed: true, item: { number } };
    const milestone = milestoneFromApi(body.milestone);
    return milestone ? { ...base, kind: "milestone", removed: false, item: { ...milestone } } : null;
  }
  if (event === "pull_request") {
    const pull = pullFromApi(body.pull_request, repo);
    return pull ? { ...base, kind: "pull", removed: false, item: { ...pull } } : null;
  }
  return null;
}
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

export interface WebhookDeps {
  secret: string | null;
  /** Stores a delivery once per delivery id. False when it couldn't be stored. */
  saveDelivery(deliveryId: string, event: string, payload: unknown): Promise<boolean>;
  /** Applies a change to the GitHub copy of every project on that repository. False when it failed. */
  applyCopy(change: CopyChange): Promise<boolean>;
  log(message: string): void;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Reads the body, giving up past `limit` bytes even when no Content-Length was sent. */
async function readLimited(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function handleGitHubWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  if (!deps.secret) return json({ error: "Webhooks are not configured on this backend." }, 503);
  const body = await readLimited(request, MAX_BODY_BYTES);
  if (body === null) return json({ error: "Payload too large." }, 413);
  if (!(await verifyWebhookSignature(deps.secret, body, request.headers.get("x-hub-signature-256")))) return json({ error: "Bad signature." }, 401);

  const event = request.headers.get("x-github-event") ?? "";
  const deliveryId = request.headers.get("x-github-delivery") ?? "";
  if (event === "ping") return json({ ok: true }, 200);
  if (!WORKER_EVENTS.has(event) && !COPIED_EVENTS.has(event)) return json({ ok: true, ignored: event }, 200);
  if (!deliveryId) return json({ error: "Missing delivery id." }, 400);

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return json({ error: "Body is not JSON." }, 400);
  }
  if (COPIED_EVENTS.has(event)) {
    const change = copyChangeFor(event, payload);
    if (change && !(await deps.applyCopy(change))) {
      deps.log("Updating the GitHub copy failed.");
      return json({ error: "Could not apply the change." }, 500);
    }
    if (!WORKER_EVENTS.has(event)) return json({ ok: true }, 200);
  }
  if (!(await deps.saveDelivery(deliveryId, event, payload))) {
    deps.log("Storing a GitHub delivery failed.");
    return json({ error: "Could not store the delivery." }, 500);
  }
  return json({ ok: true }, 202);
}
