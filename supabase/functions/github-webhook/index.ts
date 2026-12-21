// Supabase Edge Function: GitHub App webhooks (the GitHub copy, and the merge worker). Logic in ../_shared/github-webhook.ts.
import { handleGitHubWebhook } from "../_shared/github-webhook.ts";
import { serviceClient } from "../_shared/supabase.ts";

Deno.serve((request) =>
  handleGitHubWebhook(request, {
    secret: Deno.env.get("GITHUB_WEBHOOK_SECRET") ?? null,
    log: (message) => console.error(message),
    async saveDelivery(deliveryId, event, payload) {
      const { error } = await serviceClient()
        .from("github_inbox")
        .upsert({ delivery_id: deliveryId, event, payload }, { onConflict: "delivery_id", ignoreDuplicates: true });
      return !error;
    },
    async applyCopy(change) {
      const { error } = await serviceClient().rpc("apply_github_event", {
        repo: change.repo,
        installation: change.installation,
        kind: change.kind,
        removed: change.removed,
        item: change.item,
      });
      return !error;
    },
  }),
);
