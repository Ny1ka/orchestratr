import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createAuthUser, createTestDatabase } from "../../../supabase/tests/harness";
import { findRepo, readProjectConfig, type ProjectConfig, type Repo } from "../src/config";
import { Coordinator } from "../src/coordinator";
import { TestServer, type PgliteCoordinationApi } from "./pglite-api";

export const PROJECT_ID = "aaaaaaaa-0000-4000-8000-0000000000aa";
export const NIA = "11111111-0000-4000-8000-000000000001";
export const OMAR = "11111111-0000-4000-8000-000000000002";
export const VIC = "11111111-0000-4000-8000-000000000003";

// Isolate git from the developer's own config (signing, hooks, default branch).
const gitHome = mkdtempSync(join(tmpdir(), "orx-gitconfig-"));
writeFileSync(
  join(gitHome, "gitconfig"),
  "[user]\n\tname = Orx Test\n\temail = orx@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[advice]\n\tdetachedHead = false\n",
);
process.env.GIT_CONFIG_GLOBAL = join(gitHome, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.ORX_HOME = join(gitHome, "orx-home");
// The tests call the hooks' code directly. The shell hooks `orx init` installs run whatever `orx` is on PATH, which on
// a developer's machine is the desktop app's: put a do-nothing stand-in first so they never reach it.
const binDir = join(gitHome, "bin");
mkdirSync(binDir);
writeFileSync(join(binDir, "orx"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
process.env.PATH = `${binDir}${delimiter}${process.env.PATH ?? ""}`;

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function writeFile(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

export function commitFile(root: string, path: string, content: string, message = `edit ${path}`): void {
  writeFile(root, path, content);
  git(root, "add", path);
  git(root, "commit", "--quiet", "--no-verify", "-m", message);
}

const TIMER = Array.from({ length: 12 }, (_, index) => `local line${index + 1} = ${index + 1}`).join("\n") + "\n";

export interface Person {
  userId: string;
  dir: string;
  repo: Repo;
  api: PgliteCoordinationApi;
  coordinator: Coordinator;
}

export interface Fixture {
  root: string;
  origin: string;
  server: TestServer;
  config: ProjectConfig;
  nia: Person;
  omar: Person;
  taskIds: Record<number, string>;
  /** Pushes a commit straight to origin/main, as if another branch had just been merged. */
  advanceMain(path: string, content: string): void;
  cleanup(): void;
}

export async function createFixture(): Promise<Fixture> {
  const db = await createTestDatabase();
  for (const [id, name] of [[NIA, "nia"], [OMAR, "omar"], [VIC, "vic"]] as const) await createAuthUser(db, id, name);
  await db.query(`insert into public.projects (id, name, slug, default_branch, template) values ($1, 'Blockstrike', 'blockstrike', 'main', 'roblox')`, [PROJECT_ID]);
  await db.query(
    `insert into public.memberships (project_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'builder'), ($1, $4, 'viewer')`,
    [PROJECT_ID, NIA, OMAR, VIC],
  );
  const areas = await db.query<{ id: string; name: string }>(
    `insert into public.areas (project_id, name, globs, exclusive) values
       ($1, 'Round', '{src/Round/**}', false),
       ($1, 'UI', '{src/UI/**}', false),
       ($1, 'Shared', '{src/Shared/**}', false),
       ($1, 'Studio', '{assets/**}', true)
     returning id, name`,
    [PROJECT_ID],
  );
  const area = (name: string): string => areas.rows.find((row) => row.name === name)!.id;
  const tasks: [number, string, string][] = [
    [1, "Round timer", area("Round")],
    [2, "Round scoreboard", area("Round")],
    [3, "Shop UI", area("UI")],
    [4, "Map art", area("Studio")],
    [5, "Lobby art", area("Studio")],
  ];
  const taskIds: Record<number, string> = {};
  for (const [number, title, areaId] of tasks) {
    const row = await db.query<{ id: string }>(
      `insert into public.tasks (project_id, number, title, status, area_ids, priority, "order") values ($1, $2::int, $3, 'ready', $4::uuid[], $5::int, $2::int) returning id`,
      [PROJECT_ID, number, title, [areaId], 10 - number],
    );
    taskIds[number] = row.rows[0]!.id;
  }
  await db.query(`update public.projects set next_task_number = 6 where id = $1`, [PROJECT_ID]);

  const root = mkdtempSync(join(tmpdir(), "orx-test-"));
  const origin = join(root, "origin.git");
  git(root, "init", "--quiet", "--bare", "-b", "main", origin);
  const seed = join(root, "seed");
  git(root, "clone", "--quiet", origin, seed);
  writeFile(seed, "README.md", "# Blockstrike\n");
  writeFile(seed, "src/Round/Timer.lua", TIMER);
  writeFile(seed, "src/UI/Shop.lua", "return {}\n");
  writeFile(seed, "src/Shared/Remotes.lua", "return { RoundStarted = true }\n");
  const config: ProjectConfig = {
    version: 1,
    projectId: PROJECT_ID,
    slug: "blockstrike",
    name: "Blockstrike",
    supabaseUrl: "http://127.0.0.1:54321",
    publishableKey: "sb_publishable_test",
    defaultBranch: "main",
    remote: "origin",
  };
  writeFile(seed, ".orx/project.json", `${JSON.stringify(config, null, 2)}\n`);
  writeFile(seed, ".gitignore", "/.orx/worktrees/\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "Initial commit");
  git(seed, "push", "--quiet", "origin", "main");

  const server = new TestServer(db);
  const person = async (userId: string, name: string, agent: "claude-code" | "codex"): Promise<Person> => {
    const dir = join(root, name);
    git(root, "clone", "--quiet", origin, dir);
    const repo = await findRepo(dir);
    const api = server.apiFor(userId);
    return { userId, dir, repo, api, coordinator: new Coordinator(repo, readProjectConfig(repo)!, api, agent) };
  };

  return {
    root,
    origin,
    server,
    config,
    nia: await person(NIA, "nia", "claude-code"),
    omar: await person(OMAR, "omar", "codex"),
    taskIds,
    advanceMain(path, content) {
      git(seed, "fetch", "--quiet", "origin");
      git(seed, "merge", "--quiet", "--ff-only", "origin/main");
      commitFile(seed, path, content, `main: ${path}`);
      git(seed, "push", "--quiet", "origin", "main");
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
      void db.close();
    },
  };
}

export function timerWith(line: number, replacement: string): string {
  return TIMER.split("\n").map((text, index) => (index === line - 1 ? replacement : text)).join("\n");
}
