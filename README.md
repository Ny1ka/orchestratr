<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/brand/orchestratr-lockup-on-dark.svg">
    <img src="apps/web/public/brand/orchestratr-lockup-on-light.svg" alt="Orchestratr" width="300">
  </picture>
</p>

<p align="center">
  <b>Everyone builds at once. Main stays clean.</b><br>
  A shared dashboard and merge queue for teams where each person works with their own AI coding agent.
</p>

<p align="center">
  <a href="https://github.com/Ny1ka/orchestratr/releases/latest/download/Orchestratr-mac.dmg"><img src="docs/readme/download-mac.svg" alt="Download Orchestratr for Mac" height="48"></a>
  &nbsp;
  <a href="https://github.com/Ny1ka/orchestratr/releases/latest/download/Orchestratr-windows-setup.exe"><img src="docs/readme/download-windows.svg" alt="Download Orchestratr for Windows" height="48"></a>
  <br>
  <sub>Free · Apple silicon and Intel Macs · 64-bit Windows · Linux on the <a href="https://github.com/Ny1ka/orchestratr/releases/latest">releases page</a> · not code-signed yet, see <a href="#the-desktop-app">first launch</a></sub>
</p>

Orchestratr is a coordination layer for software projects where several people build at once, each with their own AI coding agent (Claude Code, Codex, Cursor or anything else that speaks MCP). It does two things:

1. **It shows the project.** What version it is, how far along, who is working on what, and whether anything is at risk.
2. **It keeps parallel work from colliding.** Task claims, file-area leases, one branch and worktree per task, continuous dry-run merges, and a merge queue.

![Project home: overall progress with merges per day, the merge queue, open overlaps, phases, work in motion and recent activity](docs/screenshots/home.png)

## Getting your team on it

Orchestratr is one desktop app. There is no website: the app carries the whole dashboard, and everyone's copy talks to the same Supabase backend. A setup guide inside the app walks each person through the rest and ticks steps off as it sees them happen.

| Who | Steps |
| --- | --- |
| **The project owner** | Install the app and sign in with GitHub → connect GitHub and choose which repositories Orchestratr can see → name the project, pick its repository and a template → import the spec into the board → look over the board and the invites → (optional) connect Claude Code |
| **A teammate** | Install the app → open the invite link, or paste the invite code under **Join a project** → look over the board → (optional) open the repository in GitHub Desktop and connect Claude Code |
| **A viewer** | Install the app and join: they follow along in it |

An invite is a message to send however you like. It has the download link, an `orchestratr://join/…` link that opens the app on the join screen, and a code to paste in the app instead.

Nobody needs a terminal. When a project is created, Orchestratr links the repository and commits its setup files to it (agent rules in `CLAUDE.md` and `AGENTS.md`, `.mcp.json`, `.codex/config.toml`, a Claude Code hook, `.orx/project.json`, and on Roblox projects the starter files) in one commit, through the GitHub App. Signing in to the app signs this computer's `orx` in too, and `orx` adds its git hooks the first time an agent runs it in the repository.

The guide opens by itself after you create a project or accept an invite. The home page shows a **Finish setting up** card until it's done, and the guide stays in the project menu after that. Steps turn green on their own: GitHub connected, the board opened, the invites opened. Nobody has to invite anyone or add a task, since a project can be one person working from a spec. Connecting a coding agent and getting the code are optional steps: they explain how, and turn green once this computer's agents are signed in or you claim a task.

### Building the board from a spec

Nobody types tickets in. The board comes from the spec you're building to (a master prompt, PRD or roadmap in Markdown), the way a calendar app imports an `.ics` file:

