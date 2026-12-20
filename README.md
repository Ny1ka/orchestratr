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
2. Create a free project at supabase.com. Under Authentication > Providers, enable GitHub using a GitHub OAuth app whose callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`. Under Authentication > URL Configuration, add `http://localhost:3000/**` to the redirect URLs.
3. Apply the schema: `npx supabase link --project-ref <project-ref>`, then `npx supabase db push`. Add `--include-seed` to also load the demo project.
4. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the project URL and publishable key (Settings > API).
5. `pnpm dev`, then open http://localhost:3000.

With the seed loaded, sign in and open `/join/demo-invite-token-for-local-dev-only-000000` to join the demo project. Don't seed a production project.

`supabase/config.jsonc` is only for people who choose to run the optional local Docker stack (`npx supabase start`).

## Preview the UI without a backend

`pnpm dev`, then open http://localhost:3000/dev/p/blockstrike (also `/board` and `/settings`). These routes render the demo project from fixtures and exist only in development.

## Checks

```sh
pnpm test        # core unit tests + database tests (PGlite)
pnpm typecheck
pnpm build
```
