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

- **Friends download one app, and nobody needs Docker.** (Superseded on Dec 20: see "Desktop only" at the end.) The backend is a hosted Supabase project plus the dashboard on Vercel. The person hosting sets that up once. Friends get a desktop app (Tauri shell over the dashboard, bundling the `orx` CLI and MCP server) in M4. This replaces the spec's "skip native for v1", because the owner wants a download-and-run experience.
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

## M3

- **The `merge_queue` table is the job queue.** No pg-boss or Redis: `merge_queue_next` takes the head of each linked project's queue with `FOR UPDATE SKIP LOCKED` and a lease (`locked_until`), so two workers never merge the same project at once and a crashed worker's job frees itself.
- **The worker talks to Postgres with supabase-js and the secret key**, through service-role-only functions (`merge_queue_finish`, `merge_queue_bounce`, `record_release`, ...). Each one changes the claim, task, queue and events in one transaction, so the board can't half-update.
- **One bare mirror per project** in `WORKER_DATA_DIR`. Bringing a branch up to date is `git merge-tree --write-tree` + `commit-tree` (main merged *into* the branch) and a fast-forward push. The branch is never rewritten, so an agent's local branch can always fast-forward to it, and conflicts are found without a working tree.
- **Merges are squash merges through the GitHub API with the head SHA pinned**, titled `#N Title (#PR)`. The task number in the subject is what release changelogs read back. If someone pushes to the branch mid-merge, GitHub refuses instead of merging unchecked code.
- **Checks gate the merge**: every check run and commit status on the head commit, plus the branch's required checks, after a 20-second settle so slow-to-register CI is not missed. No checks at all counts as passed. 45 minutes with checks pending bounces the task.
- **Bounces carry a report** (reason, files, conflict hunks, the other tasks that touched those files on `main`, recent `main` commits, failed checks). Agents read it through `check_conflicts` and the realtime watcher.
- **`attempts` counts retries, not polls.** Waiting on CI re-locks the job without counting; only errors count, and 10 errors bounce it.
- **Branch protection: a pull request is required with 0 approvals, `enforce_admins` on, no required status checks.** The queue is the reviewer, and admins are refused too, so "a push to main is refused". Private repos on free plans can't have protection: the worker records `unavailable` with GitHub's reason and the local pre-commit hook remains the guard.
- **The GitHub token reaches git through `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0`** (an `http.extraheader`), never through argv, a URL or a config file, so it can't show in `ps`, logs or the mirror.
- **Webhooks land in a `github_inbox` table.** The web route verifies `X-Hub-Signature-256` with a constant-time compare, stores the delivery (deduplicated by `X-GitHub-Delivery`) and answers at once; the worker processes it. A slow worker never makes GitHub time out, and nothing is lost while it restarts.
- **Tags on `main` become releases.** The changelog lists task titles from the `#N` in commit subjects since the previous version tag, plus a count of other commits. `files_changed` is the diff between the two tags. The newest version becomes the project's `current_version`, kept verbatim with its `v`.
- **A PR merged by hand (outside the queue) still finishes the task**: a merged `pull_request` webhook for an `orx/` branch marks the claim merged and logs it with `outside_queue`.
- **Linking an installation is never taken on GitHub's word.** Owners start from Settings, which sets a signed 15-minute cookie. The Setup URL's `installation_id` is only a claim, so the server then runs the OAuth web flow with a signed `state` carrying it. The callback checks, with the person's own user token, that `GET /user/installations/{id}/repositories` includes the project's repo before the service role links it. The user token is used once and never stored. The state is signed with a key derived from the App's client secret.
- **Owners can't write `github_installation_id` or the protection columns.** Column-level grants allow updating only name, repo, branch and template, and changing the repo or branch clears the link or protection status.
- **Timeline is drawn with CSS, not a chart library.** Phases run back to back: each starts where the previous ends, and the first starts two weeks before its target. Markers are positioned by percentage, and the release popovers open on hover or keyboard focus, so it works without JavaScript and is accessible by tab.
- **Agents hear about merges from the watcher too.** "#N merged", "your merge bounced" and "main moved: #X by Y; for your #N: in sync / overlap / conflict" arrive as MCP notifications. A clean merged worktree is removed.

## M4