1. **Find it.** Orchestratr looks through the connected repository for Markdown that reads like a spec (`*master prompt*.md`, `SPEC.md`, `PRD.md`, `ROADMAP.md`, `docs/plan.md`…; never the README, changelog or agent rules). If there's only a README, upload your `.md` file or paste it.
2. **Preview it.** The quick reading needs no model. Phases come from a roadmap: phase or milestone headings, a table of stages (its "done when" column becomes a "Done when: …" task), or bold "Milestone 1:" labels; with none of those, each top-level section is a phase. Tasks come from everything that describes work, wherever it sits: lists (sub-bullets become the description), checklists, tables (a catalog row like a car or a character becomes "Car: Comet"; a test table becomes "Test: …"), bold-labelled paragraphs, sections that are only prose, and open decisions ("Decide: …"). Each task goes to the phase whose words it shares, and catalog entries go where the plan names them. Vision, rules, notes, "never do X" lists and quotes are context, not tasks. Ticked boxes, ✅ and ~~struck-out~~ items are Done; 🚧 is In progress; the first unfinished phase's tasks are Ready.
3. **Compare it with the code** (optional, in the desktop app). A spec can't say what's already built, so **Compare with the code** runs your own Claude Code or Codex in the project's folder, read-only (it can read and search files and look at git history, nothing else), for a few minutes. It marks each task Done, In review, Ready or Backlog with the files that show it, rewords and adds tasks where the code shows more, and keeps the spec's phases. The folder is found from the repository's git remote and remembered; you can pick another. Without an agent, the panel gives you the prompt to paste instead.
4. **Import it.** New phases and tasks are added; tasks already on the board match by name and only move forward (Ready → Done, never back), and claimed tasks are left alone. Nothing is deleted except the template's empty starter phases the first time. Phase statuses and progress follow. Import again whenever the spec changes (Settings → Spec): it only adds what's new.
5. **Read it again.** When Orchestratr gets better at reading specs (or after comparing with the code), **Read it again** in Settings → Spec reads the stored spec afresh and replaces the earlier reading instead of adding to it: tasks from earlier imports move to the phases the new reading puts them in, untouched ones (Backlog or Ready, unassigned, never claimed) that it no longer has are removed, and earlier phases left empty go. Tasks you made by hand, and anything someone has worked on, are never removed. The preview says exactly what moves and what goes, and the option is a checkbox you can turn off.

Agents can also do this through MCP: *"Use orchestratr's get_spec to read this project's spec, compare it with the code, and send every phase and task with import_plan, marking what's already built as done."*

### Connecting Claude Code

The repository already has Orchestratr's settings (`.mcp.json`), so opening Claude Code in the project folder asks once to use the `orchestratr` server (or run `claude mcp add orchestratr -- orx mcp`). Then *"Check orchestratr for tasks, claim the next ready one and start on it"* is enough: it reads the board, claims a task, works on the task's own branch and hands it to the merge queue. Codex reads `.codex/config.toml` the same way.

| Owner's guide | A teammate's guide (light theme) |
| --- | --- |
| ![Setup guide for the owner: seven steps, the current one open with orx login](docs/screenshots/setup.png) | ![Setup guide for a teammate: set up your computer, get the repository, start the first task](docs/screenshots/setup-teammate.png) |

## How it works

```mermaid
flowchart LR
  subgraph You["Each person's machine"]
    Agent["Claude Code / Codex / Cursor"] -->|MCP| ORX["orx<br/>claims, leases, sync, hooks"]
    ORX -->|git| WT["one worktree + branch per task"]
  end
  subgraph App["Each person's desktop app"]
    Dash["Dashboard<br/>home, board, timeline, versions, people"]
  end
  ORX <-->|HTTPS + realtime| Server["Supabase<br/>tasks, claims, leases, events,<br/>GitHub functions"]
  Dash <-->|HTTPS + realtime| Server
  Server <--> Queue["Merge queue worker"] <--> GH["GitHub App<br/>PRs, checks, tags"]
  GH -->|webhooks| Server
```

A day with Orchestratr looks like this:

1. **Plan on the dashboard.** The project has phases (Prototype → Core gameplay → Polish → Launch) and tasks on a board. Each task belongs to file areas such as `Shared` (`src/ReplicatedStorage/Shared/**`).
2. **Your agent claims a task.** It calls `claim_task 42`. Orchestratr records the claim atomically, opens a lease on the task's areas, and creates a git worktree on its own branch, `orx/42-bomb-timer`. If someone else already has the task, the agent hears who, and gets a free task suggested instead.
3. **Everyone is told about overlaps right away.** If a teammate's agent claims work in the same area, both agents get a warning within seconds, and the dashboard turns that work amber:
   ```text
   ⚠ Overlap with Nia in Shared: they are working on "Bomb plant and defuse timer"
     (orx/42-bomb-timer) while you work on "Weapon recoil patterns". Coordinate
     before changing shared files there.
   ```
