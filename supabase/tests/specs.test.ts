import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createAuthUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const BUILDER = "22222222-2222-4222-8222-222222222222";
const VIEWER = "44444444-4444-4444-8444-444444444444";
const LONER = "55555555-5555-4555-8555-555555555555";

let db: PGlite;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

type Summary = {
  phases_added: number;
  phases_replaced: number;
  tasks_added: number;
  tasks_advanced: number;
  tasks_unchanged: number;
  tasks_moved: number;
  tasks_removed: number;
  tasks_kept: number;
  phases_removed: number;
};

async function importAs(userId: string, projectId: string, plan: unknown, spec: unknown = null, replaceEarlier?: boolean): Promise<Summary> {
  const result = await asUser(db, userId, () =>
    replaceEarlier === undefined
      ? db.query<{ summary: Summary }>(`select public.import_project_plan($1, $2::jsonb, $3::jsonb) as summary`, [projectId, JSON.stringify(plan), spec ? JSON.stringify(spec) : null])
      : db.query<{ summary: Summary }>(`select public.import_project_plan($1, $2::jsonb, $3::jsonb, $4) as summary`, [
          projectId,
          JSON.stringify(plan),
          spec ? JSON.stringify(spec) : null,
          replaceEarlier,
        ]),
  );
  return result.rows[0]!.summary;
}

