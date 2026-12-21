import Link from "next/link";
import { Check } from "lucide-react";
import type { SetupProgress, SetupRole, SetupStep, SetupStepId } from "@orchestratr/core";
import { ProgressBar } from "@orchestratr/ui";
import { ConnectRepoPanel, RetrySetupButton } from "@/components/github/ConnectRepoPanel";
import { Command } from "@/components/setup/Command";
import { OrxSignInButton } from "@/components/setup/OrxSignInButton";
import { SpecImport } from "@/components/spec/SpecImport";
import { CLAIM_PROMPT, CLAUDE_MCP_ADD, COMPARE_PROMPT } from "@/lib/agent-prompts";
import { type GitHubLinkResult, linkResultMessage, type RepoList } from "@/lib/github-link";
import type { BoardForImport } from "@orchestratr/core";
import type { ImportedSpec, ProjectRow } from "@/lib/types";

export interface SetupGuideProps {
  project: ProjectRow;
  role: SetupRole;
  progress: SetupProgress;
  basePath: string;
  /** The person's repositories, for connecting one (owners, before it's connected). */
  repos: RepoList | null;
  /** Whether this computer's orx command is signed in as this person, and whether the app can sign it in. */
  orx: { signedIn: boolean; canSignIn: boolean };
  /** What came back from GitHub, when the page opened from its redirect. */
  githubResult: GitHubLinkResult | null;
  /** The spec last imported and the board as an import sees it. */
  specState: { spec: ImportedSpec | null; board: BoardForImport };
}

interface StepContent {
  title: string;
  /** One line under the title: why the step matters. */
  why: string;
  body: React.ReactNode;
}

function GitHubStep({ project, role, repos, githubResult }: SetupGuideProps) {
  const connected = project.repo_full_name !== null && project.github_installation_id !== null;
  const message = githubResult && githubResult !== "connected" ? linkResultMessage(githubResult) : null;
  const notice = message ? (
    <p role="status" className={`caption m-0 ${message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
      {message.text}
    </p>
  ) : null;

  if (connected && project.repo_setup_at) {
    return (
      <p className="body m-0 text-muted">
        Connected to <code className="code text-text">{project.repo_full_name}</code>. Orchestratr&rsquo;s agent rules and settings are in it.
      </p>
    );
  }
  if (role !== "owner") return <p className="body m-0 text-muted">The project owner connects the repository.</p>;
  if (connected && project.repo_full_name) {
    return (
      <div className="flex flex-col gap-3">
        <p className="body m-0 text-muted">
          <code className="code text-text">{project.repo_full_name}</code> is linked, but Orchestratr couldn&rsquo;t add its files to it
          {project.repo_setup_note ? `: ${project.repo_setup_note}` : "."}
        </p>
        <RetrySetupButton projectId={project.id} slug={project.slug} repo={project.repo_full_name} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {notice}
      <p className="body m-0 text-muted">Pick the repository {project.name} works in. Orchestratr links it and commits its files in one go.</p>
      {repos ? <ConnectRepoPanel projectId={project.id} slug={project.slug} repos={repos} current={project.repo_full_name} /> : null}
    </div>
  );
}

function stepContent(id: SetupStepId, props: SetupGuideProps): StepContent {
  const { project, basePath } = props;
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
    case "github":
      return {
        title: "Connect your repository",
        why: "Orchestratr links the repository and commits its agent rules to it, so every Claude Code and Codex session follows the same plan.",
        body: <GitHubStep {...props} />,
      };
    case "plan":
      return {
        title: "Bring in your spec",
        why: "The board is built from the spec you're working to (a master prompt, PRD or roadmap), so nobody types tasks in by hand.",
        body: (
          <div className="flex flex-col gap-4">
            <SpecImport
              projectId={project.id}
              slug={project.slug}
              basePath={basePath}
              repo={props.role === "owner" && project.repo_setup_at ? project.repo_full_name : null}
              canImport={props.role !== "viewer"}
              spec={props.specState.spec}
              board={props.specState.board}
            />
            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <p className="caption m-0 text-muted">Then look over the phases and tasks. This step is done once you&rsquo;ve opened the board.</p>
              <Link href={`${basePath}/board`} className="orx-btn orx-btn--primary self-start">
                Open the board
              </Link>
            </div>
          </div>
        ),
      };
    case "team":
      return {
        title: "See how to invite people",
        why: "Working alone is fine. When someone joins, they see the same board and their agents warn yours about overlaps.",
        body: (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">
              An invite makes a message to send: the download link, a link that opens Orchestratr, and a code to paste under Join a project. Builders claim tasks;
              viewers only watch. You don&rsquo;t have to invite anyone now: this step is done once you&rsquo;ve opened the invites.
            </p>
            <Link href={`${basePath}/settings#invites`} className="orx-btn orx-btn--primary self-start">
              Open invites
            </Link>
          </div>
        ),
      };
    case "board":
      return props.project.repo_full_name
        ? {
            title: "Look over the issues",
            why: "The project's work is its GitHub issues: what's waiting, what's being worked on, what's in review and what's done.",
            body: (
              <div className="flex flex-col gap-3">
                <p className="body m-0 text-muted">See what&rsquo;s ready to pick up and what&rsquo;s already being worked on. This step is done once you&rsquo;ve opened them.</p>
                <Link href={`${basePath}/issues`} className="orx-btn orx-btn--primary self-start">
                  Open the issues
                </Link>
              </div>
            ),
          }
        : {
            title: "Look over the board",
            why: "It's built from the project's spec: every phase, and every task with where it stands.",
            body: (
              <div className="flex flex-col gap-3">
                <p className="body m-0 text-muted">See what&rsquo;s ready to pick up and what&rsquo;s already being worked on. This step is done once you&rsquo;ve opened it.</p>
                <Link href={`${basePath}/board`} className="orx-btn orx-btn--primary self-start">
                  Open the board
                </Link>
              </div>
            ),
          };
    case "clone":
      return {
        title: "Get the code",
        why: "Orchestratr is already set up in the repository. You only need a copy of it on this computer.",
        body: project.repo_full_name ? (
          <div className="flex flex-col gap-3">
            <p className="body m-0 text-muted">
              Open <code className="code text-text">{project.repo_full_name}</code> in GitHub Desktop and choose where to keep it. Already have it? Skip this.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a href={`x-github-client://openRepo/https://github.com/${project.repo_full_name}`} className="orx-btn orx-btn--primary">
                Open in GitHub Desktop
              </a>
              <a href="https://desktop.github.com/" target="_blank" rel="noreferrer" className="caption text-muted">
                Get GitHub Desktop
              </a>
            </div>
            <details className="caption text-muted">
              <summary className="cursor-pointer">Use git instead</summary>
              <Command value={`git clone https://github.com/${project.repo_full_name}.git`} />
            </details>
          </div>
        ) : (
          <p className="body m-0 text-muted">The project owner hasn&rsquo;t connected a repository yet. This step opens up once they do.</p>
        ),
      };
    case "agents":
      return {
        title: "Connect Claude Code",
        why: "Optional. Once it's connected, telling Claude to check Orchestratr for tasks is enough: it picks one, claims it and works on its own branch.",
        body: <AgentsStep {...props} />,
      };
  }
}