- **Rojo, not Studio Script Sync.** Script Sync is still beta, skips attributes and tags, and warns that two people syncing the same script overwrite each other. Rojo maps whole folders from a checked-in `default.project.json`, which is what a git workflow needs.
- **Tools are pinned in `rokit.toml`** (Rojo 7.8.1, Wally 0.3.2, Selene 0.33.0, StyLua 2.7.0). CI installs the same versions with `CompeyDev/setup-rokit` and runs `selene src` and `stylua --check src`; the merge queue merges only when they pass.
- **The starter files were checked with the real tools (Dec 20).** Rokit 1.2.0 installs the four pinned tools from `rokit.toml`; Selene and StyLua pass the starter scripts and fail a bad file; Rojo builds, serves (protocol 5) and maps each script to the right class; adding a Wally package and an `.rbxm` asset the way `ROBLOX.md` describes both build. Rojo 7.8's protocol differs from 7.4's, and Studio has one Rojo plugin for every place, so `ROBLOX.md` warns about mixing versions and says to commit `wally.lock`. `packages/cli/test/roblox-tools.test.ts` repeats the tool checks wherever the tools are installed.
- **Desktop downloads have fixed names and the Mac build is universal.** `Orchestratr-mac.dmg`, `Orchestratr-windows-setup.exe` and `Orchestratr-linux.AppImage` carry no version, so the README's buttons link to `releases/latest/download/<name>` and always get the newest release. One universal Mac build (Apple silicon and Intel in one app) means one Mac button and no "which chip do I have?" question, at the cost of a larger download.
- **README header follows the user's Potion README**: the lockup (light and dark), a bold tagline ("Everyone builds at once. Main stays clean.") with one plain line under it, then lime Download buttons in the design system's primary-button style. The buttons are SVG files in `docs/readme/`; GitHub can't load web fonts there, so Geist Mono falls back to the reader's monospace font.
- **The Roblox starter files never point Rojo at a folder that may be empty or missing.** Every mapped folder holds a real script, and `Packages/` and `assets/` are mapped by hand once they have content (ROBLOX.md says how). Rojo's docs don't say what an unknown file or a missing `$path` does.
- **`orx init` writes starter files only where nothing exists**, and skips them all when `default.project.json` is already there. The pre-commit hook lets the starter files onto `main` only as new files, never as edits.
- **Overlapping exclusive areas lock each other** (`globs_may_overlap` in SQL, the same conservative rule as `globsOverlap` in core), so the whole Assets area and `Assets/Map` can't be held at once. Area names are unique per project.
- **Contracts are detected on sync, from committed changes only**: RemoteEvent, RemoteFunction and UnreliableRemoteEvent names anywhere (Instance.new + .Name, or Rojo `.model.json`), and the exports of modules in `Shared`. Each distinct summary is recorded once per branch. A small Luau masker hides comments and strings first; it is a scanner, not a parser, and errs toward silence.
- **The desktop app is Electron, not Tauri.** Electron ships its own Node, so the bundled `orx` (CLI and MCP server) runs on it with `ELECTRON_RUN_AS_NODE`, and friends install nothing else. Tauri needed a Rust toolchain and a separate Node for `orx`.
- **The app installs an `orx` launcher, not a copy**: `~/.local/bin/orx` (macOS, Linux) or `%LOCALAPPDATA%\Orchestratr\bin\orx.cmd` (Windows), carrying the host's Supabase URL and publishable key as defaults. It only replaces a launcher it wrote, and asks before adding the folder to PATH (`~/.zprofile`, `~/.profile`, or the Windows user PATH through .NET, which never truncates it).
- **The window shows only the dashboard and the sign-in hops** (Supabase, github.com). Everything else opens in the browser; `javascript:` and `file:` links are dropped. The renderer is sandboxed with context isolation and no Node.
- **Builds are unsigned for now.** `.github/workflows/desktop.yml` builds the macOS, Windows and Linux downloads from repository variables. Signing needs an Apple Developer account and a Windows certificate, which is the host's call.
- **The window also holds server redirects to the in-app list, and grants no browser permissions** except clipboard writes for the copy buttons.
- **Design system v2 replaces the side rail with a top bar** of pill tabs (Home, Board, Timeline, Versions, People). Settings and the setup guide sit in the project menu, as the system says. The bar is sticky only on Board and Timeline.
- **Geist Mono is the only typeface**, at the owner's request; the system pairs it with Geist. `--font-sans` points at Geist Mono in `apps/web/app/globals.css`, so switching back is one line. The fonts ship in the repo (`next/font/local`), so builds never fetch them.
- **The spotlight's "this week" figure is tasks finished in the last seven days** (merged, or moved to Done by hand), not a percentage change. The server keeps no history of overall progress, and a count with its unit is what the system's delta chip asks for.
- **The chart reads merge timestamps only**, up to 10,000 per range, in UTC days. The 300-event list the Timeline uses would undercount busy projects over 26 weeks.
- **The setup guide checks what the server can see** (GitHub linked, tasks, teammates, a first claim). Steps on someone's computer (installing the app, `orx init`) can't be seen, so they turn green with the first claim, and the guide says so. Owners get seven steps; builders three; viewers none. The guide orders "push the setup commit" before "connect GitHub", because branch protection then refuses direct pushes to main.
- **A `desktop-v*` tag publishes the installers as a GitHub release**, and `NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL` points the guide at it. With it unset, the guide says to ask the host for the link rather than guessing one.
- **The glob helpers are closed to anon** (`20261220000010_glob_grants.sql`). They were created after the blanket revoke, so they had kept PUBLIC execute.

