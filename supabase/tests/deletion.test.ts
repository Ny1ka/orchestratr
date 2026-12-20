import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createAuthUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const BUILDER = "22222222-2222-4222-8222-222222222222";
const OTHER_BUILDER = "33333333-3333-4333-8333-333333333333";
const VIEWER = "44444444-4444-4444-8444-444444444444";
const LONER = "55555555-5555-4555-8555-555555555555";
const TASK_46 = "dddddddd-0000-4000-8000-000000000046";

let db: PGlite;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

async function call(userId: string, sql: string, params: unknown[] = []): Promise<unknown> {
  const result = await asUser(db, userId, () => db.query<{ value: unknown }>(`select ${sql} as value`, params));
  return result.rows[0]!.value;
}

const request = (userId: string, name = "Blockstrike") => call(userId, "public.request_project_deletion($1, $2)", [PROJECT, name]);
const vote = (userId: string, approve: boolean) => call(userId, "public.vote_project_deletion($1, $2)", [PROJECT, approve]);

async function visibleTo(userId: string): Promise<boolean> {
  const result = await asUser(db, userId, () => db.query(`select 1 from public.projects where id = $1`, [PROJECT]));
  return result.rows.length === 1;
}

async function projectRow(): Promise<{ deletion_requested_at: string | null; deleted_at: string | null } | undefined> {
  const result = await db.query<{ deletion_requested_at: string | null; deleted_at: string | null }>(
    `select deletion_requested_at, deleted_at from public.projects where id = $1`,
    [PROJECT],
  );
  return result.rows[0];
}

