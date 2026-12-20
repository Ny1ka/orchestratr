import Link from "next/link";
import { Check } from "lucide-react";
import type { SetupProgress, SetupRole, SetupStep, SetupStepId } from "@orchestratr/core";
import { ProgressBar } from "@orchestratr/ui";
import { Command } from "@/components/setup/Command";
import type { ProjectRow } from "@/lib/types";

export interface SetupGuideProps {
  project: ProjectRow;
  role: SetupRole;
  progress: SetupProgress;
  basePath: string;
  downloadUrl: string | null;
}

interface StepContent {
  title: string;
  /** One line under the title: why the step matters. */
  why: string;
  body: React.ReactNode;
}

function repoFolder(project: ProjectRow): string {
  return project.repo_full_name?.split("/")[1] ?? project.slug;
}

function stepContent(id: SetupStepId, { project, role, basePath, downloadUrl }: SetupGuideProps): StepContent {
  const isRoblox = project.template === "roblox";
  switch (id) {
    case "create":
      return {
        title: "Create the project",
        why: "Done. This is where phases, tasks and the people on them live.",
        body: (
          <p className="body m-0 text-muted">
            {project.name} uses the {isRoblox ? "Roblox" : "Blank"} template. Phases and file areas can change any time in{" "}
            <Link href={`${basePath}/settings`}>Settings</Link>.
          </p>
        ),
      };
    case "computer":
      return {
        title: "Set up your computer",
        why: "The desktop app adds the orx command, which your coding agents use to claim tasks and stay in sync.",
        body: (
          <ol className="setup-list">
            <li>
              <span>Download Orchestratr for macOS, Windows or Linux and open it once. It installs the orx command and asks before adding it to your PATH.</span>
              {downloadUrl ? (
                <a href={downloadUrl} className="orx-btn orx-btn--primary self-start" target="_blank" rel="noreferrer">
                  Download Orchestratr
                </a>
              ) : (
                <span className="caption text-muted">Ask whoever runs this dashboard for the download link.</span>
              )}
            </li>
            <li>
              <span>Open a new terminal and sign in. Your browser opens to confirm.</span>
              <Command value="orx login" />
            </li>
          </ol>
        ),
      };
    case "repo":
      return {
        title: "Add Orchestratr to your repository",
        why: "One commit teaches every agent the rules and connects Claude Code and Codex to orx.",
        body: (
          <ol className="setup-list">
            <li>
              <span>In your repository's folder (clone it from GitHub first if it isn't on this computer), link it to this project:</span>
              <Command value={`orx init ${project.slug}`} />
              <span className="caption text-muted">
                It writes CLAUDE.md and AGENTS.md, .mcp.json and .codex/config.toml, and git hooks that keep work off {project.default_branch}
                {isRoblox ? ", plus the Rojo project, Selene, StyLua and Wally files and a checks workflow" : ""}. Existing files are never overwritten.
              </span>
            </li>
            <li>
              <span>Commit the setup files on {project.default_branch} and push them, so teammates get them:</span>
              <Command value={`git add -A && git commit -m "Set up Orchestratr" && git push`} />
              <span className="caption text-muted">
                Do this before connecting GitHub: after that, {project.default_branch} only takes merges from the queue.
              </span>
            </li>
          </ol>
        ),
      };
    case "github":
      return {
        title: "Connect GitHub",
        why: `The GitHub App runs the merge queue, turns tags into releases and protects ${project.default_branch} so only the queue merges into it.`,
        body: project.repo_full_name ? (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">
              Install the Orchestratr GitHub App on <code className="code text-text">{project.repo_full_name}</code>. Only the project owner can do this.
            </p>
            {role === "owner" ? (
              <Link href={`${basePath}/settings#github`} className="orx-btn orx-btn--primary self-start">
                Connect GitHub
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">First add the repository, as owner/name, under Project details in Settings. Then install the GitHub App from the same page.</p>
            <Link href={`${basePath}/settings`} className="orx-btn orx-btn--primary self-start">
              Open Settings
            </Link>
          </div>
        ),
      };
    case "plan":
      return {
        title: "Plan the work",
        why: "Tasks are what agents claim. Their file areas are how overlapping work is spotted before it collides.",
        body: (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">
              Add tasks on the board, put each in a phase, and give it the file areas it touches{isRoblox ? " (Server, Client, Shared, UI or a Studio asset)" : ""}.
            </p>
            <Link href={`${basePath}/board`} className="orx-btn orx-btn--primary self-start">
              Open the board
            </Link>
          </div>
        ),
      };
    case "team":
      return {
        title: "Invite your team",
        why: "Everyone on the project sees the same board, and their agents warn each other about overlaps.",
        body: (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">
              Create an invite link and send it. Builders claim tasks; viewers only watch. Each person who joins gets their own short setup guide.
            </p>
            <Link href={`${basePath}/settings#invites`} className="orx-btn orx-btn--primary self-start">
              Create an invite link
            </Link>
          </div>
        ),
      };
    case "clone":
      return {
        title: "Get the repository",
        why: "Orchestratr is already set up in it, so there is nothing to commit: orx init only installs your local hooks.",
        body: (
          <ol className="setup-list">
            {project.repo_full_name ? (
              <li>
                <span>Clone it, if it isn't on this computer yet:</span>
                <Command value={`git clone https://github.com/${project.repo_full_name}.git`} />
              </li>
            ) : (
              <li>
                <span>Clone the project's repository. Ask the owner for its address.</span>
              </li>
            )}
            <li>
              <span>In its folder, finish the setup:</span>
              <Command value={`cd ${repoFolder(project)} && orx init`} />
            </li>
          </ol>
        ),
      };
    case "first-task":
      return {
        title: "Start the first task",
        why: "A claim gives the task its own branch and worktree, and tells everyone else which files it will touch.",
        body: (
          <ol className="setup-list">
            <li>
              <span>Open Claude Code or Codex in the repository and ask for a task. It finds the orchestratr tools by itself (Claude Code asks once to allow them).</span>
              <code className="code setup-quote">Claim the next ready task with orchestratr and start on it.</code>
            </li>
            <li>
              <span>Or claim one yourself from the terminal:</span>
              <Command value="orx claim" />
            </li>
            <li>
              <span className="caption text-muted">When the work is done the agent calls request_merge, and the queue rebases, waits for checks and merges.</span>
            </li>
          </ol>
        ),
      };
  }
}

const STATE_LABEL = { done: "Done", current: "Next", todo: "To do" } as const;

function StepMarker({ step, index }: { step: SetupStep; index: number }) {
  return (
    <span className={`setup-step__marker setup-step__marker--${step.state}`} aria-hidden>
      {step.state === "done" ? <Check size={14} strokeWidth={2.25} /> : index + 1}
    </span>
  );
}

export function SetupGuide(props: SetupGuideProps) {
  const { project, progress, role } = props;
  if (progress.total === 0) {
    return (
      <section className="orx-card setup-done">
        <h2 className="heading m-0">Nothing to set up</h2>
        <p className="body m-0 text-muted">
          Viewers follow along on the dashboard: the board, the timeline and every release. Ask the owner for the builder role to claim tasks.
        </p>
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <header className="orx-titleblock">
        <div className="min-w-0">
          <div className="orx-titleblock__eyebrow">{role === "owner" ? "Setup guide" : `Joining ${project.name}`}</div>
          <h1 className="orx-titleblock__name">{progress.complete ? "You're set up" : `Set up ${project.name}`}</h1>
        </div>
        <div className="orx-titleblock__aside setup-progress">
          <span className="caption text-muted orx-num">
            {progress.done} of {progress.total} done
          </span>
          <ProgressBar fraction={progress.done / progress.total} label="Setup progress" />
        </div>
      </header>

      {progress.complete ? (
        <section className="orx-card setup-done">
          <p className="body m-0">
            Every step is done. The <Link href={props.basePath}>project home</Link> shows the work as it moves; this guide stays here for later.
          </p>
        </section>
      ) : null}

      <ol className="setup-steps" aria-label="Setup steps">
        {progress.steps.map((step, index) => {
          const content = stepContent(step.id, props);
          return (
            <li key={step.id} className={`setup-step setup-step--${step.state}`}>
              <details className="setup-step__details" open={step.state === "current"}>
                <summary className="setup-step__summary">
                  <StepMarker step={step} index={index} />
                  <span className="min-w-0 flex-1">
                    <span className="setup-step__title">{content.title}</span>
                    <span className="setup-step__why">{content.why}</span>
                  </span>
                  <span className={`orx-pill ${step.state === "done" ? "orx-pill--sync" : step.state === "current" ? "orx-pill--review" : "orx-pill--neutral"}`}>
                    {STATE_LABEL[step.state]}
                  </span>
                </summary>
                <div className="setup-step__body">
                  {content.body}
                  {!step.detectable && step.state !== "done" ? (
                    <p className="caption m-0 text-muted">Orchestratr can&apos;t see your computer, so this turns Done once a task is claimed.</p>
                  ) : null}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