## Desktop only (Dec 20)

The owner asked that Orchestratr be only the desktop app, with Supabase as the whole backend and no website, so nobody is confused about where to go.

- **The app runs the dashboard itself.** `apps/web` builds as a Next.js standalone server; the desktop build copies it into the app (packages flattened into one plain `node_modules`, since installers and Windows handle pnpm's links badly, and `sharp` left out because nothing uses `next/image`). Electron starts it on its own Node at `127.0.0.1:47616` and opens the window there. The port is fixed so Supabase's redirect allow-list can name it; a small host script exits when the app's stdin pipe closes, so a crash can't leave it running. If something else holds the port, the app says so instead of showing someone else's page.
- **Everything the old site did with secrets moved into Supabase Edge Functions.** `github-link` (`/start`, `/setup`, `/callback`) connects a project to the GitHub App, and `github-webhook` stores deliveries for the worker. The App's client secret and the webhook secret live only in function secrets, never in the app. The functions are plain TypeScript modules with their dependencies passed in, tested under Node (`supabase/tests/functions.test.ts`); they import the signing helpers straight from `packages/core`.
- **Linking GitHub no longer leans on a site cookie.** Install starts from the app with the owner's session, the signed state rides through GitHub's `state` parameter, and the callback links only when the GitHub account that authorized is the one the owner signs in to Orchestratr with, and that account can see the repo through the installation. The callback sends the browser back to `orchestratr://p/<slug>/settings?github=<result>`.
- **Invites are a message, an `orchestratr://join/<token>` link and a code.** The app registers the `orchestratr` scheme; links that aren't an invite or a GitHub result are ignored. Without the app, a friend installs it from the download link and pastes the code under **Join a project** (which also accepts the link). The token is still stored only as a hash.
- **Sign-in returns to the app.** Supabase's Site URL is `http://127.0.0.1:47616`, with `http://127.0.0.1:47616/**` and `orx login`'s callback allowed.
- **The webhook now caps the body while reading it**, not only by Content-Length, closing the gap noted in the M4 review.
- **The Vercel project was deleted.** The GitHub OAuth app used for sign-in points its homepage at the repository.

## Sign-in in the browser (Dec 20)

Signing in inside the app window meant typing a GitHub password there: no passkeys, no saved login. Now the window only shows the dashboard and GitHub opens in the person's browser.

- **The window keeps the PKCE verifier; the browser only carries the code.** The window starts Supabase's GitHub sign-in without following it (the verifier lands in the window's cookies), picks a random 32-byte handoff id, and opens GitHub in the browser with `redirectTo` set to `/auth/browser?handoff=<id>` on the app's own dashboard. That page holds the one-time code for that id (ten minutes, claimed once, at most 50 waiting, oldest dropped first) and tells the person to go back. The window polls `/auth/browser/claim`, which exchanges the code using the verifier only that window has. A stolen code or a forged landing link is useless without the verifier and the id.
- **No `orchestratr://` hop for sign-in.** The local dashboard already answers at an address Supabase allows, so the browser lands there directly: no "Open Orchestratr?" prompt, and it doesn't depend on the scheme being registered (unverified on Linux AppImage). The app comes to the front when the window reaches `/auth/browser/done`.
- **Local development (`ORX_DESKTOP` unset) still signs in in the same tab.**