4. **Sync keeps branches honest.** `check_conflicts` (or `orx sync`) fetches, rebases onto `main` when the worktree is clean, and dry-runs a merge against `main` and every teammate branch that touched the same files. The result is **In sync**, **Overlap** (same files, no textual conflict) or **Conflict**, with the exact files and conflict hunks. Nothing is ever resolved silently; the agent fixes conflicts on its own branch.
5. **Shared interfaces are announced.** When an agent changes a RemoteEvent name, a module's exports or a schema, it calls `record_contract_change`. On Roblox projects `orx sync` also spots renamed RemoteEvents and RemoteFunctions and changed exports from modules in `Shared` by itself. Every other agent sees the change on its next check-in.
6. **Finish through the queue.** `request_merge` (or `orx done`) runs a final check, pushes, and queues the task. The card moves to In review. The merge queue worker brings the branch up to date with `main`, opens a pull request, waits for every check, and squash-merges it as `#42 Bomb plant and defuse timer (#61)`. Everyone else's agent hears "main moved" with what it means for their own task. If the merge conflicts or a check fails, the task bounces back to its owner with the files, the hunks and the other task that caused it.
7. **Tag a release.** Push a tag like `v0.5.0` on `main` and it shows on Versions with a changelog built from the tasks merged since the last tag.

Guard rails catch what agents forget. GitHub branch protection refuses pushes to `main`, a git hook refuses commits there, and another hook tells Claude Code before it edits a file outside its lease or outside its task worktree.

## Screens

The interface follows the Orchestratr design system: near-black and gray with one lime signal color, one glowing spotlight panel per screen, big light numbers, and status always written as a word ("In sync", "Overlap", "Conflict"), never shown by color alone. Everything is set in Geist Mono. Dark is the default and light is a full equal (account menu, top right).

### Project home

A top bar with the project's views as pill tabs (Home, Board, Timeline, Versions, People), the collaborators who are online, and Invite. Below it is the project's type, team and start date, its name, the current version and the worst sync state across all active work.

- **Overall progress** is the spotlight. It is a weighted average of phase progress: a task counts 0 in Backlog or Ready, 0.5 In progress, 0.8 In review and 1 Done. Beside it is how many tasks finished this week.
- **Merges per day** covers the last 2, 8 or 26 weeks. White bars are days a version was tagged. Hover a bar, or tab to the chart and use the arrow keys, to see the exact count, the date and the change from the day before.
- **Merge queue** shows the task being merged now, its branch and owner, how far it is through Rebase, Checks and Merge, and how many wait behind it. If a merge bounces, the card says who it went back to.
- **Open overlaps** counts the pairs of people working on the same files, and says where.
- **Phases** fill as tasks move. The current phase is the only tinted card.
- **In motion** and **Recent activity** list who is working on what, with which agent (`CC` Claude Code, `CX` Codex), and what just happened. Everything updates live.

| Merges per day, one bar selected | Light theme |
| --- | --- |
| ![The spotlight chart with a tooltip: 1 merge, Mon Dec 7, down 3 from the day before](docs/screenshots/chart-tooltip.png) | ![Project home in the light theme](docs/screenshots/home-light.png) |

### Board

Backlog · Ready · In progress · In review · Done, filtered by phase. Cards show the title, the file area, the branch, the agent and the sync state. Drag cards to move them, or use only the keyboard: arrows move focus, Enter opens a card, M moves it. Cards move by themselves when an agent claims a task or asks to merge.

![Board with five columns; claimed cards show branch, agent and sync state](docs/screenshots/board.png)

### Task drawer

Opening a card shows its details, and for a claimed task the claim itself: who, which agent, how long, the branch, and any files that overlap or conflict. Builders edit the title, status, phase, assignee, file areas and description here.

![Task drawer with title, status, phase, assignee, file areas and description](docs/screenshots/task-drawer.png)

