import { NextResponse, type NextRequest } from "next/server";
import { signInstallState, verifyInstallState } from "@orchestratr/core";
import { getCurrentUser } from "@/lib/data";
import { githubAppConfig, INSTALL_COOKIE, INSTALL_TTL_MS, installStateKey } from "@/lib/github-app";
import { siteOrigin } from "@/lib/origin";
import { createClient } from "@/lib/supabase/server";
import { settingsRedirect } from "../redirect";

/**
 * GitHub's Setup URL, reached after installing or updating the App. installation_id here is only a claim,
 * so this asks the person to authorize, and /github/callback checks the installation with their own token.
 */
export async function GET(request: NextRequest) {
  const config = githubAppConfig();
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const key = config ? installStateKey(config) : "";
  const pending = await verifyInstallState(key, request.cookies.get(INSTALL_COOKIE)?.value ?? null);

  let slug: string | null = null;
  if (pending) {
    const supabase = await createClient();
    const { data } = await supabase.from("projects").select("slug").eq("id", pending.projectId).maybeSingle();
    slug = data?.slug ?? null;
  }
  if (!config) return settingsRedirect(request, slug, "not-configured");
  if (!pending || pending.userId !== user.id) return settingsRedirect(request, slug, "expired");

  const setupAction = request.nextUrl.searchParams.get("setup_action");
  if (setupAction === "request") return settingsRedirect(request, slug, "requested");
  const installationId = Number(request.nextUrl.searchParams.get("installation_id"));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return settingsRedirect(request, slug, "failed");

  const state = await signInstallState(key, { ...pending, installationId, expiresAt: Date.now() + INSTALL_TTL_MS });
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", `${await siteOrigin()}/github/callback`);
  authorize.searchParams.set("state", state);
  return NextResponse.redirect(authorize);
}
