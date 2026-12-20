# Decisions

Choices the spec left open, one line of reasoning each. Newest at the bottom.

## M0

- **The master prompt stays out of git.** The owner asked to keep it local; `.gitignore` excludes it and the design-system zip.
- **`project_id` on claim-scoped tables** (`claims`, `leases`, `sync_reports`, `contract_changes`, `merge_queue`). RLS and realtime filters need it, and composite foreign keys `(project_id, claim_id)` stop rows from pointing across projects.
- **`tasks.number` and `projects.next_task_number`.** Branch names need a short human id (`orx/42-bomb-timer`); UUIDs are too long.
- **`invites.revoked_at` and `invites.created_by`.** Owners need to turn off a leaked link without deleting its history.
- **Invite tokens are hashed in the database with `sha256()`.** `accept_invite` takes the raw token and hashes it itself, so a leaked hash alone cannot be redeemed. `packages/core` hashes the same way when creating the row.
- **Project creation and invite acceptance are `security definer` RPCs.** Each touches several tables atomically, and there are no insert policies on `projects` or `memberships`, so these RPCs are the only way in.
- **Phases and areas are edited by owners; tasks by builders and owners.** Phases and areas shape the whole project; tasks are day-to-day work.
- **The merge queue and releases have no client write policies.** The M3 worker writes them with the service role.
- **Explicit grants** to `authenticated` and none to `anon` (except `get_invite_preview`), instead of relying on platform defaults.
- **Tailwind 4 uses `@theme inline reference`** with every default namespace cleared, so utilities resolve only to design-system tokens and no theme variables are emitted.
- **Fonts load through `next/font`** (self-hosted Geist and Geist Mono) instead of the design system's Google Fonts `@import`; the token stacks are re-pointed at the `next/font` variables.
- **Theme is a cookie** (`orx-theme`) read on the server, so the page never flashes the wrong theme.
- **Database tests use PGlite** with a stub `auth` schema, so migrations and RLS run in CI without Docker.
- **Supabase config is `config.jsonc`**, the format the current CLI writes.
- **Board, Timeline, Versions and People show in the rail but are disabled** until their milestones. The design system says disabled actions stay visible with a reason.
- **Overall progress counts only phase-assigned tasks**, per the spec's weighted-average rule. Tasks without a phase still appear in the task totals.
- **Events are written only by the database** (RPCs, triggers) or the service role. Clients cannot insert them, so nobody can fake a "merged" line in the feed. M1+ state changes log their events through triggers.
- **A project always keeps one owner.** A trigger blocks removing or demoting the last owner. Deleting the whole project still works. Side effect: an account that is the sole owner of a project can't be deleted until ownership moves.
- **Column-level update grants:** people can change only their `display_name`, never their `github_login`. Memberships can change only `role`.
- **Sign-out checks the `Origin` header** so another site can't sign people out with a hidden form.

## Distribution

- **Friends download one app, and nobody needs Docker.** The backend is a hosted Supabase project plus the dashboard on Vercel. The person hosting sets that up once. Friends get a desktop app (Tauri shell over the dashboard, bundling the `orx` CLI and MCP server) in M4. This replaces the spec's "skip native for v1", because the owner wants a download-and-run experience.
- **Local development uses the hosted Supabase project**, not `supabase start`. `supabase db push` works without Docker.

## M1

- **Live updates use Supabase Realtime `postgres_changes` plus `router.refresh()`**, debounced 250 ms. Each view re-renders from the server with the same RLS-checked queries, instead of patching client caches table by table.
- **Pure view-model builders** (`apps/web/lib/views.ts`) turn raw rows into what each screen shows. The real loader and the development-only previews at `/dev/p/<slug>` share them. The previews render fixtures with no backend, so the UI can be checked without signing in, and they return 404 outside `next dev`.
- **Events come from triggers**: task created or moved, claim started or released, phase completed. That way the board, the CLI and the worker all log the same way.
- **Task numbers are assigned by a trigger** from `projects.next_task_number` and can't be changed afterwards. Clients can't pick or spoof them.
- **Board columns shrink to fit** (`minmax(0, 272px)`) instead of being fixed at 272px. Five fixed columns would scroll sideways on a 1440px laptop.
- **Done sorts by most recently moved** and shows 10 until "Show all". Other columns use a float `order`, with new positions halfway between neighbours.
- **Keyboard moves read keys on `window` while moving**, because the card remounts when it changes column and must not drop keystrokes.
- **The header sync pill is the worst state across active claims.** A claim with no sync report yet counts as In sync; one with no heartbeat for 24 hours counts as Stale. A queued claim shows its queue position.

