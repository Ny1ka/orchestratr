import { NextResponse } from "next/server";
import { isBrowserSignInId } from "@orchestratr/core";
import { browserSignIns } from "@/lib/browser-signin";
import { createClient } from "@/lib/supabase/server";

type ClaimStatus = "waiting" | "signed-in" | "failed";

function reply(status: ClaimStatus, httpStatus = 200) {
  return NextResponse.json({ status }, { status: httpStatus, headers: { "Cache-Control": "no-store" } });
}

/**
 * The app window asks whether its browser sign-in has come back. When it has, the code is exchanged here, with the
 * PKCE verifier cookie only that window holds, and the session cookies are set on this response.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) return reply("failed", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply("failed", 415);

  const body = (await request.json().catch(() => null)) as { handoff?: unknown } | null;
  if (!isBrowserSignInId(body?.handoff)) return reply("failed", 400);

  const result = browserSignIns.claim(body.handoff);
  if (!result) return reply("waiting");
  if (result.kind === "failed") return reply("failed");

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(result.code);
  return reply(error ? "failed" : "signed-in");
}