### Timeline

Phases, releases and merges on one horizontal axis, drawn to scale, with today marked. The current phase is the only lime bar. Hover or tab to a release to read its changelog, or to a merge to see the task and who landed it.

![Timeline: phases to scale, release markers, merges and today](docs/screenshots/timeline.png)

### Versions

Every version tag, newest first, with its date, a changelog built from the titles of merged tasks, and a diff summary (files changed, tasks included). Only the current version is lime.

![Versions: tags newest first with changelogs and diff summaries](docs/screenshots/versions.png)

### People

Each collaborator with their role, whether they're live, the task they hold (with its branch, agent and sync or queue state), how many tasks they finished this week, and which agents they use.

![People: one card per collaborator with role, current claim, tasks done this week and agents](docs/screenshots/people.png)

### Settings

Owners connect GitHub (install the Orchestratr GitHub App and see whether branch protection is on) and shape the project. Phases can be renamed, reordered, given target dates and weighted; the share column shows each phase's share of overall progress. File areas are sets of paths, and an exclusive area lets only one claim in at a time. **New Studio asset** adds an exclusive `Assets/<Name>` area for one exported model. On a live project, Settings also holds the project details (name, default branch), a way to connect a different repository, and invite links with a role and an expiry (1, 7 or 30 days, or never). An owner can extend an invite, make it never expire, or reopen an expired one. Expiry is only for the link: people who join stay until they leave or are removed. Settings and the setup guide live in the project menu, next to the project's name.

**Collaborators** can use a repository someone else owns. GitHub only lets a repository's owner install the App, so a collaborator copies a short message from the repository picker and sends it to the owner (who doesn't need an Orchestratr account). Once it's installed, **Find repositories shared with me** lists every repository the collaborator can push to. Orchestratr checks their write access again, with GitHub, before it commits anything, and leaves branch protection to the repository's admins.

**Leaving and deleting.** Anyone can leave a project from its Settings (the last owner first hands ownership to someone else). An owner can ask to delete a project by typing its name: every other owner has to approve, builders can agree or keep it, and a builder who doesn't answer in 7 days counts as agreeing. One "Keep the project" calls it off, and while the team decides, a notice sits on every page and new claims are paused. A deleted project stays in the trash for 30 days, where owners can restore it from their account **Settings** (in the menu under their avatar, with the theme, GitHub connections, coding-agent sign-in and their projects). The GitHub repository is never touched.

![Settings: GitHub connection, phase editor and file areas](docs/screenshots/settings.png)

### Sign in

GitHub only. **Continue with GitHub in your browser** opens your default browser, so your passkey and saved GitHub login work; the app signs itself in once you finish there. Invite links open a join page that shows the project and role before you accept.

![Sign-in page with Continue with GitHub](docs/screenshots/sign-in.png)

## Features

**Dashboard**
- Home, board, timeline, versions, people, settings and a setup guide, live over Supabase Realtime, all inside the desktop app.
- Roles: owners shape the project, builders work on tasks, viewers can only look. Row-level security enforces this in the database, not just in the UI.
- Invite by link (`/join/<token>`). Tokens are stored only as hashes and can expire, run out of uses or be revoked.

**Coordination**, five layers, cheapest first:

| Layer | What it does |
| --- | --- |
| Task claims | One person per task, claimed atomically; a taken task names its holder and suggests a free one |
| File-area leases | Each claim declares the paths it expects to touch; overlaps warn both sides and the dashboard. Exclusive areas (like Studio assets) allow one claim at a time, and overlapping exclusive areas lock each other |
| Isolated branches | One `orx/<n>-<slug>` branch and worktree per claim; a hook refuses commits on `main`, and GitHub branch protection refuses pushes |
| Continuous sync | Fetch, rebase, and `git merge-tree` dry runs against `main` and overlapping branches; reports In sync, Overlap or Conflict with the hunks |
| Merge queue | One merge at a time: bring up to date with `main`, run checks, merge, tell everyone else to resync; conflicts bounce back with the hunks and the other task's intent |

