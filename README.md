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

## Run it locally

Needs Node 22+, pnpm 10, Docker, and the Supabase CLI (`npx supabase`).

1. `pnpm install`
2. Create a GitHub OAuth app with callback URL `http://127.0.0.1:54321/auth/v1/callback`. Copy `supabase/.env.example` to `supabase/.env` and fill in its id and secret.
3. `npx supabase start`. This applies the migrations and loads `supabase/seed.sql`.
4. Copy `apps/web/.env.example` to `apps/web/.env.local`, then set the URL and publishable key that `supabase start` printed.
5. `pnpm dev`, then open http://localhost:3000.

To see the seeded demo project, sign in and open `/join/demo-invite-token-for-local-dev-only-000000`. That invite exists only in the local seed.

## Checks

```sh
pnpm test        # core unit tests + database tests (PGlite)
pnpm typecheck
pnpm build
```
