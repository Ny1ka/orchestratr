// GitHub App webhooks, run as the `github-webhook` Supabase Edge Function. Checks the signature, stores the delivery
// for the merge worker, and answers at once (GitHub wants a reply within 10 seconds). Redeliveries share a delivery id
// and are stored once. Plain TypeScript with dependencies passed in; index.ts wires it to Deno and Supabase.
import { verifyWebhookSignature } from "../../../packages/core/src/signing.ts";

/** Events the worker acts on. Everything else is acknowledged and dropped. */
const HANDLED_EVENTS = new Set(["push", "pull_request", "installation"]);
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

export interface WebhookDeps {
  secret: string | null;
  /** Stores a delivery once per delivery id. False when it couldn't be stored. */
  saveDelivery(deliveryId: string, event: string, payload: unknown): Promise<boolean>;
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
  if (!HANDLED_EVENTS.has(event)) return json({ ok: true, ignored: event }, 200);
  if (!deliveryId) return json({ error: "Missing delivery id." }, 400);

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return json({ error: "Body is not JSON." }, 400);
  }
  if (!(await deps.saveDelivery(deliveryId, event, payload))) {
    deps.log("Storing a GitHub delivery failed.");
    return json({ error: "Could not store the delivery." }, 500);
  }
  return json({ ok: true }, 202);
}
