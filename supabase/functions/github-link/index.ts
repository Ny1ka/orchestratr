// Supabase Edge Function: connects GitHub through the Orchestratr GitHub App. Logic in ../_shared/github-link.ts.
import { handleGitHubLink, type LinkConfig } from "../_shared/github-link.ts";
import { serviceClient, supabaseUrl } from "../_shared/supabase.ts";

function config(): LinkConfig | null {
  const appSlug = Deno.env.get("GITHUB_APP_SLUG");
  const appId = Deno.env.get("GITHUB_APP_ID");
  const privateKey = Deno.env.get("GITHUB_APP_PRIVATE_KEY");
  const clientId = Deno.env.get("GITHUB_APP_CLIENT_ID");
  const clientSecret = Deno.env.get("GITHUB_APP_CLIENT_SECRET");
  if (!appSlug || !appId || !privateKey || !clientId || !clientSecret) return null;
  return { appSlug, appId, privateKey, clientId, clientSecret, functionUrl: `${supabaseUrl()}/functions/v1/github-link`, supabaseUrl: supabaseUrl() };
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
        const { data } = await db.from("projects").select("id, slug, name, template, repo_full_name, default_branch").eq("id", projectId).maybeSingle();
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
      async saveInstallation(installationId, userId, accountLogin) {
        const { error } = await db
          .from("github_installations")
          .upsert({ installation_id: installationId, user_id: userId, account_login: accountLogin }, { onConflict: "installation_id,user_id" });
        if (error) console.error("saving the installation failed:", error.message);
        return !error;
      },
      async installationsOf(userId) {
        const { data } = await db.from("github_installations").select("installation_id").eq("user_id", userId);
        return (data ?? []).map((row) => Number(row.installation_id));
      },
      async forgetInstallation(installationId) {
        await db.rpc("forget_github_installation", { installation: installationId });
      },
      async connect(projectId, repo, branch, installationId) {
        const { error } = await db.rpc("connect_project_repo", { target_project_id: projectId, repo, branch, installation: installationId });
        if (error) console.error("connect_project_repo failed:", error.message);
        return !error;
      },
      async recordSetup(projectId, done, note) {
        await db.rpc("record_repo_setup", { target_project_id: projectId, done, note });
      },
    },
  });
});