**Merging and releases** (the GitHub App and the worker):
- One merge at a time per project. Branches are brought up to date by merging `main` into them, never rewritten, and merged with the head commit pinned so nothing unchecked lands.
- Bounces explain themselves: conflicting files and hunks, the other tasks that touched those files, failed checks.
- Version tags become releases with generated changelogs. A pull request merged by hand still closes its task.

**For agents**: an MCP server (`orx mcp`) with `get_project_context`, `get_spec`, `import_plan`, `list_tasks`, `claim_task`, `release_task`, `update_task`, `declare_files`, `check_conflicts`, `record_contract_change`, `request_merge` and `log_progress`. Work is attributed to the agent from its MCP client name. The setup commit puts the rules every agent should follow into `CLAUDE.md` and `AGENTS.md`.

## The Roblox template

A project made from the Roblox template starts with phases (Prototype, Core gameplay, Polish, Launch) and file areas that match a Rojo layout: Server, Client, Shared, UI, and an exclusive Assets area. The setup commit (or `orx init`) adds the starter files, and never over anything that already exists:

- `default.project.json` for Rojo, mapping `src/` into ReplicatedStorage.Shared, ServerScriptService, StarterGui and StarterPlayerScripts. Every mapped folder holds a real script.
- `rokit.toml` pinning Rojo 7.8.1, Wally 0.3.2, Selene 0.33.0 and StyLua 2.7.0. `wally.toml`, `selene.toml`, `stylua.toml` and `.github/workflows/checks.yml` run `selene src` and `stylua --check src`, so the merge queue only lands code that passes.
- `src/ReplicatedStorage/Shared/Remotes.luau`, where every RemoteEvent and RemoteFunction is created. Renaming one there is a contract change that every other agent hears about.
- `ROBLOX.md`, covering Packages, Studio assets as `.rbxm` files under `assets/`, and why scripts belong in `src/` rather than Team Create. The dashboard shows a one-time notice about Team Create too.

These files have been through the real pinned tools: `rokit install` installs all four, Selene and StyLua pass and fail where they should, Rojo builds and serves the place, and the Packages and assets steps in `ROBLOX.md` work as written.

Other kinds of project use the Blank template. It writes no starter files, and the merge queue waits on whatever checks the repository runs, or merges once none have shown up after 20 seconds.

Studio work that can't merge as text goes in exclusive asset areas. Add `Assets/Map` in Settings, export the model to `assets/Map.rbxm`, and only one person can hold it at a time.

## The desktop app

`apps/desktop` is an Electron app. It carries the dashboard (`apps/web`, built as a self-contained Next.js server) and runs it on `127.0.0.1:47616`, reachable only from the same computer, in its own window. It bundles its own Node, so friends install nothing else. On first launch it writes an `orx` launcher to `~/.local/bin` (macOS, Linux) or `%LOCALAPPDATA%\Orchestratr\bin` (Windows), pointed at your Supabase project, and asks before adding that folder to the PATH. **File > Install the orx command…** does it again. The window shows only the dashboard; GitHub sign-in and every other link open in your browser. `orchestratr://` links (invites, and coming back from connecting GitHub) open the app. A few seconds after it opens, the app checks for a newer release and offers to update; **Orchestratr > Check for Updates…** (macOS) or **Help > Check for Updates…** (Windows, Linux) checks on demand. Updating downloads the new version, checks it against the release's SHA-512, installs it and restarts. On macOS the app replaces itself in place, so keep it in Applications.

To publish it for your friends:

1. Set up the backend once (next section).
2. In the GitHub repository's Settings > Secrets and variables > Actions > Variables, set `ORX_SUPABASE_URL` and `ORX_SUPABASE_PUBLISHABLE_KEY`. These are public values.
3. Set the new version in `apps/desktop/package.json` and commit it, then push a matching tag such as `desktop-v0.1.2` (the workflow refuses a tag that doesn't match). The **Desktop app** workflow builds the downloads and publishes them as a GitHub release: `Orchestratr-mac.dmg` (one universal build for Apple silicon and Intel), `Orchestratr-mac.zip`, `Orchestratr-windows-setup.exe` and `Orchestratr-linux.AppImage`. The names never change, so the buttons at the top of this README, and the link in every invite, always fetch the newest release. The release also carries `latest-mac.yml`, `latest.yml` and `latest-linux.yml`, which is how installed copies learn about it.

The builds aren't code-signed yet, so macOS asks people to right-click > Open the first time, and Windows SmartScreen asks them to choose "Run anyway". To build locally: `pnpm --filter orchestratr build`, then `pnpm --filter @orchestratr/desktop dist:mac` (or `dist:win`, `dist:linux`), with `ORX_SUPABASE_URL` and `ORX_SUPABASE_PUBLISHABLE_KEY` in the environment.

## Status

| Milestone | Scope | State |
| --- | --- | --- |
| M0 Foundations | Monorepo, design tokens, GitHub sign-in, projects and invites, data model | Done |
| M1 Dashboard | Home, board with drag and keyboard moves, phase editing, progress math, live updates | Done |
| M2 Coordination | `orx` CLI and MCP server, claims, leases, worktrees, sync, hooks | Done |
| M3 Merging | GitHub App, webhooks, branch protection, merge queue worker, releases, Timeline and Versions | Done |
| M4 Roblox + ship | Roblox template (Rojo, Wally, Selene, StyLua), automatic contracts, Studio asset areas, People view, setup guide, desktop app, two-person end-to-end test | Done |

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The dashboard (Next.js), shipped inside the desktop app |
| `apps/worker` | Merge queue worker: GitHub PRs, checks, merges, branch protection, webhooks, releases |
| `apps/desktop` | Electron desktop app: runs the dashboard in its own window, and installs the `orx` command |
| `packages/cli` | `orx` CLI and MCP server |
| `packages/core` | Domain logic shared by every app: types, progress math, globs, sync classification, templates, contracts, setup steps |
| `packages/ui` | Design-system tokens, component CSS and React primitives. The only source of visual values |
| `supabase` | The backend: migrations, the `github-link` and `github-webhook` Edge Functions, seed data, config and tests |
| `docs` | Decisions, the design-system reference and screenshots |

## Set up the backend (no Docker)

The backend is one hosted Supabase project, so nobody needs Docker or a web host. Only the person publishing the app does this, once. Everyone else just downloads the app.

1. `pnpm install`
2. Create a free project at supabase.com. Create a GitHub OAuth app (GitHub Settings > Developer settings > OAuth Apps) whose callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`, and enable GitHub under Authentication > Sign In / Providers with its client ID and secret.
3. `npx supabase login`, then `npx supabase link --project-ref <project-ref>`.
4. Create the tables: `npx supabase db push --remote`.
5. Point sign-in at the app: set Authentication > URL Configuration > Site URL to `http://127.0.0.1:47616`, and add `http://127.0.0.1:47616/**` (the app) and `http://127.0.0.1:47615/callback` (`orx login`) to the redirect URLs.
6. Deploy the GitHub functions: `npx supabase functions deploy github-link github-webhook --use-api --no-verify-jwt`. Until a GitHub App is set up (below), new projects take a pasted GitHub link and set themselves up with `orx init`.

To work on the dashboard itself, copy `apps/web/.env.example` to `apps/web/.env.local`, fill in the project URL and publishable key, add `http://localhost:3000/**` to the redirect URLs, and run `pnpm dev`. `pnpm --filter @orchestratr/desktop dev` runs the whole app from source. Loading the seed (`npx supabase db push --remote --include-seed`) adds a demo project you can join at `/join/demo-invite-token-for-local-dev-only-000000`; don't seed a project friends use.

### GitHub App and the merge worker

The repository picker, the setup commit, merging, branch protection and releases need a GitHub App; merging and branch protection also need the worker.

1. Create a public GitHub App (Settings > Developer settings > GitHub Apps > New):
   - **Callback URL**: `https://<project-ref>.supabase.co/functions/v1/github-link/callback`. **Setup URL**: `https://<project-ref>.supabase.co/functions/v1/github-link/setup`, with **Redirect on update** ticked. Leave "Request user authorization (OAuth) during installation" off; the function runs that step itself.
   - **Webhook URL**: `https://<project-ref>.supabase.co/functions/v1/github-webhook`, with a random secret.
   - **Repository permissions**: Administration (read and write, for branch protection), Contents (read and write, for the setup commit), Issues (read and write, for the Issues tab and, later, creating issues from a spec), Pull requests (read and write), Workflows (read and write, for the Roblox checks workflow), Checks (read), Commit statuses (read), Metadata (read).
   - **Events**: Push, Pull request, Issues, Milestone, Check suite, Check run, Status. (Installation events are always sent.)
   - Changing an existing App's permissions asks each installation to accept them; until it does, the Issues tab explains what's missing.
2. Generate a client secret and a private key.
3. Give the functions the App's details (they stay on Supabase, never in the app): `npx supabase secrets set GITHUB_APP_SLUG=… GITHUB_APP_ID=… GITHUB_APP_PRIVATE_KEY=… GITHUB_APP_CLIENT_ID=… GITHUB_APP_CLIENT_SECRET=… GITHUB_WEBHOOK_SECRET=…`.
4. Copy `apps/worker/.env.example` to `apps/worker/.env`, fill in `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`, then `pnpm --filter @orchestratr/worker build && pnpm --filter @orchestratr/worker start` on a computer that stays on. It needs Node 22+ and git 2.38+, and keeps one bare mirror per project in `WORKER_DATA_DIR`.
5. People connect GitHub from **New project** (or the setup guide). GitHub opens in their browser; they choose which repositories the App can see, approve with the same GitHub account they sign in to Orchestratr with, and GitHub sends them back to the app. Branch protection is switched on within a minute of connecting, while the worker runs.

`supabase/config.jsonc` mirrors these settings for people who run the optional local Docker stack (`npx supabase start`).

## The `orx` CLI and MCP server

`orx` is how people and their agents take part. The desktop app installs it. To run it from source instead, build it with `pnpm --filter orchestratr build` and put `packages/cli/dist/orx.js` on your `PATH` as `orx` (for example `ln -s "$PWD/packages/cli/dist/orx.js" ~/.local/bin/orx`). From source it needs Node 22+; either way it needs git 2.38+.

```sh
orx login                # once per machine; the desktop app does this when you sign in (from source: add --url <supabase-url> --key <publishable-key>)
orx init blockstrike     # only without the GitHub App: links the repo, writes agent rules, .mcp.json, hooks
orx claim 42             # claims #42 and creates .orx/worktrees/42-bomb-timer on orx/42-bomb-timer
orx sync                 # fetch, rebase if clean, dry-run merges against main and teammates, push
orx done                 # final sync and join the merge queue
```

With the GitHub App, Orchestratr commits these files itself and `orx init` isn't needed. `orx init` commits nothing. It writes `.orx/project.json`, rules blocks in `CLAUDE.md` and `AGENTS.md`, `.mcp.json` (Claude Code), `.codex/config.toml` (Codex), a Claude Code pre-edit hook in `.claude/settings.json`, git `pre-commit` and `pre-push` hooks, and on Roblox projects the starter files. Commit everything except the git hooks so teammates get them too; the pre-commit hook allows exactly these files onto `main`.

Other commands: `orx status`, `orx tasks`, `orx declare <glob>`, `orx progress <note>`, `orx release` and `orx logout`. Run `orx help` for the full list.

## Preview the UI without a backend

`pnpm dev` in `apps/web`, then open http://localhost:3000/dev/p/blockstrike (also `/board`, `/timeline`, `/versions`, `/people`, `/settings` and `/setup`; `/setup?role=builder` shows a teammate's guide and `?step=0` to `5` shows an owner part way through; `/settings?deleting=1` shows a pending deletion), and http://localhost:3000/dev/settings for account settings. These routes render the demo project from fixtures and exist only in development. The screenshots above come from them.

## Checks

```sh
pnpm test        # core, database (PGlite), Edge Function, CLI, worker and desktop tests, including the two-person acceptance run
pnpm typecheck
pnpm build
```

The Roblox starter files also have a test that runs the real Rojo, Selene and StyLua over them. It skips unless all three are on your `PATH`, or in the folder `ORX_ROBLOX_TOOLS_DIR` points at.
