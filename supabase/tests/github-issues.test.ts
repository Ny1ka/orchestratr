import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createAuthUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const LONER = "55555555-5555-4555-8555-555555555555";
const INSTALLATION = 4242;

let db: PGlite;

const issue = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Issue ${number}`,
  state: "open",
  state_reason: null,
  html_url: `https://github.com/example/blockstrike/issues/${number}`,
  author_login: "nia",
  assignees: [],
  labels: [{ name: "bug", color: "d73a4a" }],
  milestone_number: 1,
  comments: 0,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  closed_at: null,
  ...extra,
});
const pull = { number: 30, title: "Fix 2", state: "open", merged: false, draft: false, html_url: "u", author_login: "omar", closes: [2], created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T10:00:00Z" };
const milestone = { number: 1, title: "Stage 0", description: "", state: "open", due_on: "2027-01-10T08:00:00Z", open_issues: 2, closed_issues: 1, html_url: "m", updated_at: "2026-12-01T00:00:00Z" };

const sync = (issues: unknown[], pulls: unknown[] = [], milestones: unknown[] = []) =>
  asService(db, () => db.query(`select public.apply_github_sync($1, $2::jsonb, $3::jsonb, $4::jsonb)`, [PROJECT, JSON.stringify(issues), JSON.stringify(pulls), JSON.stringify(milestones)]));
const event = (kind: string, item: unknown, removed = false, repo = "Example/Blockstrike", installation = INSTALLATION) =>
  asService(db, async () => (await db.query<{ n: number }>(`select public.apply_github_event($1, $2, $3, $4, $5::jsonb) as n`, [repo, installation, kind, removed, JSON.stringify(item)])).rows[0]!.n);
const issuesAs = async (userId: string) =>
  (await asUser(db, userId, () => db.query<{ number: number; title: string; state: string }>(`select number, title, state from public.github_issues order by number`))).rows;

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await createAuthUser(db, LONER, "lone");
  await db.query(`update public.projects set github_installation_id = $2 where id = $1`, [PROJECT, INSTALLATION]);
});

describe("the GitHub copy", () => {
  it("is filled in by a full sync, readable by members only, and written only by the backend", async () => {
    await sync([issue(1), issue(2, { state: "closed", closed_at: "2026-12-05T00:00:00Z" })], [pull], [milestone]);
    expect(await issuesAs(OWNER)).toEqual([
      { number: 1, title: "Issue 1", state: "open" },
      { number: 2, title: "Issue 2", state: "closed" },
    ]);
    expect(await issuesAs(LONER)).toEqual([]);
    const denied = await asUser(db, OWNER, () =>
      db.query(`select public.apply_github_sync($1, '[]', '[]', '[]')`, [PROJECT]).then(() => "ran", (error: Error) => error.message),
    );
    expect(denied).toMatch(/permission denied/);
    const write = await asUser(db, OWNER, () => db.query(`insert into public.github_issues (project_id, number, title, state) values ($1, 9, 'x', 'open')`, [PROJECT]).then(() => "ran", (error: Error) => error.message));
    expect(write).toMatch(/permission denied/);
    const synced = await db.query<{ github_synced_at: string | null }>(`select github_synced_at from public.projects where id = $1`, [PROJECT]);
    expect(synced.rows[0]!.github_synced_at).not.toBeNull();
  });

  it("drops issues and milestones the repository no longer has on the next full sync", async () => {
    await sync([issue(1), issue(2)], [], [milestone]);
    await sync([issue(2)], [], []);
    expect((await issuesAs(OWNER)).map((row) => row.number)).toEqual([2]);
    expect((await db.query(`select 1 from public.github_milestones where project_id = $1`, [PROJECT])).rows).toEqual([]);
  });

  it("applies webhook events to projects on that repository and installation, newest copy winning", async () => {
    await sync([issue(1)]);
    expect(await event("issue", issue(1, { title: "Renamed", updated_at: "2026-12-04T00:00:00Z" }))).toBe(1);
    // An older delivery arriving late doesn't undo it.
    await event("issue", issue(1, { title: "Stale", updated_at: "2026-12-03T00:00:00Z" }));
    expect((await issuesAs(OWNER))[0]!.title).toBe("Renamed");
    expect(await event("issue", issue(5))).toBe(1);
    expect(await event("issue", { number: 5 }, true)).toBe(1);
    expect((await issuesAs(OWNER)).map((row) => row.number)).toEqual([1]);
    // Another repository, or the same name through another installation, reaches nothing.
    expect(await event("issue", issue(6), false, "someone/else")).toBe(0);
    expect(await event("issue", issue(6), false, "example/blockstrike", 999)).toBe(0);
    expect(await event("pull", pull)).toBe(1);
    expect(await event("milestone", milestone)).toBe(1);
  });

  it("comes with the project snapshot", async () => {
    await sync([issue(1)], [pull], [milestone]);
    const snapshot = await asUser(db, OWNER, () => db.query<{ s: Record<string, unknown> }>(`select public.project_snapshot('blockstrike') as s`));
    const value = snapshot.rows[0]!.s as { issues: { number: number; labels: unknown[] }[]; pulls: { closes: number[] }[]; milestones: { title: string }[]; project: { github_synced_at: string | null } };
    expect(value.issues).toMatchObject([{ number: 1, labels: [{ name: "bug" }] }]);
    expect(value.pulls).toMatchObject([{ closes: [2] }]);
    expect(value.milestones).toMatchObject([{ title: "Stage 0" }]);
    expect(value.project.github_synced_at).not.toBeNull();
  });
});
