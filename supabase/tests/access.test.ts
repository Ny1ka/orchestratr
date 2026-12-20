import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createAuthUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const BUILDER = "22222222-2222-4222-8222-222222222222";
const OTHER_BUILDER = "33333333-3333-4333-8333-333333333333";
const VIEWER = "44444444-4444-4444-8444-444444444444";
const STRANGER = "99999999-9999-4999-8999-999999999999";
const CURRENT_PHASE = "bbbbbbbb-0000-4000-8000-000000000002";
const TASK_42 = "dddddddd-0000-4000-8000-000000000042";
const TASK_46 = "dddddddd-0000-4000-8000-000000000046";
const BUILDER_CLAIM = "eeeeeeee-0000-4000-8000-000000000047";
const OWNER_CLAIM = "eeeeeeee-0000-4000-8000-000000000042";

let db: PGlite;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

async function countAs(userId: string | null, table: string): Promise<number> {
  const result = await asUser(db, userId, () => db.query<{ count: number }>(`select count(*)::int as count from public.${table}`));
  return result.rows[0]!.count;
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await createAuthUser(db, VIEWER, "vic");
  await createAuthUser(db, STRANGER, "stranger");
  await db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'viewer')`, [PROJECT, VIEWER]);
});

const PROJECT_TABLES = [
  "projects",
  "memberships",
  "phases",
  "areas",
  "tasks",
  "claims",
  "leases",
  "sync_reports",
  "merge_queue",
  "releases",
  "events",
];

describe("read access", () => {
  it("shows a non-member nothing", async () => {
    for (const table of [...PROJECT_TABLES, "invites", "contract_changes"]) {
      expect(await countAs(STRANGER, table), table).toBe(0);
    }
  });

  it("lets a viewer read every project table except invites", async () => {
    for (const table of PROJECT_TABLES) {
      expect(await countAs(VIEWER, table), table).toBeGreaterThan(0);
    }
    expect(await countAs(VIEWER, "invites")).toBe(0);
    expect(await countAs(OWNER, "invites")).toBe(1);
  });

  it("gives anon no table access at all", async () => {
    for (const table of [...PROJECT_TABLES, "users", "invites"]) {
      expect(await rejects(countAs(null, table)), table).toMatch(/permission denied/);
    }
  });

  it("shows users only to people who share a project", async () => {
    expect(await countAs(STRANGER, "users")).toBe(1);
    expect(await countAs(VIEWER, "users")).toBe(4);
  });
});

describe("task and phase writes", () => {
  it("blocks a viewer from writing tasks", async () => {
    await asUser(db, VIEWER, async () => {
      const updated = await db.query(`update public.tasks set title = 'x' where id = $1 returning id`, [TASK_46]);
      expect(updated.rows).toHaveLength(0);
      expect(
        await rejects(db.query(`insert into public.tasks (project_id, number, title) values ($1, 900, 'Nope')`, [PROJECT])),
      ).toMatch(/row-level security/);
    });
  });

  it("lets a builder write tasks but not phases, areas or invites", async () => {
    await asUser(db, BUILDER, async () => {
      const updated = await db.query(`update public.tasks set status = 'in_progress' where id = $1 returning id`, [TASK_46]);
      expect(updated.rows).toHaveLength(1);
      const phase = await db.query(`update public.phases set name = 'x' where id = $1 returning id`, [CURRENT_PHASE]);
      expect(phase.rows).toHaveLength(0);
      expect(
        await rejects(db.query(`insert into public.areas (project_id, name) values ($1, 'Mine')`, [PROJECT])),
      ).toMatch(/row-level security/);
      expect(
        await rejects(
          db.query(
            `insert into public.invites (project_id, token_hash, role, expires_at, created_by) values ($1, repeat('a', 64), 'builder', now() + interval '1 day', $2)`,
            [PROJECT, BUILDER],
          ),
        ),
      ).toMatch(/row-level security/);
    });
  });

  it("lets an owner manage phases, areas and memberships", async () => {
    await asUser(db, OWNER, async () => {
      expect((await db.query(`update public.phases set name = 'Gameplay' where id = $1 returning id`, [CURRENT_PHASE])).rows).toHaveLength(1);
      expect((await db.query(`insert into public.areas (project_id, name) values ($1, 'Docs') returning id`, [PROJECT])).rows).toHaveLength(1);
      expect(
        (await db.query(`update public.memberships set role = 'builder' where user_id = $1 returning user_id`, [VIEWER])).rows,
      ).toHaveLength(1);
    });
  });

  it("does not let a builder promote themselves", async () => {
    await asUser(db, BUILDER, async () => {
      const updated = await db.query(`update public.memberships set role = 'owner' where user_id = $1 returning user_id`, [BUILDER]);
      expect(updated.rows).toHaveLength(0);
    });
  });

  it("does not let anyone insert a project or membership directly", async () => {
    await asUser(db, STRANGER, async () => {
      expect(
        await rejects(db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'owner')`, [PROJECT, STRANGER])),
      ).toMatch(/row-level security/);
      expect(await rejects(db.query(`insert into public.projects (name, slug) values ('Mine', 'mine')`))).toMatch(/row-level security/);
    });
  });
});