function AgentsStep({ project, orx }: SetupGuideProps) {
  return (
    <ol className="setup-list">
      <li>
        <span>{orx.signedIn ? "Claude Code and Codex on this computer are signed in as you." : "Sign in your coding agents on this computer. Your browser opens and comes straight back."}</span>
        {orx.signedIn ? null : orx.canSignIn ? <OrxSignInButton /> : <Command value="orx login" />}
      </li>
      <li>
        <span>
          Open Claude Code in {project.name}&rsquo;s folder. The repository already has Orchestratr&rsquo;s settings (<code className="code">.mcp.json</code>), so Claude Code
          asks once to use the <code className="code">orchestratr</code> server: allow it. If it doesn&rsquo;t ask, add the server yourself:
        </span>
        <Command value={CLAUDE_MCP_ADD} />
      </li>
      <li>
        <span>Ask it for work. It reads the board, claims the best ready task, works on the task&rsquo;s own branch and hands it to the merge queue when it&rsquo;s done.</span>
        <Command value={CLAIM_PROMPT} prose />
      </li>
      <li>
        <span>It can also check the spec against the code and update the board to match:</span>
        <Command value={COMPARE_PROMPT} prose />
      </li>
      <li>
        <span className="caption text-muted">Codex works the same way: the repository has its settings too (.codex/config.toml).</span>
      </li>
    </ol>
  );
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
          Viewers follow along in the app: the board, the timeline and every release. Ask the owner for the builder role to claim tasks.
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
            The steps you need are done. The <Link href={props.basePath}>project home</Link> shows the work as it moves; this guide stays here for later.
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
                    {step.optional && step.state !== "done" ? "Optional" : STATE_LABEL[step.state]}
                  </span>
                </summary>
                <div className="setup-step__body">
                  {content.body}
                  {!step.detectable && step.state !== "done" ? (
                    <p className="caption m-0 text-muted">Orchestratr can&apos;t see your computer, so this turns Done once you claim a task. Skip it if you already have the code.</p>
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