## Check for updates (Dec 20)

- **The feed is the newest GitHub release.** electron-builder writes `latest-mac.yml`, `latest.yml` and `latest-linux.yml` (version, file names, SHA-512) beside the installers, and the release publishes them. The app reads them from `…/releases/latest/download/`, worked out from its download page (or `ORX_UPDATE_URL` at build time). The release workflow refuses a `desktop-v*` tag that doesn't match `apps/desktop/package.json`, since copies compare version numbers.
- **Windows and Linux use electron-updater** (generic provider, nothing downloaded until the person says so): it checks the installer against the SHA-512, installs silently and restarts. A Linux copy not running as an AppImage gets the download page instead.
- **macOS updates itself without electron-updater**, which needs a code-signed app (Squirrel.Mac) and this one isn't signed. The app downloads the zip, checks size and SHA-512, unpacks it with `ditto`, checks the bundle id and version in its Info.plist, then a detached script waits for the app to quit, swaps the bundle (putting the old one back if that fails), and reopens it. A copy running from Downloads (App Translocation), the disk image or a folder it can't write to is told to move to Applications. If macOS's App Management protection blocks the swap, the reopened old copy says so and offers the download. Code signing would let it use the standard updater; that's the long-term fix.
- **A freshly updated app never reuses the old copy's dashboard.** The dashboard reports its version at `/health`; the app reuses a dashboard on its port only when the versions match, and otherwise waits up to 15 seconds for the old one to exit.
- **Checks:** quietly 5 seconds after launch (a dialog only when there's something newer, and not again for a version the person put off), and on demand from the menu.

## The dashboard's own address (Dec 20)

Next.js reports `127.0.0.1` as `localhost` in a route handler's `request.url`, while the desktop window lives at `http://127.0.0.1:47616`. Comparing the browser's `Origin` with `request.url` refused the window's own sign-in claim and sign-out (shipped in 0.1.1 and 0.1.2: "GitHub sign-in didn't finish"), and redirects built from it sent the window to `localhost`, which the app treats as outside. Now:

- **Same-site checks use the Host header** (`isOwnRequest` in `packages/core`), accepting only `127.0.0.1`, `localhost` and `[::1]`, so a page that points its own domain at 127.0.0.1 (DNS rebinding) is still refused.
- **Redirects inside the dashboard are relative** (`Location: /new`), resolved against the address the window actually used. Next.js still attaches the session cookies set during the request.
- The earlier end-to-end test ran on `localhost:3000`, where both sides say `localhost`, which is how this slipped through; the route tests now run against `127.0.0.1`.


## Projects set themselves up (Dec 20)

Creating a project used to end in a terminal: `orx login`, `orx init <slug>` in a clone, commit and push, then install the GitHub App from Settings. The "URL" field (the project's slug) also looked like it wanted the GitHub link, and pasting one failed with "2 to 48 characters". Now a project is a name, a repository picked from a list, and a template.

- **The slug is made from the name, never typed.** Collisions get `-2`…`-9`, then a random suffix.
- **The GitHub App is installed per person, not per project** (`github_installations`, installation id and user id). Connecting GitHub happens once, before any project; the callback still checks that the GitHub account that approved is the one the person signs in with and that it can see the installation. The repository picker lists what those installations reach, through installation tokens the `github-link` function mints from the App's private key (an RS256 JWT signed with WebCrypto; GitHub's PKCS#1 key is wrapped as PKCS#8 first).
- **Orchestratr commits the setup files itself**, in one commit through GitHub's git data API (`/connect`): the same plan `orx init` uses (`planRepoSetup` in `packages/core`), which merges into existing files and never replaces them. An empty repository gets its first file through the contents API. A failed commit leaves the repo linked and says why, with Try again; `repo_setup_at` and `repo_setup_note` record the outcome. The App gains Workflows (write) for the Roblox checks workflow.
- **The dashboard signs `orx` in, through the browser.** Minting a session for `orx` on the server was rejected: it would let the server create sign-ins nobody approved. Instead, right after the app's own browser sign-in, the tab goes on to a second GitHub sign-in for `orx` (approved at once, since GitHub just saw the person) with PKCE, and the dashboard (which runs on the same computer) writes the session to the file `orx login` uses, mode 0600. The setup guide has a button for anyone signed in before this.
- **`orx` installs its git hooks itself** the first time it runs in a repository (`orx mcp`, `orx claim` and friends), since nobody runs `orx init` any more.
- **Getting the code is GitHub Desktop's "open repository" link** (`x-github-client://openRepo/https://github.com/<repo>`), with `git clone` behind a disclosure. The app hands that one scheme, for github.com repositories only, to the system.
- **Without a GitHub App on the backend**, New project falls back to pasting the repository's GitHub link (any form: URL, `.git`, `git@github.com:`, `owner/name`) and `orx init`.
- The GitHub App for the hosted backend is `orchestratr-app` ("Orchestratr" is reserved on GitHub), created with GitHub's manifest flow.

## Collaborators, deleting projects and account settings (Dec 20)

**Collaborators.** GitHub lets only a repository's owner (or an organization's owners) install an App, so a collaborator can't connect a repository the way its owner does.

- **Use the owner's installation.** When someone connects GitHub (or presses **Find repositories shared with me**, which goes straight to GitHub's authorize page), the `github-link` function asks GitHub, with their own short-lived token, for every installation they can reach and, in other people's, the repositories and their permission. It records the ones they can push to (`github_repo_access`, readable only by the function). Their own installations are still listed live.
- **Check again before writing.** `/connect` asks GitHub, with the installation's token, for the person's permission on that repository right now (`/repos/{repo}/collaborators/{login}/permission`) and refuses anything below write. Someone who lost access can't have Orchestratr commit for them.
- **Branch protection is the admins' call.** It changes the repository's own settings, so it's turned on only when the person linking is an admin; otherwise the project shows it as unavailable, with why.
- **Asking the owner** is a message with the install link (`github.com/apps/<slug>/installations/new`). The owner needs no Orchestratr account; GitHub's Setup URL then shows them a thank-you note instead of an error.
- **Rejected: installing on a fork.** Pull requests would land in the wrong repository.