async function events(type: string): Promise<number> {
  const result = await db.query<{ count: number }>(`select count(*)::int as count from public.events where project_id = $1 and type = $2`, [PROJECT, type]);
  return result.rows[0]!.count;
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await createAuthUser(db, VIEWER, "vic");
  await createAuthUser(db, LONER, "lone");
  await db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'viewer')`, [PROJECT, VIEWER]);
});

describe("asking to delete a project", () => {
  it("is for owners, who type the project's name", async () => {
    expect(await rejects(request(BUILDER))).toMatch(/Only an owner/);
    expect(await rejects(request(OWNER, "blockstrike"))).toMatch(/Type the project's name/);
    expect(await request(OWNER, "  Blockstrike ")).toBe("waiting");
    expect(await rejects(request(OWNER))).toMatch(/already asked/);
    expect(await events("deletion_requested")).toBe(1);
  });

  it("can't be skipped by deleting the row", async () => {
    expect(await rejects(asUser(db, OWNER, () => db.query(`delete from public.projects where id = $1`, [PROJECT])))).toMatch(/permission denied/);
    expect(await rejects(asUser(db, OWNER, () => db.query(`update public.projects set deleted_at = now() where id = $1`, [PROJECT])))).toMatch(
      /permission denied/,
    );
    expect(await projectRow()).toBeDefined();
  });

  it("pauses new claims while it waits", async () => {
    await request(OWNER);
    expect(
      await rejects(
        db.query(`insert into public.claims (project_id, task_id, user_id, branch) values ($1, $2, $3, 'orx/46-x')`, [PROJECT, TASK_46, BUILDER]),
      ),
    ).toMatch(/new claims are paused/);
  });
});

describe("agreeing", () => {
  it("moves the project to the trash once every builder approves", async () => {
    await request(OWNER);
    expect(await vote(BUILDER, true)).toBe("waiting");
    expect(await visibleTo(BUILDER)).toBe(true);
    expect(await vote(OTHER_BUILDER, true)).toBe("deleted");

    for (const person of [OWNER, BUILDER, OTHER_BUILDER, VIEWER]) expect(await visibleTo(person)).toBe(false);
    const claims = await db.query<{ count: number }>(`select count(*)::int as count from public.claims where project_id = $1 and state = 'active'`, [PROJECT]);
    expect(claims.rows[0]!.count).toBe(0);
  });

  it("is cancelled by one objection", async () => {
    await request(OWNER);
    await vote(BUILDER, true);
    expect(await vote(OTHER_BUILDER, false)).toBe("kept");
    expect((await projectRow())!.deletion_requested_at).toBeNull();
    expect(await events("deletion_objected")).toBe(1);
    const votes = await db.query(`select 1 from public.project_deletion_votes where project_id = $1`, [PROJECT]);
    expect(votes.rows).toHaveLength(0);
  });

  it("gives viewers no say", async () => {
    await request(OWNER);
    expect(await rejects(vote(VIEWER, false))).toMatch(/Only owners and builders/);
  });

  it("counts a builder who stays quiet for 7 days as approving", async () => {
    await request(OWNER);
    await vote(BUILDER, true);
    expect(await asService(db, () => db.query(`select public.process_project_deletions() as value`))).toMatchObject({ rows: [{ value: { trashed: 0 } }] });
    await db.query(`update public.projects set deletion_requested_at = now() - interval '8 days' where id = $1`, [PROJECT]);
    const pass = await asService(db, () => db.query<{ value: { trashed: number } }>(`select public.process_project_deletions() as value`));
    expect(pass.rows[0]!.value.trashed).toBe(1);
    expect((await projectRow())!.deleted_at).not.toBeNull();
  });

  it("waits for every other owner, however long it takes", async () => {
    await db.query(`update public.memberships set role = 'owner' where project_id = $1 and user_id = $2`, [PROJECT, BUILDER]);
    await request(OWNER);
    await db.query(`update public.projects set deletion_requested_at = now() - interval '30 days' where id = $1`, [PROJECT]);
    await asService(db, () => db.query(`select public.process_project_deletions()`));
    expect((await projectRow())!.deleted_at).toBeNull();
    expect(await vote(BUILDER, true)).toBe("deleted");
  });

  it("can be taken back by an owner or the person who asked", async () => {
    await request(OWNER);
    expect(await rejects(call(BUILDER, "public.cancel_project_deletion($1)", [PROJECT]))).toMatch(/no deletion request you can cancel/);
    await call(OWNER, "public.cancel_project_deletion($1)", [PROJECT]);
    expect((await projectRow())!.deletion_requested_at).toBeNull();
    expect(await events("deletion_cancelled")).toBe(1);
  });

  it("goes straight to the trash when there is no one else to ask", async () => {
    const created = await asUser(db, LONER, () =>
      db.query<{ id: string }>(`select id from public.create_project('Solo', 'solo', null, 'main', 'blank', '[]'::jsonb, '[]'::jsonb)`),
    );
    const solo = created.rows[0]!.id;
    expect(await call(LONER, "public.request_project_deletion($1, 'Solo')", [solo])).toBe("deleted");
  });
});

describe("the trash", () => {
  async function trash(): Promise<void> {
    await request(OWNER);
    await vote(BUILDER, true);
    await vote(OTHER_BUILDER, true);
  }

  it("lets an owner see and restore the project for 30 days", async () => {
    await trash();
    const mine = await asUser(db, OWNER, () => db.query<{ slug: string }>(`select slug from public.my_deleted_projects()`));
    expect(mine.rows.map((row) => row.slug)).toEqual(["blockstrike"]);
    const theirs = await asUser(db, BUILDER, () => db.query(`select slug from public.my_deleted_projects()`));
    expect(theirs.rows).toHaveLength(0);
    expect(await rejects(call(BUILDER, "public.restore_project($1)", [PROJECT]))).toMatch(/Only an owner can restore/);

    expect(await call(OWNER, "public.restore_project($1)", [PROJECT])).toBe("blockstrike");
    expect(await visibleTo(BUILDER)).toBe(true);
    expect(await events("project_restored")).toBe(1);
  });

  it("refuses new members", async () => {
    await trash();
    expect(await rejects(db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'builder')`, [PROJECT, LONER]))).toMatch(
      /was deleted/,
    );
  });

  it("is emptied for good after 30 days", async () => {
    await trash();
    await db.query(`update public.projects set purge_after = now() - interval '1 minute' where id = $1`, [PROJECT]);
    const pass = await asService(db, () => db.query<{ value: { purged: number } }>(`select public.process_project_deletions() as value`));
    expect(pass.rows[0]!.value.purged).toBe(1);
    expect(await projectRow()).toBeUndefined();
    const memberships = await db.query(`select 1 from public.memberships where project_id = $1`, [PROJECT]);
    expect(memberships.rows).toHaveLength(0);
  });

  it("can't be emptied early by people", async () => {
    await trash();
    expect(await rejects(asUser(db, OWNER, () => db.query(`select public.process_project_deletions()`)))).toMatch(/permission denied/);
  });
});

describe("leaving a project", () => {
  it("lets a builder go and releases their claims", async () => {
    await call(BUILDER, "public.leave_project($1)", [PROJECT]);
    expect(await visibleTo(BUILDER)).toBe(false);
    const claims = await db.query<{ state: string }>(`select state from public.claims where user_id = $1 and project_id = $2`, [BUILDER, PROJECT]);
    expect(claims.rows.every((row) => row.state === "released")).toBe(true);
    expect(await events("member_left")).toBe(1);
  });

  it("keeps an owner until there's another", async () => {
    expect(await rejects(call(OWNER, "public.leave_project($1)", [PROJECT]))).toMatch(/someone else an owner/);
  });

  it("tells the only member to delete instead", async () => {
    const created = await asUser(db, LONER, () =>
      db.query<{ id: string }>(`select id from public.create_project('Solo', 'solo', null, 'main', 'blank', '[]'::jsonb, '[]'::jsonb)`),
    );
    expect(await rejects(call(LONER, "public.leave_project($1)", [created.rows[0]!.id]))).toMatch(/only one in this project/);
  });

  it("stops a waiting deletion from waiting on the person who left", async () => {
    await request(OWNER);
    await vote(OTHER_BUILDER, true);
    await call(BUILDER, "public.leave_project($1)", [PROJECT]);
    expect((await projectRow())!.deleted_at).not.toBeNull();
  });
});
