import { NextResponse, type NextRequest } from "next/server";
import { signInstallState } from "@orchestratr/core";
import { getCurrentUser, getMyRole } from "@/lib/data";
import { githubAppConfig, INSTALL_COOKIE, INSTALL_TTL_MS, installStateKey } from "@/lib/github-app";
import { createClient } from "@/lib/supabase/server";
import { settingsRedirect } from "../redirect";

/** Owner clicks "Install the GitHub App": remember which project in a signed cookie, then hand over to GitHub. */
export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("project") ?? "";
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const supabase = await createClient();
  const { data: project } = await supabase.from("projects").select("id, slug, repo_full_name").eq("slug", slug).maybeSingle();
  if (!project) return NextResponse.redirect(new URL("/", request.url));

  const config = githubAppConfig();
  if (!config) return settingsRedirect(request, project.slug, "not-configured");
  if ((await getMyRole(project.id)) !== "owner") return settingsRedirect(request, project.slug, "not-owner");
  if (!project.repo_full_name) return settingsRedirect(request, project.slug, "no-repo");

  const state = await signInstallState(installStateKey(config), { projectId: project.id, userId: user.id, expiresAt: Date.now() + INSTALL_TTL_MS });
  const response = NextResponse.redirect(`https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new`);
  response.cookies.set(INSTALL_COOKIE, state, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/github",
    maxAge: INSTALL_TTL_MS / 1000,
  });
  return response;
}
