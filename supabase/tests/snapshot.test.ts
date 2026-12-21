import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createAuthUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const LONER = "55555555-5555-4555-8555-555555555555";

let db: PGlite;

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await createAuthUser(db, LONER, "lone");
});

type Snapshot = Record<string, unknown[]> & { project: { id: string; slug: string } };

const snapshotAs = async (userId: string, slug: string) =>
  (await asUser(db, userId, () => db.query<{ s: Snapshot | null }>(`select public.project_snapshot($1) as s`, [slug]))).rows[0]!.s;

/** The same data the page used to load query by query, as the same user. */
async function separately(userId: string) {
  return asUser(db, userId, async () => {
    const rows = async (sql: string) => (await db.query<Record<string, unknown>>(sql, [PROJECT])).rows;
    const claims = await rows(`select id, task_id, user_id, agent, branch, started_at, last_heartbeat from public.claims where project_id = $1 and state = 'active'`);
    return {
      phases: await rows(`select id, name, "order", weight::float8 as weight, target_date::text as target_date, status from public.phases where project_id = $1 order by "order"`),
      areas: await rows(`select id, name, globs, exclusive from public.areas where project_id = $1 order by name`),
      tasks: await rows(`select id, number, title, description, status, "order", phase_id, area_ids, assignee_id, updated_at from public.tasks where project_id = $1`),
      claims,
      events: await rows(`select id, type, actor_id, payload_json, created_at from public.events where project_id = $1 order by created_at desc limit 50`),
      members: await rows(`select role from public.memberships where project_id = $1 order by joined_at`),
    };
  });
}

// JSON round-trips timestamps as strings; compare by value.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, item) => (item instanceof Date ? item.toISOString() : item)));
const sameTimes = (value: unknown) =>
  JSON.parse(JSON.stringify(value), (_key, item) => (typeof item === "string" && /^\d{4}-\d\d-\d\dT/.test(item) ? new Date(item).toISOString() : item));

describe("project_snapshot", () => {
  it("returns in one call what the separate queries return", async () => {
    const slug = (await db.query<{ slug: string }>(`select slug from public.projects where id = $1`, [PROJECT])).rows[0]!.slug;
    const snapshot = (await snapshotAs(OWNER, slug))!;
    const expected = await separately(OWNER);
    expect(snapshot.project).toMatchObject({ id: PROJECT, slug });
    expect(sameTimes(snapshot.phases)).toEqual(sameTimes(plain(expected.phases)));
    expect(sameTimes(snapshot.areas)).toEqual(sameTimes(plain(expected.areas)));
    const byId = (list: unknown[]) => [...(list as { id: string }[])].sort((a, b) => a.id.localeCompare(b.id));
    expect(sameTimes(byId(snapshot.tasks!))).toEqual(sameTimes(byId(plain(expected.tasks))));
    expect(sameTimes(byId(snapshot.claims!))).toEqual(sameTimes(byId(plain(expected.claims))));
    expect(sameTimes(snapshot.events)).toEqual(sameTimes(plain(expected.events)));
    expect((snapshot.members as { role: string }[]).map((member) => member.role)).toEqual(expected.members.map((member) => member.role));
    expect(snapshot.tasks!.length).toBeGreaterThan(0);
    expect(snapshot.claims!.length).toBeGreaterThan(0);
    expect(snapshot.syncReports!.length).toBeGreaterThan(0);
    expect(snapshot.mergeQueue!.length).toBeGreaterThan(0);
  });

  it("returns nothing to someone outside the project, or for a project that doesn't exist", async () => {
    const slug = (await db.query<{ slug: string }>(`select slug from public.projects where id = $1`, [PROJECT])).rows[0]!.slug;
    expect(await snapshotAs(LONER, slug)).toBeNull();
    expect(await snapshotAs(OWNER, "no-such-project")).toBeNull();
    const anon = await asUser(db, null, () => db.query(`select public.project_snapshot($1)`, [slug]).then(() => "ran", (error: Error) => error.message));
    expect(anon).toMatch(/permission denied/);
  });
});