async function task(title: string): Promise<{ status: string; spec_key: string | null; phase: string | null } | undefined> {
  const result = await db.query<{ status: string; spec_key: string | null; phase: string | null }>(
    `select t.status::text, t.spec_key, p.name as phase from public.tasks t left join public.phases p on p.id = t.phase_id
     where t.project_id = $1 and t.title = $2`,
    [PROJECT, title],
  );
  return result.rows[0];
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await createAuthUser(db, VIEWER, "vic");
  await createAuthUser(db, LONER, "lone");
  await db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'viewer')`, [PROJECT, VIEWER]);
});

describe("import_project_plan", () => {
  const plan = {
    phases: [
      {
        key: "core-gameplay",
        name: "Core gameplay",
        tasks: [
          { key: "hit-markers-and-sounds", title: "hit markers and sounds", description: "", status: "done" },
          { key: "bomb-plant-and-defuse-timer", title: "Bomb plant and defuse timer", description: "", status: "done" },
          { key: "spectator-camera", title: "Spectator camera", description: "", status: "backlog" },
        ],
      },
      { key: "m5-live-ops", name: "M5 Live ops", tasks: [{ key: "daily-quests", title: "Daily quests", description: "Rotate three quests a day.", status: "ready" }] },
    ],
  };

  it("adds what's new, moves matching tasks forward, and leaves claimed work and going backwards alone", async () => {
    const summary = await importAs(BUILDER, PROJECT, plan, { source: "upload", path: "SPEC.md", content: "# Spec" });
    expect(summary).toMatchObject({ phases_added: 1, tasks_added: 1, tasks_advanced: 1, tasks_unchanged: 2 });

    expect(await task("Hit markers and sounds")).toMatchObject({ status: "done", spec_key: "hit-markers-and-sounds" });
    // Claimed (task 42 has an active claim): untouched. Ready → Backlog would go backwards: untouched.
    expect((await task("Bomb plant and defuse timer"))!.status).toBe("in_progress");
    expect((await task("Spectator camera"))!.status).toBe("ready");
    expect(await task("Daily quests")).toMatchObject({ status: "ready", phase: "M5 Live ops" });

    const spec = await asUser(db, VIEWER, () => db.query<{ path: string; content: string }>(`select path, content from public.project_specs`));
    expect(spec.rows).toEqual([{ path: "SPEC.md", content: "# Spec" }]);
  });

  it("doesn't duplicate anything when imported again, and logs one line instead of one per task", async () => {
    await importAs(OWNER, PROJECT, plan);
    const before = await db.query<{ count: number }>(`select count(*)::int as count from public.tasks where project_id = $1`, [PROJECT]);
    const again = await importAs(OWNER, PROJECT, plan);
    expect(again).toMatchObject({ tasks_added: 0, phases_added: 0 });
    const after = await db.query<{ count: number }>(`select count(*)::int as count from public.tasks where project_id = $1`, [PROJECT]);
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
    const events = await db.query<{ type: string; count: number }>(
      `select type, count(*)::int as count from public.events where project_id = $1 and type in ('spec_imported', 'task_created', 'task_moved') group by type`,
      [PROJECT],
    );
    expect(events.rows).toEqual([{ type: "spec_imported", count: 2 }]);
  });

  it("replaces a new project's empty template phases and sets the phase statuses from the tasks", async () => {
    const created = await asUser(db, LONER, () =>
      db.query<{ id: string }>(
        `select id from public.create_project('Racer', 'racer', null, 'main', 'roblox', $1::jsonb, '[]'::jsonb)`,
        [JSON.stringify([{ name: "Prototype", weight: 1 }, { name: "Polish", weight: 1 }])],
      ),
    );
    const racer = created.rows[0]!.id;
    const summary = await importAs(LONER, racer, {
      phases: [
        { key: "m0", name: "M0 Basics", tasks: [{ key: "car", title: "Car", status: "done" }] },
        { key: "m1", name: "M1 Tracks", tasks: [{ key: "track", title: "Track", status: "ready" }] },
        { key: "m2", name: "M2 Shop", tasks: [{ key: "shop", title: "Shop", status: "backlog" }] },
      ],
    });
    expect(summary.phases_replaced).toBe(2);
    // An empty phase added after the first import survives the next one.
    await db.query(`insert into public.phases (project_id, name, "order", weight, status) values ($1, 'Beta', 9, 1, 'upcoming')`, [racer]);
    const second = await importAs(LONER, racer, { phases: [{ key: "m0", name: "M0 Basics", tasks: [{ key: "car", title: "Car", status: "done" }] }] });
    expect(second.phases_replaced).toBe(0);
    const phases = await db.query<{ name: string; status: string }>(`select name, status::text from public.phases where project_id = $1 order by "order"`, [racer]);
    expect(phases.rows).toEqual([
      { name: "M0 Basics", status: "done" },
      { name: "M1 Tracks", status: "current" },
      { name: "M2 Shop", status: "upcoming" },
      { name: "Beta", status: "upcoming" },
    ]);
  });

  it("is for owners and builders, and refuses an empty plan", async () => {
    expect(await rejects(importAs(VIEWER, PROJECT, plan))).toMatch(/Only owners and builders/);
    expect(await rejects(importAs(LONER, PROJECT, plan))).toMatch(/Only owners and builders/);
    expect(await rejects(importAs(OWNER, PROJECT, { phases: [] }))).toMatch(/no phases or tasks/);
    expect(await rejects(asUser(db, OWNER, () => db.query(`insert into public.project_specs (project_id, source, content) values ($1, 'upload', 'x')`, [PROJECT])))).toMatch(
      /permission denied/,
    );
  });
});

describe("reading a spec again (replace_earlier)", () => {
  const item = (title: string, status = "backlog", description = "") => ({ key: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title, description, status });
  // What an older reader made of a spec: one phase, named after a heading that wasn't a phase.
  const earlier = {
    phases: [
      {
        key: "16-first-playable-sprint",
        name: "16. First playable sprint",
        tasks: [item("Build the test arena", "ready"), item("Add a training dummy"), item("Vague old item"), item("Started item")],
      },
    ],
  };
  const reread = {
    phases: [
      { key: "stage-0-feel-lab", name: "Stage 0: Feel lab", tasks: [item("Build the test arena", "ready", "Flat arena with blast zones."), item("Add a training dummy")] },
      { key: "stage-1-slice", name: "Stage 1: Slice", tasks: [item("Results screen")] },
    ],
  };
  const handMade = async () => (await db.query<{ count: number }>(`select count(*)::int as count from public.tasks where project_id = $1 and spec_key is null`, [PROJECT])).rows[0]!.count;
  const phaseOrder = async () =>
    (await db.query<{ name: string }>(`select name from public.phases where project_id = $1 order by "order", id`, [PROJECT])).rows.map((row) => row.name);

  it("only adds when importing again normally, as before", async () => {
    await importAs(OWNER, PROJECT, earlier);
    const summary = await importAs(OWNER, PROJECT, reread);
    expect(summary).toMatchObject({ tasks_added: 1, tasks_moved: 0, tasks_removed: 0, phases_removed: 0 });
    expect((await task("Add a training dummy"))!.phase).toBe("16. First playable sprint");
    expect(await task("Vague old item")).toBeDefined();
  });

  it("moves earlier tasks to their new phases, removes untouched ones it no longer has, and keeps started work", async () => {
    await importAs(OWNER, PROJECT, earlier);
    const before = await handMade();
    await db.query(`update public.tasks set status = 'in_progress' where project_id = $1 and title = 'Started item'`, [PROJECT]);

    const summary = await importAs(BUILDER, PROJECT, reread, { source: "upload", path: "SPEC.md", content: "# Spec" }, true);
    expect(summary).toMatchObject({ phases_added: 2, tasks_added: 1, tasks_moved: 2, tasks_removed: 1, tasks_kept: 1, phases_removed: 0 });

    expect(await task("Build the test arena")).toMatchObject({ phase: "Stage 0: Feel lab", status: "ready" });
    const arena = await db.query<{ description: string }>(`select description from public.tasks where project_id = $1 and title = 'Build the test arena'`, [PROJECT]);
    expect(arena.rows[0]!.description).toBe("Flat arena with blast zones.");
    expect((await task("Add a training dummy"))!.phase).toBe("Stage 0: Feel lab");
    expect(await task("Vague old item")).toBeUndefined();
    // Someone started it: kept where it was, so its phase stays too.
    expect(await task("Started item")).toMatchObject({ status: "in_progress", phase: "16. First playable sprint" });
    // Tasks made by hand are never touched.
    expect(await handMade()).toBe(before);
    // The spec's phases come first, in its order.
    expect((await phaseOrder()).slice(0, 2)).toEqual(["Stage 0: Feel lab", "Stage 1: Slice"]);
  });

  it("removes an earlier phase once nothing is left in it, and keeps claimed or assigned tasks", async () => {
    await importAs(OWNER, PROJECT, earlier);
    await db.query(`update public.tasks set assignee_id = $2 where project_id = $1 and title = 'Started item'`, [PROJECT, BUILDER]);
    let summary = await importAs(OWNER, PROJECT, reread, null, true);
    expect(summary).toMatchObject({ tasks_removed: 1, tasks_kept: 1, phases_removed: 0 });

    await db.query(`update public.tasks set assignee_id = null where project_id = $1 and title = 'Started item'`, [PROJECT]);
    summary = await importAs(OWNER, PROJECT, reread, null, true);
    expect(summary).toMatchObject({ tasks_removed: 1, tasks_kept: 0, phases_removed: 1, tasks_added: 0, tasks_moved: 0 });
    expect(await phaseOrder()).not.toContain("16. First playable sprint");
  });

  it("is still for owners and builders only", async () => {
    await importAs(OWNER, PROJECT, earlier);
    expect(await rejects(importAs(VIEWER, PROJECT, reread, null, true))).toMatch(/Only owners and builders/);
    expect(await task("Vague old item")).toBeDefined();
  });
});

describe("mark_setup_seen", () => {
  it("records pages a member has seen, privately, and ignores everyone else", async () => {
    await asUser(db, BUILDER, () => db.query(`select public.mark_setup_seen($1, 'board'), public.mark_setup_seen($1, 'board'), public.mark_setup_seen($1, 'nonsense')`, [PROJECT]));
    await asUser(db, LONER, () => db.query(`select public.mark_setup_seen($1, 'board')`, [PROJECT]));
    const mine = await asUser(db, BUILDER, () => db.query<{ mark: string }>(`select mark from public.setup_marks`));
    expect(mine.rows).toEqual([{ mark: "board" }]);
    const others = await asUser(db, OWNER, () => db.query(`select mark from public.setup_marks`));
    expect(others.rows).toEqual([]);
  });
});