**Deleting a project.** Deleting used to be possible only through the API, instantly, by any owner. That policy is gone; deleting goes through `request_project_deletion` and friends (migration `20261220000012`).

- **The team decides.** An owner asks by typing the name. Every other owner must approve; builders approve or keep it, and a builder silent for 7 days counts as approving, so an absent teammate can't block it forever. One objection cancels it for everyone. Viewers only see the notice. Nobody else to ask: straight to the trash.
- **While it waits,** a notice is on every page and new claims are refused (a trigger on `claims`).
- **The trash.** `project_role()` returns nothing for a project in the trash, so every policy built on it hides the project and refuses writes in one place. Claims are released and queued merges cancelled. Owners restore it from account settings for 30 days; then `process_project_deletions()` deletes it for good. That runs hourly in Postgres with pg_cron (nothing else to host), and the 7-day rule is also checked after every vote. The GitHub repository is never touched.
- **Leaving** releases the person's claims and stops a waiting deletion from waiting on them. The last owner hands ownership to someone first (from the same section); the only member deletes instead.

**Account settings** (the avatar menu → Settings): theme, GitHub connections (yours or shared with you), whether this computer's coding agents are signed in, your projects, the trash and sign out. GitHub trips started there come back there (`orchestratr://settings`).

## Building the board from a spec, and a lighter setup guide (Dec 20)

Projects are built to a written spec (a master prompt, PRD or roadmap), so typing tickets in by hand was the wrong starting point.

