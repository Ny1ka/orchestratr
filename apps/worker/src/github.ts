import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import type { CheckState } from "@orchestratr/core";
import type { GitHubConnector, MergeOutcome, ProtectionOutcome, RemoteAccess, RepoClient } from "./types";

export interface GitHubAppConfig {
  appId: string;
  privateKey: string;
}

function splitRepo(repo: string): { owner: string; repo: string } {
  const [owner = "", name = ""] = repo.split("/");
  return { owner, repo: name };
}

function statusOf(error: unknown): number {
  return typeof error === "object" && error && "status" in error ? Number((error as { status: unknown }).status) : 0;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** GitHub through the Orchestratr GitHub App. Installation tokens are fetched per call and never logged. */
export class OctokitConnector implements GitHubConnector {
  private readonly clients = new Map<number, Octokit>();

  constructor(private readonly config: GitHubAppConfig) {}

  private octokit(installationId: number): Octokit {
    let client = this.clients.get(installationId);
    if (!client) {
      client = new Octokit({
        authStrategy: createAppAuth,
        auth: { appId: this.config.appId, privateKey: this.config.privateKey, installationId },
        userAgent: "orchestratr-worker",
      });
      this.clients.set(installationId, client);
    }
    return client;
  }

  forRepo(installationId: number, repoFullName: string): RepoClient {
    const octokit = this.octokit(installationId);
    const { owner, repo } = splitRepo(repoFullName);

    return {
      async remote(): Promise<RemoteAccess> {
        const { token } = (await octokit.auth({ type: "installation" })) as { token: string };
        const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
        // Passed to git as config through the environment, so it never appears in argv, a URL or .git/config.
        return {
          url: `https://github.com/${owner}/${repo}.git`,
          env: { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}` },
        };
      },

      async ensurePullRequest(input): Promise<number> {
        const existing = await octokit.pulls.list({ owner, repo, head: `${owner}:${input.head}`, base: input.base, state: "open", per_page: 1 });
        if (existing.data[0]) return existing.data[0].number;
        const created = await octokit.pulls.create({ owner, repo, head: input.head, base: input.base, title: input.title, body: input.body });
        return created.data.number;
      },

      async listChecks(sha: string): Promise<CheckState[]> {
        const runs = await octokit.paginate(octokit.checks.listForRef, { owner, repo, ref: sha, per_page: 100, filter: "latest" });
        const combined = await octokit.repos.getCombinedStatusForRef({ owner, repo, ref: sha });
        return [
          ...runs.map((run) => ({ name: run.name, status: run.status as CheckState["status"], conclusion: (run.conclusion ?? null) as CheckState["conclusion"] })),
          ...combined.data.statuses.map((status) => ({
            name: status.context,
            status: status.state === "pending" ? ("pending" as const) : ("completed" as const),
            conclusion: status.state === "success" ? ("success" as const) : status.state === "pending" ? null : ("failure" as const),
          })),
        ];
      },

      async requiredChecks(branch: string): Promise<string[]> {
        try {
          const { data } = await octokit.repos.getStatusChecksProtection({ owner, repo, branch });
          return [...new Set([...(data.contexts ?? []), ...(data.checks ?? []).map((check) => check.context)])];
        } catch (error) {
          if (statusOf(error) === 404 || statusOf(error) === 403) return [];
          throw error;
        }
      },

      async mergePullRequest(input): Promise<MergeOutcome> {
        try {
          const { data } = await octokit.pulls.merge({ owner, repo, pull_number: input.number, sha: input.sha, merge_method: "squash", commit_title: input.title, commit_message: "" });
          return data.merged ? { merged: true, sha: data.sha } : { merged: false, message: data.message };
        } catch (error) {
          if ([405, 409, 422].includes(statusOf(error))) return { merged: false, message: messageOf(error) };
          throw error;
        }
      },

      async protectBranch(branch: string): Promise<ProtectionOutcome> {
        try {
          await octokit.repos.updateBranchProtection({
            owner,
            repo,
            branch,
            required_status_checks: null,
            enforce_admins: true,
            required_pull_request_reviews: { required_approving_review_count: 0 },
            restrictions: null,
          });
          return { state: "on", note: null };
        } catch (error) {
          const status = statusOf(error);
          if (status === 403 || status === 404) {
            return { state: "unavailable", note: "GitHub refused branch protection: private repositories need a paid plan, and the app needs Administration access. The orx hooks and the merge queue still guard the branch." };
          }
          return { state: "failed", note: messageOf(error).slice(0, 280) };
        }
      },
    };
  }
}
