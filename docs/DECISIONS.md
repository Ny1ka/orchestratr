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