describe("claims", () => {
  it("lets a builder claim only as themselves", async () => {
    await asUser(db, BUILDER, async () => {
      expect(
        await rejects(
          db.query(`insert into public.claims (project_id, task_id, user_id, branch) values ($1, $2, $3, 'orx/46-spectator')`, [
            PROJECT,
            TASK_46,
            OWNER,
          ]),
        ),
      ).toMatch(/row-level security/);
      const inserted = await db.query(
        `insert into public.claims (project_id, task_id, user_id, agent, branch) values ($1, $2, $3, 'codex', 'orx/46-spectator') returning id`,
        [PROJECT, TASK_46, BUILDER],
      );
      expect(inserted.rows).toHaveLength(1);
    });
  });

  it("does not let a viewer claim", async () => {
    await asUser(db, VIEWER, async () => {
      expect(
        await rejects(
          db.query(`insert into public.claims (project_id, task_id, user_id, branch) values ($1, $2, $3, 'orx/46')`, [PROJECT, TASK_46, VIEWER]),
        ),
      ).toMatch(/row-level security/);
    });
  });

  it("allows only one active claim per task", async () => {
    await asUser(db, BUILDER, async () => {
      expect(
        await rejects(
          db.query(`insert into public.claims (project_id, task_id, user_id, branch) values ($1, $2, $3, 'orx/42-again')`, [
            PROJECT,
            TASK_42,
            BUILDER,
          ]),
        ),
      ).toMatch(/claims_one_active_per_task_idx/);
    });
  });

  it("does not let a builder change someone else's claim", async () => {
    await asUser(db, BUILDER, async () => {
      const updated = await db.query(`update public.claims set state = 'released' where id = $1 returning id`, [OWNER_CLAIM]);
      expect(updated.rows).toHaveLength(0);
    });
  });

  it("limits leases, sync reports and contract changes to the claim owner", async () => {
    await asUser(db, OTHER_BUILDER, async () => {
      expect(
        await rejects(db.query(`insert into public.leases (project_id, claim_id, globs) values ($1, $2, '{src/**}')`, [PROJECT, BUILDER_CLAIM])),
      ).toMatch(/row-level security/);
      expect(
        await rejects(
          db.query(`insert into public.sync_reports (project_id, claim_id, base_sha, result) values ($1, $2, 'abc', 'clean')`, [
            PROJECT,
            BUILDER_CLAIM,
          ]),
        ),
      ).toMatch(/row-level security/);
      expect(
        await rejects(
          db.query(`insert into public.contract_changes (project_id, claim_id, kind, name) values ($1, $2, 'remote_event', 'Fire')`, [
            PROJECT,
            BUILDER_CLAIM,
          ]),
        ),
      ).toMatch(/row-level security/);
    });
    await asUser(db, BUILDER, async () => {
      const lease = await db.query(`insert into public.leases (project_id, claim_id, globs) values ($1, $2, '{src/**}') returning id`, [
        PROJECT,
        BUILDER_CLAIM,
      ]);
      expect(lease.rows).toHaveLength(1);
    });
  });

  it("rejects rows that point across projects", async () => {
    const other = await db.query<{ id: string }>(
      `insert into public.projects (name, slug) values ('Other', 'other') returning id`,
    );
    const otherProjectId = other.rows[0]!.id;
    expect(
      await rejects(
        db.query(`insert into public.leases (project_id, claim_id, globs) values ($1, $2, '{}')`, [otherProjectId, BUILDER_CLAIM]),
      ),
    ).toMatch(/foreign key/);
    expect(
      await rejects(
        db.query(`insert into public.claims (project_id, task_id, user_id, branch) values ($1, $2, $3, 'orx/x')`, [
          otherProjectId,
          TASK_46,
          BUILDER,
        ]),
      ),
    ).toMatch(/foreign key/);
  });
});

