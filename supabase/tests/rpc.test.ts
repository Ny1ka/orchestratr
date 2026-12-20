import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createAuthUser, createTestDatabase } from "./harness";

const ALICE = "aaaaaaaa-1111-4111-8111-111111111111";
const BOB = "bbbbbbbb-2222-4222-8222-222222222222";
const CAROL = "cccccccc-3333-4333-8333-333333333333";

const PHASES = JSON.stringify([
  { name: "Prototype", weight: 1 },
  { name: "Core", weight: 2 },
]);
const AREAS = JSON.stringify([
  { name: "Shared", globs: ["src/ReplicatedStorage/Shared/**"], exclusive: false },
  { name: "Assets", globs: ["assets/**"], exclusive: true },
]);

let db: PGlite;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

async function createProjectAs(userId: string | null, slug: string) {
  return asUser(db, userId, () =>
    db.query<{ id: string; slug: string }>(
      `select id, slug from public.create_project($1, $2, 'alice/game', 'main', 'roblox', $3::jsonb, $4::jsonb)`,
      ["My game", slug, PHASES, AREAS],
    ),
  );
}

async function addInvite(projectId: string, token: string, options: { expiresIn?: string; maxUses?: number | null; revoked?: boolean } = {}) {
  await db.query(
    `insert into public.invites (project_id, token_hash, role, expires_at, max_uses, revoked_at)
     values ($1, public.hash_invite_token($2), 'builder', now() + $3::interval, $4, case when $5 then now() else null end)`,
    [projectId, token, options.expiresIn ?? "1 day", options.maxUses ?? null, options.revoked ?? false],
  );
}

beforeEach(async () => {
  db = await createTestDatabase();
  await createAuthUser(db, ALICE, "alice");
  await createAuthUser(db, BOB, "bob");
  await createAuthUser(db, CAROL, "carol");
});

