# Orchestratr

A coordination layer for software projects where several people build at once, each with their own AI coding agent (Claude Code, Codex, Cursor or anything else that speaks MCP). It does two things:

1. **It shows the project.** What version it is, how far along, who is working on what, and whether anything is at risk.
2. **It keeps parallel work from colliding.** Task claims, file-area leases, one branch and worktree per task, continuous dry-run merges, and a merge queue.

![Project home: version, overall progress, phases, active work and recent activity](docs/screenshots/home.png)

## How it works

```mermaid
flowchart LR
  subgraph You["Each person's machine"]
    Agent["Claude Code / Codex / Cursor"] -->|MCP| ORX["orx<br/>claims, leases, sync, hooks"]
    ORX -->|git| WT["one worktree + branch per task"]
  end
  ORX <-->|HTTPS + realtime| Server["Orchestratr server<br/>Supabase: tasks, claims, leases, events"]
  Server --> Dash["Dashboard<br/>home, board, settings"]
  Server <--> Queue["Merge queue worker<br/>(M3)"] <--> GH["GitHub"]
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
5. **Shared interfaces are announced.** When an agent changes a RemoteEvent name, a module's exports or a schema, it calls `record_contract_change`. Every other agent sees it on its next check-in.
6. **Finish through the queue.** `request_merge` (or `orx done`) runs a final check, pushes, and queues the task. The card moves to In review, and the server-side merge queue lands it on `main` (M3).

Guard rails catch what agents forget. A git hook refuses commits on `main`, and another hook tells Claude Code before it edits a file outside its lease or outside its task worktree.

## Screens

### Project home

Answers five questions at a glance: what version is this, how far along is it, who's working, what's in motion, and is anything at risk. Overall progress is a weighted average of phase progress. A task counts 0 in Backlog or Ready, 0.5 In progress, 0.8 In review and 1 Done. The sync pill in the header shows the worst state across all active work, always as a word, never as colour alone. Everything updates live.

### Board

Backlog · Ready · In progress · In review · Done. Cards show the title, the file area, the branch, the agent (`CC` Claude Code, `CX` Codex) and the sync state. Drag cards to move them, or use only the keyboard: arrows move focus, Enter opens a card, M moves it. Cards move by themselves when an agent claims a task or asks to merge.

![Board with five columns; claimed cards show branch, agent and sync state](docs/screenshots/board.png)

### Task drawer

Opening a card shows the claim: who, which agent, how long, the branch, and the files that overlap or conflict. Builders can edit the title, status, phase, assignee, file areas and description here.

![Task drawer showing an overlapping claim with the files involved](docs/screenshots/task-drawer.png)

### Settings

Owners manage the project's phases: rename, reorder, set target dates and weights (the share column shows each phase's weight in overall progress), and add or delete phases. On a live project, Settings also holds the project details (name, repo, default branch) and invite links with a role (Owner, Builder or Viewer) and an expiry. The preview below shows the phase editor.

![Settings: phase editor with status, target date, weight and share](docs/screenshots/settings.png)

### Sign in, and the light theme

Sign-in is GitHub only. Invite links open a join page that shows the project and role before you accept. Dark is the default theme; light is a full equal, switched from the rail.

| Sign in | Light theme |
| --- | --- |
| ![Sign-in page with Continue with GitHub](docs/screenshots/sign-in.png) | ![Project home in the light theme](docs/screenshots/home-light.png) |

Timeline and Versions arrive in M3, and People in M4. They show in the rail as disabled until then.

## Features

**Dashboard**
- Project home, board, phase editor and invite links, live over Supabase Realtime.
- Roles: owners shape the project, builders work on tasks, viewers can only look. Row-level security enforces this in the database, not just in the UI.
- Invite by link (`/join/<token>`). Tokens are stored only as hashes and can expire, run out of uses or be revoked.

**Coordination**, five layers, cheapest first:

| Layer | What it does | Status |
| --- | --- | --- |
| Task claims | One person per task, claimed atomically; a taken task names its holder and suggests a free one | Built |
| File-area leases | Each claim declares the globs it expects to touch; overlaps warn both sides and the dashboard; exclusive areas (like Studio assets) allow one claim at a time | Built |
| Isolated branches | One `orx/<n>-<slug>` branch and worktree per claim; commits on `main` are refused by a hook | Built (branch protection on GitHub in M3) |
| Continuous sync | Fetch, rebase, and `git merge-tree` dry-runs against `main` and overlapping branches; reports clean, overlap or conflict with hunks | Built |
| Merge queue | One merge at a time: bring up to date with `main`, run checks, merge, tell everyone else to resync; conflicts bounce back with the hunks and the other task's intent | Queueing built; the GitHub worker in M3 |

**For agents**: an MCP server (`orx mcp`) with `get_project_context`, `list_tasks`, `claim_task`, `release_task`, `update_task`, `declare_files`, `check_conflicts`, `record_contract_change`, `request_merge` and `log_progress`. Work is attributed to the agent from its MCP client name. `orx init` writes the rules every agent should follow into `CLAUDE.md` and `AGENTS.md`.

## Status

| Milestone | Scope | State |
| --- | --- | --- |
| M0 Foundations | Monorepo, design tokens, GitHub sign-in, projects and invites, data model | Done |
| M1 Dashboard | Home, board with drag and keyboard moves, phase editing, progress math, live updates | Done |
| M2 Coordination | `orx` CLI and MCP server, claims, leases, worktrees, sync, hooks | Done |
| M3 Merging | GitHub App, webhooks, branch protection, merge queue worker, releases, Timeline and Versions | In progress |
| M4 Roblox + ship | Roblox template (Rojo, Wally, Selene, StyLua), People view, desktop app, two-person end-to-end test | Planned |

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js dashboard (installable PWA) |
| `apps/worker` | Merge queue worker (M3) |
| `packages/cli` | `orx` CLI and MCP server |
| `packages/core` | Domain logic shared by every app: types, progress math, globs, sync classification, templates |
| `packages/ui` | Design-system tokens, component CSS and React primitives. The only source of visual values |
| `supabase` | Migrations, seed data, local config and database tests |
| `docs` | Decisions, the design-system reference and screenshots |

## Run it (no Docker)

Orchestratr runs against a hosted Supabase project, so nobody needs Docker. Only the person hosting a deployment does this setup, once. Friends will just download the app (see `docs/DECISIONS.md`, "Distribution").

1. `pnpm install`
2. Create a free project at supabase.com. Under Authentication > Providers, enable GitHub using a GitHub OAuth app whose callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`. Under Authentication > URL Configuration, add `http://localhost:3000/**` and `http://127.0.0.1:47615/callback` (for `orx login`) to the redirect URLs.
3. Apply the schema: `npx supabase link --project-ref <project-ref>`, then `npx supabase db push`. Add `--include-seed` to also load the demo project.
4. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the project URL and publishable key (Settings > API).
5. `pnpm dev`, then open http://localhost:3000.