- **Import, like a calendar file.** `parseSpec` (`packages/core/src/spec.ts`) reads Markdown into phases and tasks without any model: milestone/phase headings, bold "Milestone N:" bullets with their work lists, checklists, and plain sections as a last resort. Ticks, ✅ and strikethrough mean Done, 🚧 means In progress, and the first unfinished phase's tasks are Ready. The app previews the result (`previewImport`) and the server parses again before importing, never trusting the preview.
- **Merging, not replacing.** `import_project_plan` (migration `20261220000013`) matches phases and tasks by a stable key (a slug of the title, stored as `spec_key`), then by name; adds what's missing; moves a task's status only forward and never while it's claimed; deletes nothing but the template's empty starter phases on the first import; and recomputes phase statuses. It logs one "updated the board from the spec" line instead of one per task (the task triggers skip while `orx.importing` is on). Owners and builders can import.
- **Finding the spec** is `specCandidates`, ranking Markdown paths by name (master prompt first) and skipping READMEs, changelogs, agent rules and vendored folders. The `github-link` function lists them from the repository's git tree and reads one through the contents API (512 KB at most). Owners only: the App's token can read a private repository, and a builder on Orchestratr isn't necessarily a collaborator on GitHub. Anyone who can import can upload or paste instead.
- **Comparing the spec with the code is Claude Code's job,** through two MCP tools: `get_spec` (the stored spec plus every task's status) and `import_plan` (the same plan shape, through the same database function). Rejected for now: calling a model from the backend, which would need an API key and a bill, and would see only the spec, not the code.
- **The setup guide asks people to look, not to fill.** Required steps are now: connect the repository, open the board (with the spec import on that step), and open the invites (owners). Inviting someone, adding a task and claiming one are no longer required, since a project can be one person. `setup_marks` records that a person opened the board or saw the invites section (the latter when it scrolls into view). Connecting Claude Code is an optional step that explains how; it turns green once this computer's agents are signed in or after a claim.


## Reading any spec, comparing it with the code, and invites that never expire (Dec 20)

A real game-design spec (17 numbered sections, a stage table, catalog tables, open decisions) came out as 7 tasks: one heading, "16. First playable sprint", contained the word "sprint", so it was read as the only phase and every other section was dropped; tables were ignored. The reader was rewritten, and the import gained a comparison with the code.

**The quick reading (`parseSpec`, no model).**

- **Roadmap first, by strength:** phase or milestone headings (only short ones that start with the word, so "v1 is done when…" isn't a phase); else a table whose first column is Stage/Phase/Milestone, where the work column seeds tasks and a "done when" column becomes a "Done when: …" task; else bold "Milestone N:" labels; else each top-level section.
- **Work anywhere.** List items (with sub-bullets as the description), table rows, bold-label paragraphs, prose-only subsections and "Open decisions" (split into "Decide: …" tasks). Tables are read by their header: catalog tables group by a repeated first column ("Car: Comet"), test tables become "Test: …", comparison and owner tables are skipped.
- **Not work:** vision, pillars, rules and principles sections; "never/don't/avoid" items; lists under a bold "rules" line; quotes; goals and notes.
- **Placement** is word overlap with each phase (weighted so rare words count, with a small stemmer), leaning on the section's average, then smoothed so a section's tasks stay together unless one fits another phase three times better. Decisions are placed on their own. A catalog row goes to the phase whose tasks name it. A roadmap seed is dropped when detailed tasks in its phase already cover it.
- **Rejected: a model for the first reading.** The preview must be instant, free and the same every time; the model's job is the part that needs the code.

**Comparing with the code (`spec-analysis.ts`, `spec-analysis-runner.ts`).** A spec can't say what's built. The desktop app runs the person's own Claude Code (`claude -p` with a JSON schema, `--tools Read,Glob,Grep,Bash`, only `git log/ls-files/show/status` allowed, `dontAsk`, no MCP servers) or Codex (`codex exec -s read-only --output-schema`) in the project folder. The spec, the board and the quick reading go in on stdin; out comes every phase and task with a status and evidence (file paths), shown in the preview before anything is imported. The plan stays on the server and is imported with the job's spec, so the page can't swap it. Jobs belong to the person who started them, stop after 20 minutes, and only owners and builders can run them.

- **The folder** is found by matching the repository's git remote (scanning the home folder's likely roots) and remembered in `~/.orchestratr/project-folders.json`; a chosen folder must be a git checkout of the same repository.
- **Rejected: hosted analysis.** It would need the code on our side and our own model bill. **Kept: the copy prompt** for people without an agent or outside the desktop app.

**Invites that never expire.** "Never" is stored as Postgres `infinity` in `invites.expires_at`, so the column stays not-null and every existing `expires_at > now()` check already treats it as open; no migration. Owners can extend an invite (7 or 30 days from now, or never), which also reopens an expired one; row-level security keeps this to owners, as with creating and revoking. Expiry only ever applied to the link: memberships don't expire.

