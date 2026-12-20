import { NextResponse, type NextRequest } from "next/server";
import { verifyInstallState } from "@orchestratr/core";
import { getCurrentUser, getMyRole } from "@/lib/data";
import { exchangeCodeForUserToken, githubAppConfig, INSTALL_COOKIE, installationIncludesRepo, installStateKey } from "@/lib/github-app";
import { siteOrigin } from "@/lib/origin";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { settingsRedirect } from "../redirect";

/**
 * The OAuth callback that finishes linking. Links the project only when the signed state matches the signed-in
 * owner and GitHub confirms, with that person's own token, that the installation can reach the project's repo.
 */
export async function GET(request: NextRequest) {
  const config = githubAppConfig();
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  if (!config) return settingsRedirect(request, null, "not-configured");

  const state = await verifyInstallState(installStateKey(config), request.nextUrl.searchParams.get("state"));
  if (!state || state.userId !== user.id || !state.installationId) return settingsRedirect(request, null, "expired");

  const supabase = await createClient();
  const { data: project } = await supabase.from("projects").select("id, slug, repo_full_name").eq("id", state.projectId).maybeSingle();
  if (!project) return settingsRedirect(request, null, "expired");
  const done = (result: Parameters<typeof settingsRedirect>[2]) => {
    const response = settingsRedirect(request, project.slug, result);
    response.cookies.delete({ name: INSTALL_COOKIE, path: "/github" });
    return response;
  };
  if ((await getMyRole(project.id)) !== "owner") return done("not-owner");
  if (!project.repo_full_name) return done("no-repo");

  const code = request.nextUrl.searchParams.get("code");
  if (!code) return done("failed");
  const service = createServiceClient();
  if (!service) return done("not-configured");

  try {
    const token = await exchangeCodeForUserToken(config, code, `${await siteOrigin()}/github/callback`);
    if (!token) return done("failed");
    if (!(await installationIncludesRepo(token, state.installationId, project.repo_full_name))) return done("no-access");
    const { error } = await service.rpc("link_github_installation", { target_project_id: project.id, installation: state.installationId });
    if (error) {
      console.error("Linking the GitHub installation failed:", error.message);
      return done("failed");
    }
    return done("linked");
  } catch (error) {
    console.error("Linking the GitHub installation failed:", error instanceof Error ? error.message : "unknown error");
    return done("failed");
  }
}