With the seed loaded, sign in and open `/join/demo-invite-token-for-local-dev-only-000000` to join the demo project. Don't seed a production project.

`supabase/config.jsonc` is only for people who choose to run the optional local Docker stack (`npx supabase start`).

## The `orx` CLI and MCP server

`orx` is how people and their agents take part. Build it with `pnpm --filter orchestratr build`, then put `packages/cli/dist/orx.js` on your `PATH` as `orx` (for example `ln -s "$PWD/packages/cli/dist/orx.js" ~/.local/bin/orx`). It needs Node 22+ and git 2.38+. The M4 desktop app will install it for you.

```sh
orx login --url https://<project-ref>.supabase.co --key <publishable-key>   # once per machine
orx init blockstrike     # in your clone: links the repo, writes agent rules, .mcp.json, hooks
orx claim 42             # claims #42 and creates .orx/worktrees/42-bomb-timer on orx/42-bomb-timer
orx sync                 # fetch, rebase if clean, dry-run merges against main and teammates, push
orx done                 # final sync and join the merge queue
```

`orx init` commits nothing. It writes `.orx/project.json`, rules blocks in `CLAUDE.md` and `AGENTS.md`, `.mcp.json` (Claude Code), `.codex/config.toml` (Codex), a Claude Code pre-edit hook in `.claude/settings.json`, and git `pre-commit` and `pre-push` hooks. Commit everything except the git hooks so teammates get them too; the pre-commit hook allows exactly these files onto `main`.

Other commands: `orx status`, `orx tasks`, `orx declare <glob>`, `orx progress <note>`, `orx release` and `orx logout`. Run `orx help` for the full list.

## Preview the UI without a backend

`pnpm dev`, then open http://localhost:3000/dev/p/blockstrike (also `/board` and `/settings`). These routes render the demo project from fixtures and exist only in development. The screenshots above come from them.

## Checks

```sh
pnpm test        # core unit tests, database tests (PGlite), CLI tests (PGlite + real git)
pnpm typecheck
pnpm build
```