describe("events", () => {
  it("cannot be written by any client, so the feed cannot be spoofed", async () => {
    for (const userId of [OWNER, BUILDER, VIEWER]) {
      await asUser(db, userId, async () => {
        expect(
          await rejects(db.query(`insert into public.events (project_id, actor_id, type) values ($1, $2, 'merged')`, [PROJECT, userId])),
        ).toMatch(/permission denied/);
      });
    }
  });

  it("logs invite creation through a trigger", async () => {
    await asUser(db, OWNER, () =>
      db.query(
        `insert into public.invites (project_id, token_hash, role, expires_at, created_by) values ($1, repeat('f', 64), 'builder', now() + interval '1 day', $2)`,
        [PROJECT, OWNER],
      ),
    );
    const events = await db.query<{ actor_id: string }>(`select actor_id from public.events where type = 'invite_created' and actor_id is not null`);
    expect(events.rows).toEqual([{ actor_id: OWNER }]);
  });
});

describe("ownership and identity", () => {
  it("keeps at least one owner", async () => {
    await asUser(db, OWNER, async () => {
      expect(await rejects(db.query(`update public.memberships set role = 'builder' where user_id = $1`, [OWNER]))).toMatch(/at least one owner/);
      expect(await rejects(db.query(`delete from public.memberships where user_id = $1`, [OWNER]))).toMatch(/at least one owner/);
      await db.query(`update public.memberships set role = 'owner' where user_id = $1`, [BUILDER]);
      const demoted = await db.query(`update public.memberships set role = 'builder' where user_id = $1 returning user_id`, [OWNER]);
      expect(demoted.rows).toHaveLength(1);
    });
  });

  it("still lets a whole project be deleted", async () => {
    await asUser(db, OWNER, () => db.query(`delete from public.projects where id = $1`, [PROJECT]));
    expect((await db.query(`select 1 from public.memberships where project_id = $1`, [PROJECT])).rows).toHaveLength(0);
  });

  it("lets people rename themselves but not change their GitHub login", async () => {
    await asUser(db, BUILDER, async () => {
      const renamed = await db.query(`update public.users set display_name = 'Aidan K.' where id = $1 returning id`, [BUILDER]);
      expect(renamed.rows).toHaveLength(1);
      expect(await rejects(db.query(`update public.users set github_login = 'nia-w' where id = $1`, [BUILDER]))).toMatch(/permission denied/);
    });
  });

  it("does not let an owner move a membership to another user", async () => {
    await asUser(db, OWNER, async () => {
      expect(
        await rejects(db.query(`update public.memberships set user_id = $1 where user_id = $2`, [STRANGER, VIEWER])),
      ).toMatch(/permission denied/);
    });
  });
});

describe("invites", () => {
  it("lets an owner insert only well-formed invites as themselves", async () => {
    await asUser(db, OWNER, async () => {
      const insert = (createdBy: string, role: string, hash: string, uses = 0) =>
        db.query(
          `insert into public.invites (project_id, token_hash, role, expires_at, created_by, uses) values ($1, $2, $3, now() + interval '1 day', $4, $5) returning id`,
          [PROJECT, hash, role, createdBy, uses],
        );
      expect(await rejects(insert(BUILDER, "builder", "b".repeat(64)))).toMatch(/row-level security/);
      expect(await rejects(insert(OWNER, "builder", "c".repeat(64), 5))).toMatch(/row-level security/);
      expect(await rejects(insert(OWNER, "owner", "d".repeat(64)))).toMatch(/check constraint/);
      expect(await rejects(insert(OWNER, "builder", "not-a-hash"))).toMatch(/check constraint/);
      expect((await insert(OWNER, "viewer", "e".repeat(64))).rows).toHaveLength(1);
    });
  });
});