## M2

- **Claiming is one `claim_task` RPC** that locks the task row, checks exclusive areas, inserts the claim and its lease, and moves the card, all in one transaction. Two agents racing for a task can't both win: the partial unique index is the final word, and the loser gets "taken" with the holder's name and a suggested free task.
- **A lease defaults to the task's area globs.** `declare_files` widens it. Overlap means two active leases share a glob region (literal prefixes compared conservatively, so `src/Round/**` overlaps `src/Round/Timer.lua`).
- **Two kinds of overlap.** A *lease overlap* is declared intent (two people in the same area) and is known the moment the second claim lands. A *file overlap* or *conflict* comes from git: `orx sync` dry-runs `git merge-tree --write-tree` against `main` and against every active branch that changed the same files. The 5-second gate rests on lease overlaps, which need no push.
- **Warnings reach agents two ways.** The MCP server watches the project over Supabase Realtime. Each new overlap is sent at once as an MCP logging notification and also queued, then prepended to the next tool result in case the client hides notifications. The Claude Code pre-edit hook passes queued warnings on too. Each overlap warns once per claim; it warns again only if it goes away and comes back.
- **Task worktrees live in `.orx/worktrees/<n>-<slug>`** inside the clone, which `orx init` adds to `.gitignore`. Keeping them next to the repo makes them easy to find, and agents whose sandbox is the project folder can still reach them.
- **Local state lives in the git common dir** (`.git/orx/state.json`), so every worktree, the MCP server and the hooks share it, and none of it is committed. `.orx/project.json` (project id, server URL, publishable key) is committed, so a teammate's `orx` finds the project without setup.
- **Sync never resolves anything.** It rebases only a clean worktree, aborts a rebase that conflicts, and reports the conflict hunks (two lines of context, at most 4,000 characters per file) for the agent to fix on its branch.
- **Branches are pushed on claim and on every sync** (`--force-with-lease`), because teammates' dry-runs can only see what is on the remote.
- **`orx done` = final sync, push, `request_merge`.** It refuses uncommitted changes, conflicts, and branches with no commits. Opening the GitHub PR and the actual merge belong to the M3 worker.
- **The pre-commit hook refuses commits on `main`** (with an `ORX_ALLOW_MAIN_COMMIT=1` escape) and warns about staged files outside the lease. **The pre-push hook reports but never blocks**: pushing is how teammates see your work. An existing hook that `orx` didn't write is left alone and `orx init` says how to chain it.
- **The Claude Code hook advises, never denies.** It returns `additionalContext` and leaves the permission decision to Claude Code. It reads only local state, so it adds no network round trip to each edit.
- **Agent attribution comes from the MCP client's `initialize` name** (`claude-code`, `codex-mcp-client`, `cursor-vscode`, ...). `orx mcp --agent <name>` overrides it, and the CLI itself records `human`.
- **CLI sign-in is GitHub OAuth through Supabase with PKCE** and a one-shot callback on `http://127.0.0.1:47615/callback`. The port is fixed so it can sit in Supabase's redirect allow-list. The session is stored in `~/.config/orchestratr/session-<host>.json` with mode 600 and is never printed.
- **`orx` ships as one esbuild bundle** (`dist/orx.js`, about 2 MB). It needs Node 22+, whose built-in WebSocket Supabase Realtime uses, so the M4 desktop app can carry it as a single file.
- **CLI tests run against PGlite and real git**: a bare origin, two clones, two people with separate state. The same migrations as production; realtime is simulated by an in-process emitter.
- **Branch names are restricted to `orx/<lowercase name>`** by `claim_task`, and the CLI skips any other name it sees. Teammates' branch names go into each other's git commands, so they must never look like options or odd refs.
