import Link from "next/link";
import { MEMBER_ROLE_LABELS, TRASH_DAYS } from "@orchestratr/core";
import { setTheme } from "@/app/actions/theme";
import { ConnectGitHubButton } from "@/components/github/ConnectGitHubButton";
import { Logo } from "@/components/Logo";
import { OrxSignInButton } from "@/components/setup/OrxSignInButton";
import { type GitHubLinkResult, linkResultMessage } from "@/lib/github-link";
import { restoreProject } from "@/lib/project-actions";
import type { Theme } from "@/lib/theme";
import type { DeletedProjectRow, GitHubConnectionRow, MyProjectRow, UserRow } from "@/lib/types";

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export interface AccountSettingsProps {
  user: UserRow;
  theme: Theme;
  projects: MyProjectRow[];
  deleted: DeletedProjectRow[];
  connections: GitHubConnectionRow[];
  /** Whether this computer's orx is signed in as this person, as someone else, or not at all; and if the app can sign it in. */
  orx: { state: "me" | "other" | "none"; canSignIn: boolean };
  justDeleted: boolean;
  githubResult: GitHubLinkResult | null;
}

/** The person's own settings, from the account menu: appearance, GitHub, coding agents, projects and the trash. */
export function AccountSettings({ user, theme, projects, deleted, connections, orx, justDeleted, githubResult }: AccountSettingsProps) {
  const githubMessage = githubResult ? linkResultMessage(githubResult) : null;

  return (
    <main className="mx-auto flex w-full max-w-form flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between">
        <Logo />
        {projects[0] ? (
          <Link href={`/p/${projects[0].slug}`} className="caption text-muted">
            Back to {projects[0].name}
          </Link>
        ) : (
          <Link href="/new" className="caption text-muted">
            New project
          </Link>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <h1 className="heading m-0">Settings</h1>
        <p className="body m-0 text-muted">Signed in as {user.display_name}{user.github_login ? ` (@${user.github_login})` : ""}.</p>
      </div>

      {justDeleted ? (
        <p role="status" className="caption m-0 text-muted">
          The project moved to the trash. You can restore it below for {TRASH_DAYS} days.
        </p>
      ) : null}

      <section className="settings-section" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading" className="label m-0">
          Appearance
        </h2>
        <div className="flex gap-2" role="group" aria-label="Theme">
          {(["dark", "light"] as const).map((option) => (
            <form key={option} action={setTheme.bind(null, option)}>
              <button type="submit" className={`orx-btn ${theme === option ? "orx-btn--primary" : ""}`} aria-pressed={theme === option}>
                {option === "dark" ? "Dark" : "Light"}
              </button>
            </form>
          ))}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="github-heading">
        <div className="flex flex-col gap-1">
          <h2 id="github-heading" className="label m-0">
            GitHub
          </h2>
          <p className="caption m-0 text-muted">The accounts whose repositories Orchestratr can work in for you.</p>
        </div>
        {githubMessage ? (
          <p role="status" className={`caption m-0 ${githubMessage.tone === "conflict" ? "text-danger" : "text-muted"}`}>
            {githubMessage.text}
          </p>
        ) : null}
        {connections.length ? (
          <div className="orx-card px-4 py-0">
            {connections.map((connection) => (
              <div key={connection.installation_id} className="settings-row">
                <span className="title flex-1 truncate">{connection.account_login}</span>
                <span className="orx-pill orx-pill--neutral">{connection.owned ? "Yours" : "Shared with you"}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="caption m-0 text-muted">GitHub isn&rsquo;t connected yet.</p>
        )}
        <div className="flex flex-wrap items-start gap-3">
          <ConnectGitHubButton
            fromSettings
            primary={connections.length === 0}
            label={connections.some((connection) => connection.owned) ? "Choose which of your repositories it can see" : "Connect GitHub"}
          />
          <ConnectGitHubButton fromSettings mode="discover" label="Find repositories shared with me" />
        </div>
        <a href="https://github.com/settings/installations" target="_blank" rel="noreferrer" className="caption text-muted">
          Manage or remove the Orchestratr App on GitHub
        </a>
      </section>

      <section className="settings-section" aria-labelledby="agents-heading">
        <div className="flex flex-col gap-1">
          <h2 id="agents-heading" className="label m-0">
            Coding agents
          </h2>
          <p className="caption m-0 text-muted">Claude Code and Codex on this computer use the orx command to claim tasks and stay in sync.</p>
        </div>
        {orx.state === "me" ? (
          <p className="body m-0">Signed in on this computer.</p>
        ) : orx.canSignIn ? (
          <div className="flex flex-col items-start gap-2">
            <p className="body m-0 text-muted">{orx.state === "other" ? "Signed in as someone else on this computer." : "Not signed in on this computer."}</p>
            <OrxSignInButton />
          </div>
        ) : (
          <p className="body m-0 text-muted">
            Run <code className="code">orx login</code> on the computer your agents use.
          </p>
        )}
      </section>

      <section className="settings-section" aria-labelledby="projects-heading">
        <h2 id="projects-heading" className="label m-0">
          Projects
        </h2>
        {projects.length ? (
          <div className="orx-card px-4 py-0">
            {projects.map((project) => (
              <div key={project.id} className="settings-row">
                <Link href={`/p/${project.slug}`} className="title flex-1 truncate">
                  {project.name}
                </Link>
                <span className="caption text-muted">{MEMBER_ROLE_LABELS[project.role]}</span>
                <Link href={`/p/${project.slug}/settings#leave`} className="caption text-muted">
                  {project.role === "owner" ? "Leave or delete" : "Leave"}
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <p className="caption m-0 text-muted">
            You&rsquo;re not in any projects. <Link href="/new">Create one</Link> or <Link href="/join">join one</Link>.
          </p>
        )}
      </section>

      {deleted.length ? (
        <section className="settings-section" aria-labelledby="trash-heading">
          <div className="flex flex-col gap-1">
            <h2 id="trash-heading" className="label m-0">
              Recently deleted
            </h2>
            <p className="caption m-0 text-muted">Projects you own stay here for {TRASH_DAYS} days, then are deleted for good.</p>
          </div>
          <div className="orx-card px-4 py-0">
            {deleted.map((project) => (
              <div key={project.id} className="settings-row">
                <span className="min-w-0 flex-1">
                  <span className="title block truncate">{project.name}</span>
                  <span className="caption text-muted">Deleted for good on {DATE.format(new Date(project.purge_after))}</span>
                </span>
                <form action={restoreProject.bind(null, project.id)}>
                  <button type="submit" className="orx-btn">
                    Restore
                  </button>
                </form>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="settings-section">
        <form action="/auth/signout" method="post">
          <button type="submit" className="orx-btn">
            Sign out
          </button>
        </form>
      </section>
    </main>
  );
}
