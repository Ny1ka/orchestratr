# Orchestratr

A coordination layer for software projects where several people build with their own AI coding agents at once. It does two things: it shows the project (version, phases, progress, who is working on what), and it keeps parallel work from colliding (claims, file-area leases, isolated branches, continuous sync, a merge queue).

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js dashboard (installable PWA) |
| `apps/worker` | Merge queue worker (M3) |
| `packages/cli` | `orx` CLI and MCP server (M2) |
| `packages/core` | Domain logic shared by every app: types, progress math, invite tokens, templates |
| `packages/ui` | Design-system tokens, component CSS and React primitives. The only source of visual values |
| `supabase` | Migrations, seed data, local config and database tests |
| `docs` | Decisions and the design-system reference |

## Run it (no Docker)

Orchestratr runs against a hosted Supabase project, so nobody needs Docker. Only the person hosting a deployment does this setup once. Friends will just download the app (see `docs/DECISIONS.md`, "Distribution").

1. `pnpm install`
2. Create a free project at supabase.com. Under Authentication > Providers, enable GitHub using a GitHub OAuth app whose callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`. Under Authentication > URL Configuration, add `http://localhost:3000/**` and `http://127.0.0.1:47615/callback` (for `orx login`) to the redirect URLs.
3. Apply the schema: `npx supabase link --project-ref <project-ref>`, then `npx supabase db push`. Add `--include-seed` to also load the demo project.
4. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the project URL and publishable key (Settings > API).
5. `pnpm dev`, then open http://localhost:3000.

With the seed loaded, sign in and open `/join/demo-invite-token-for-local-dev-only-000000` to join the demo project. Don't seed a production project.

`supabase/config.jsonc` is only for people who choose to run the optional local Docker stack (`npx supabase start`).

## The `orx` CLI and MCP server

`orx` is how people and their agents take part. Build it with `pnpm --filter orchestratr build`, then put `packages/cli/dist/orx.js` on your `PATH` as `orx` (for example `ln -s "$PWD/packages/cli/dist/orx.js" ~/.local/bin/orx`). The M4 desktop app will install it for you.

```sh
orx login --url https://<project-ref>.supabase.co --key <publishable-key>   # once per machine
orx init blockstrike     # in your clone: links the repo, writes agent rules, .mcp.json, hooks
orx claim 42             # claims #42 and creates .orx/worktrees/42-bomb-timer on orx/42-bomb-timer
orx sync                 # fetch, rebase if clean, dry-run merges against main and teammates, push
orx done                 # final sync and join the merge queue
```

`orx init` commits nothing. It writes `.orx/project.json`, rules blocks in `CLAUDE.md` and `AGENTS.md`, `.mcp.json` (Claude Code), `.codex/config.toml` (Codex), a Claude Code pre-edit hook in `.claude/settings.json`, and git `pre-commit` and `pre-push` hooks. Commit the first five so teammates get them too.

Agents use the MCP tools: `get_project_context`, `list_tasks`, `claim_task`, `release_task`, `update_task`, `declare_files`, `check_conflicts`, `record_contract_change`, `request_merge` and `log_progress`.

## Preview the UI without a backend

`pnpm dev`, then open http://localhost:3000/dev/p/blockstrike (also `/board` and `/settings`). These routes render the demo project from fixtures and exist only in development.

## Checks

```sh
pnpm test        # core unit tests, database tests (PGlite), CLI tests (PGlite + real git)
pnpm typecheck
pnpm build
```
