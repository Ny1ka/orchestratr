import { NextResponse } from "next/server";
import { verifyWebhookSignature } from "@orchestratr/core";
import { createServiceClient } from "@/lib/supabase/service";

/** Events the worker acts on. Everything else is acknowledged and dropped. */
const HANDLED_EVENTS = new Set(["push", "pull_request", "installation"]);
const MAX_BODY_BYTES = 25 * 1024 * 1024;

/**
 * GitHub App webhooks. Checks the signature, then stores the delivery for the worker and answers at once;
 * GitHub expects a reply within 10 seconds. Redeliveries share a delivery id and are stored once.
 */
export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  const service = createServiceClient();
  if (!secret || !service) return NextResponse.json({ error: "Webhooks are not configured on this server." }, { status: 503 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  const body = await request.text();
  if (!(await verifyWebhookSignature(secret, body, request.headers.get("x-hub-signature-256")))) {
    return NextResponse.json({ error: "Bad signature." }, { status: 401 });
  }

  const event = request.headers.get("x-github-event") ?? "";
  const deliveryId = request.headers.get("x-github-delivery") ?? "";
  if (event === "ping") return NextResponse.json({ ok: true });
  if (!HANDLED_EVENTS.has(event)) return NextResponse.json({ ok: true, ignored: event });
  if (!deliveryId) return NextResponse.json({ error: "Missing delivery id." }, { status: 400 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Body is not JSON." }, { status: 400 });
  }

  const { error } = await service.from("github_inbox").upsert({ delivery_id: deliveryId, event, payload }, { onConflict: "delivery_id", ignoreDuplicates: true });
  if (error) {
    console.error("Storing a GitHub delivery failed:", error.message);
    return NextResponse.json({ error: "Could not store the delivery." }, { status: 500 });
  }
  return NextResponse.json({ ok: true }, { status: 202 });
}