describe("hash_invite_token", () => {
  it("matches sha256 hex", async () => {
    const result = await db.query<{ hash: string }>(`select public.hash_invite_token('abc') as hash`);
    expect(result.rows[0]!.hash).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("is not callable by clients", async () => {
    expect(await rejects(asUser(db, ALICE, () => db.query(`select public.hash_invite_token('abc')`)))).toMatch(/permission denied/);
  });
});

describe("create_project", () => {
  it("requires sign-in", async () => {
    expect(await rejects(createProjectAs(null, "anon-game"))).toMatch(/permission denied/);
  });

  it("makes the caller owner and copies the template", async () => {
    const created = await createProjectAs(ALICE, "my-game");
    const projectId = created.rows[0]!.id;

    const membership = await db.query<{ user_id: string; role: string }>(`select user_id, role from public.memberships where project_id = $1`, [projectId]);
    expect(membership.rows).toEqual([{ user_id: ALICE, role: "owner" }]);

    const phases = await db.query<{ name: string; status: string; weight: string }>(
      `select name, status, weight::text from public.phases where project_id = $1 order by "order"`,
      [projectId],
    );
    expect(phases.rows).toEqual([
      { name: "Prototype", status: "current", weight: "1" },
      { name: "Core", status: "upcoming", weight: "2" },
    ]);

    const areas = await db.query<{ name: string; globs: string[]; exclusive: boolean }>(
      `select name, globs, exclusive from public.areas where project_id = $1 order by name`,
      [projectId],
    );
    expect(areas.rows).toEqual([
      { name: "Assets", globs: ["assets/**"], exclusive: true },
      { name: "Shared", globs: ["src/ReplicatedStorage/Shared/**"], exclusive: false },
    ]);

    const events = await db.query<{ type: string; actor_id: string }>(`select type, actor_id from public.events where project_id = $1`, [projectId]);
    expect(events.rows).toEqual([{ type: "project_created", actor_id: ALICE }]);
  });

  it("rejects bad and duplicate slugs", async () => {
    expect(await rejects(createProjectAs(ALICE, "Bad Slug"))).toMatch(/check constraint/);
    await createProjectAs(ALICE, "taken");
    expect(await rejects(createProjectAs(BOB, "taken"))).toMatch(/duplicate key/);
  });
});

describe("get_invite_preview", () => {
  let projectId: string;

  beforeEach(async () => {
    projectId = (await createProjectAs(ALICE, "preview-game")).rows[0]!.id;
  });

  async function preview(token: string) {
    const result = await asUser(db, null, () => db.query<Record<string, unknown>>(`select * from public.get_invite_preview($1)`, [token]));
    return result.rows[0]!;
  }

  it("describes a valid invite to anon without ids", async () => {
    await addInvite(projectId, "valid-token");
    const row = await preview("valid-token");
    expect(row).toEqual({ project_name: "My game", role: "builder", is_valid: true, reason: null });
  });

  it("explains invalid invites", async () => {
    await addInvite(projectId, "expired-token", { expiresIn: "-1 minute" });
    await addInvite(projectId, "revoked-token", { revoked: true });
    await addInvite(projectId, "full-token", { maxUses: 1 });
    await db.query(`update public.invites set uses = 1 where token_hash = public.hash_invite_token('full-token')`);

    expect(await preview("expired-token")).toMatchObject({ is_valid: false, reason: "expired" });
    expect(await preview("revoked-token")).toMatchObject({ is_valid: false, reason: "revoked" });
    expect(await preview("full-token")).toMatchObject({ is_valid: false, reason: "used_up" });
    expect(await preview("missing-token")).toEqual({ project_name: null, role: null, is_valid: false, reason: "not_found" });
  });
});

describe("accept_invite", () => {
  let projectId: string;

  beforeEach(async () => {
    projectId = (await createProjectAs(ALICE, "join-game")).rows[0]!.id;
  });

  const accept = (userId: string | null, token: string) =>
    asUser(db, userId, () => db.query<{ slug: string }>(`select public.accept_invite($1) as slug`, [token]));

  async function invite(token: string) {
    const result = await db.query<{ uses: number }>(`select uses from public.invites where token_hash = public.hash_invite_token($1)`, [token]);
    return result.rows[0]!;
  }

  it("requires sign-in", async () => {
    await addInvite(projectId, "join-token");
    expect(await rejects(accept(null, "join-token"))).toMatch(/permission denied/);
  });

  it("adds a membership, counts the use and logs an event", async () => {
    await addInvite(projectId, "join-token");
    const result = await accept(BOB, "join-token");
    expect(result.rows[0]!.slug).toBe("join-game");

    const membership = await db.query<{ role: string }>(`select role from public.memberships where project_id = $1 and user_id = $2`, [projectId, BOB]);
    expect(membership.rows).toEqual([{ role: "builder" }]);
    expect((await invite("join-token")).uses).toBe(1);

    const events = await db.query<{ type: string }>(`select type from public.events where project_id = $1 and actor_id = $2`, [projectId, BOB]);
    expect(events.rows).toEqual([{ type: "member_joined" }]);
  });

  it("is idempotent for existing members", async () => {
    await addInvite(projectId, "join-token");
    await accept(BOB, "join-token");
    await accept(BOB, "join-token");
    expect((await invite("join-token")).uses).toBe(1);
    const result = await accept(ALICE, "join-token");
    expect(result.rows[0]!.slug).toBe("join-game");
    const role = await db.query<{ role: string }>(`select role from public.memberships where project_id = $1 and user_id = $2`, [projectId, ALICE]);
    expect(role.rows).toEqual([{ role: "owner" }]);
  });

  it("rejects expired, revoked and unknown invites", async () => {
    await addInvite(projectId, "expired-token", { expiresIn: "-1 minute" });
    await addInvite(projectId, "revoked-token", { revoked: true });
    expect(await rejects(accept(BOB, "expired-token"))).toMatch(/expired/);
    expect(await rejects(accept(BOB, "revoked-token"))).toMatch(/expired/);
    expect(await rejects(accept(BOB, "nope"))).toMatch(/not valid/);
  });

  it("respects max_uses across different people", async () => {
    await addInvite(projectId, "single-use", { maxUses: 1 });
    await accept(BOB, "single-use");
    expect(await rejects(accept(CAROL, "single-use"))).toMatch(/expired/);
    expect((await invite("single-use")).uses).toBe(1);
  });
});
