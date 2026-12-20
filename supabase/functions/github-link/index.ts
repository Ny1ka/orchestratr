// Supabase Edge Function: connects a project to the Orchestratr GitHub App. Logic in ../_shared/github-link.ts.
import { handleGitHubLink, type LinkConfig } from "../_shared/github-link.ts";
import { serviceClient, supabaseUrl } from "../_shared/supabase.ts";

function config(): LinkConfig | null {
  const appSlug = Deno.env.get("GITHUB_APP_SLUG");
  const clientId = Deno.env.get("GITHUB_APP_CLIENT_ID");
  const clientSecret = Deno.env.get("GITHUB_APP_CLIENT_SECRET");
  if (!appSlug || !clientId || !clientSecret) return null;
  return { appSlug, clientId, clientSecret, functionUrl: `${supabaseUrl()}/functions/v1/github-link` };
}

Deno.serve((request) => {
  const db = serviceClient();
  return handleGitHubLink(request, {
    config: config(),
    fetch,
    now: () => Date.now(),
    log: (message) => console.error(message),
    store: {
      async userFromToken(token) {
        const { data } = await db.auth.getUser(token);
        return data.user?.id ?? null;
      },
      async project(projectId) {
        const { data } = await db.from("projects").select("id, slug, repo_full_name").eq("id", projectId).maybeSingle();
        return data;
      },
      async role(projectId, userId) {
        const { data } = await db.from("memberships").select("role").eq("project_id", projectId).eq("user_id", userId).maybeSingle();
        return (data?.role as string | undefined) ?? null;
      },
      async githubIdOf(userId) {
        const { data } = await db.auth.admin.getUserById(userId);
        const identity = data.user?.identities?.find((entry) => entry.provider === "github");
        const id = identity?.identity_data?.provider_id ?? identity?.identity_data?.sub ?? data.user?.user_metadata?.provider_id;
        return id === undefined || id === null ? null : String(id);
      },
      async link(projectId, installationId) {
        const { error } = await db.rpc("link_github_installation", { target_project_id: projectId, installation: installationId });
        if (error) console.error("link_github_installation failed:", error.message);
        return !error;
      },
    },
  });
});
