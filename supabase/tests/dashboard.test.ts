import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const BUILDER = "22222222-2222-4222-8222-222222222222";
const PROTOTYPE = "bbbbbbbb-0000-4000-8000-000000000001";
const CORE = "bbbbbbbb-0000-4000-8000-000000000002";
const POLISH = "bbbbbbbb-0000-4000-8000-000000000003";
const LAUNCH = "bbbbbbbb-0000-4000-8000-000000000004";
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

async function latestEvent() {
  const result = await db.query<{ type: string; actor_id: string | null; payload_json: Record<string, unknown> }>(
    `select type, actor_id, payload_json from public.events order by id desc limit 1`,
  );
  return result.rows[0]!;
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
});

describe("seed", () => {
  it("keeps its hand-written task numbers and feed", async () => {
    const task = await db.query<{ number: number }>(`select number from public.tasks where id = $1`, [TASK_46]);
    expect(task.rows[0]!.number).toBe(46);
    const events = await db.query<{ count: number }>(`select count(*)::int as count from public.events`);
    expect(events.rows[0]!.count).toBe(6);
    const changelog = await db.query<{ changelog_md: string }>(`select changelog_md from public.releases where tag = 'v0.4.2'`);
    expect(changelog.rows[0]!.changelog_md).toContain("\n- Team scores");
  });
});

describe("task numbering", () => {
  it("assigns the next number to client-created tasks and ignores a supplied one", async () => {
    const created = await asUser(db, BUILDER, () =>
      db.query<{ number: number }>(`insert into public.tasks (project_id, number, title) values ($1, 1, 'Spoofed number') returning number`, [PROJECT]),
    );
    expect(created.rows[0]!.number).toBe(48);
    const next = await asUser(db, BUILDER, () =>
      db.query<{ number: number }>(`insert into public.tasks (project_id, title) values ($1, 'Another') returning number`, [PROJECT]),
    );
    expect(next.rows[0]!.number).toBe(49);
  });

  it("never changes a task's number or project", async () => {
    await asUser(db, BUILDER, () => db.query(`update public.tasks set number = 999 where id = $1`, [TASK_46]));
    const task = await db.query<{ number: number }>(`select number from public.tasks where id = $1`, [TASK_46]);
    expect(task.rows[0]!.number).toBe(46);
  });
});

describe("event triggers", () => {
  it("logs task creation and status moves with the actor", async () => {
    await asUser(db, BUILDER, () => db.query(`insert into public.tasks (project_id, title) values ($1, 'Grenades')`, [PROJECT]));
    expect(await latestEvent()).toMatchObject({ type: "task_created", actor_id: BUILDER, payload_json: { title: "Grenades", task_number: 48 } });

    await asUser(db, BUILDER, () => db.query(`update public.tasks set status = 'in_progress' where id = $1`, [TASK_46]));
    expect(await latestEvent()).toMatchObject({
      type: "task_moved",
      actor_id: BUILDER,
      payload_json: { title: "Spectator camera", from: "ready", to: "in_progress" },
    });
  });

  it("does not log edits that leave the status alone", async () => {
    const before = await latestEvent();
    await asUser(db, BUILDER, () => db.query(`update public.tasks set "order" = 99 where id = $1`, [TASK_46]));
    expect(await latestEvent()).toEqual(before);
  });

  it("logs claims and releases with the claimant's agent", async () => {
    const claim = await asUser(db, BUILDER, () =>
      db.query<{ id: string }>(
        `insert into public.claims (project_id, task_id, user_id, agent, branch) values ($1, $2, $3, 'codex', 'orx/46-spectator') returning id`,
        [PROJECT, TASK_46, BUILDER],
      ),
    );
    const claimed = await db.query<{ type: string; agent: string }>(`select type, agent from public.events order by id desc limit 1`);
    expect(claimed.rows[0]).toEqual({ type: "claim_started", agent: "codex" });

    await asUser(db, BUILDER, () => db.query(`update public.claims set state = 'released' where id = $1`, [claim.rows[0]!.id]));
    expect((await latestEvent()).type).toBe("claim_released");
  });

  it("logs phase completion once", async () => {
    await asUser(db, OWNER, () => db.query(`update public.phases set status = 'done' where id = $1`, [CORE]));
    expect(await latestEvent()).toMatchObject({ type: "phase_completed", payload_json: { name: "Core gameplay" } });
    const count = async () => (await db.query<{ count: number }>(`select count(*)::int as count from public.events where type = 'phase_completed'`)).rows[0]!.count;
    expect(await count()).toBe(1);
    await asUser(db, OWNER, () => db.query(`update public.phases set name = 'Core' where id = $1`, [CORE]));
    expect(await count()).toBe(1);
  });
});

describe("phase functions", () => {
  it("moves the current phase", async () => {
    await asUser(db, OWNER, () => db.query(`select public.set_current_phase($1)`, [POLISH]));
    const phases = await db.query<{ id: string; status: string }>(`select id, status from public.phases order by "order"`);
    expect(phases.rows.map((phase) => phase.status)).toEqual(["done", "upcoming", "current", "upcoming"]);
  });

  it("lets only owners move the current phase", async () => {
    expect(await rejects(asUser(db, BUILDER, () => db.query(`select public.set_current_phase($1)`, [POLISH])))).toMatch(/Only owners/);
  });

  it("reorders phases in one call", async () => {
    await asUser(db, OWNER, () => db.query(`select public.reorder_phases($1, $2::uuid[])`, [PROJECT, [LAUNCH, PROTOTYPE, CORE, POLISH]]));
    const phases = await db.query<{ id: string }>(`select id from public.phases where project_id = $1 order by "order"`, [PROJECT]);
    expect(phases.rows.map((phase) => phase.id)).toEqual([LAUNCH, PROTOTYPE, CORE, POLISH]);
    expect(
      await rejects(asUser(db, BUILDER, () => db.query(`select public.reorder_phases($1, $2::uuid[])`, [PROJECT, [CORE, PROTOTYPE]]))),
    ).toMatch(/Only owners/);
  });
});