**Reading a spec again (Dec 21).** Imports only ever added, so a board filled in by an older reader kept its mistakes (the Pixel spec's single "16. First playable sprint" phase stayed beside the six new stages). `import_project_plan` gained `replace_earlier` (migration `20261221000014`, default off so older apps behave as before):

- **The reading owns what it made and nobody touched.** A task with a `spec_key` that is Backlog or Ready, unassigned and never claimed takes the new reading's title, description and phase, or is removed if the new reading doesn't have it. A task someone has worked on only moves phase. Tasks made by hand are never moved or removed.
- **Phases** from earlier imports left empty are removed, and the plan's phases are put first, in its order.
- **The app offers it, checked, when reading the same spec again** (Read it again, or the same path) and unchecked for a different file, which would otherwise wipe the first spec's untouched tasks. The preview counts moves, removals and kept tasks with the same rules (`previewImport(..., { replaceEarlier })`).
- Agents get the same option on `import_plan`.

## Orchestratr becomes a visual overview of the GitHub repository (Dec 21)

The team found two lists of work confusing, for themselves and for their agents: Orchestratr tasks beside GitHub issues. GitHub becomes the source of truth for work; Orchestratr shows the project's progress and coordinates agents on top of it. Decided with the team:

- **Columns come from GitHub**: open and unassigned is To do; assigned or claimed by an agent is In progress; a linked pull request open is In review; closed is Done. No status labels, no GitHub Projects (user-owned Projects need extra permissions).
- **Phases are GitHub milestones**, with their due dates; progress is closed out of total.
- **A spec creates issues** (and milestones) after a preview. Existing Orchestratr tasks are converted into issues once, with a preview; then the separate task list goes.
- **Agent coordination stays, tied to issues**: claiming assigns the issue and gives it a branch; file-area locks and the merge queue key off issues.

Built in milestones, each reviewed before the next: G1 speed, G2 read from GitHub, G3 write to GitHub, G4 agents on issues.

**G1: speed.** Friends found the app slow and unresponsive. Each project page waited on three or four Supabase round trips in a row (~0.1-0.2 s each, ~0.45 s on a fresh connection) with nothing on screen, and every agent heartbeat redrew every open page.

- `project_snapshot(slug)` (migration `20261221000015`) returns everything a project page shows in one call, `security invoker` so row-level security decides exactly as the separate queries did. A test checks it against them. The members it loads also answer "my role" for the rest of the request.
- `app/p/[slug]/loading.tsx` shows the page's shape the moment a tab is clicked.
- The live refresh ignores heartbeats (an active claim staying active), waits for a burst of changes to end, redraws at most every 1.5 s, and waits while the window is hidden.

**G2: reading the work from GitHub.**

- **A copy, not live calls.** `github_issues`, `github_milestones` and `github_pulls` (migration `20261221000016`) hold what the repository has, so a page still loads in one round trip (`project_snapshot` carries them) and stays live through Realtime. Only the backend writes them; members read them. Anyone who is a member sees the repository's issues there, even without access to a private repository on GitHub: the owner's invite is what shares them, as it shared Orchestratr's own tasks.
- **Kept current by webhooks, caught up by syncs.** The `github-webhook` function applies `issues`, `milestone` and `pull_request` events to every project on that repository through that installation, at once (pull requests still go to the merge worker's inbox too); an older copy never overwrites a newer one. `github-link /sync` lists everything (100 a page, up to 5,000 issues and pull requests) and replaces the copy; when the listing is cut short it adds without removing. The app asks for a sync when a project is opened and the copy is over five minutes old, and **Sync now** asks at once (at most every 15 seconds).
- **Columns** come from GitHub (`issueColumn` in `packages/core/src/github.ts`): closed is Done; an open pull request whose title or description closes it ("Fixes #12") is In review; assigned is In progress; otherwise To do. Agent claims join In progress in G4.
- **Milestones are the phases.** `withGitHubWork` turns milestones into phases (ordered by due date; done when closed or every issue in them is; the first unfinished one current) and issues into tasks, so Home, Timeline and the phase cards work unchanged. Progress is GitHub's rule: closed out of total.
- **The Issues tab** replaces Board for a project on GitHub; each card opens its issue on GitHub (links only ever go to `https://github.com/`). Board stays only while the project still has open Orchestratr tasks, until G3 moves them.
