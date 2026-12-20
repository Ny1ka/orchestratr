import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const AIDAN = "22222222-2222-4222-8222-222222222222";
const NOOR = "33333333-3333-4333-8333-333333333333";
const TASK_46 = "dddddddd-0000-4000-8000-000000000046";
const TASK_42 = "dddddddd-0000-4000-8000-000000000042";
const TASK_DONE = "dddddddd-0000-4000-8000-000000000045";
const AIDAN_CLAIM = "eeeeeeee-0000-4000-8000-000000000047";

let db: PGlite;

type Json = Record<string, unknown>;

async function claim(userId: string, taskId: string, globs: string[] = [], agent = "claude-code"): Promise<Json> {
  const result = await asUser(db, userId, () =>
    db.query<{ result: Json }>(`select public.claim_task($1, $2::public.agent_kind, $3, null, $4::text[]) as result`, [taskId, agent, `orx/test-${taskId.slice(-2)}`, globs]),
  );
  return result.rows[0]!.result;
}

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
  await db.query(`update public.tasks set id = $1 where number = 45`, [TASK_DONE]);
});

describe("claim_task", () => {
  it("claims a free task, opens a lease from its areas and moves the card", async () => {
    const result = await claim(NOOR, TASK_46);
    expect(result).toMatchObject({ status: "claimed", number: 46, title: "Spectator camera", globs: ["src/StarterPlayer/**"] });
    const task = await db.query<{ status: string; assignee_id: string }>(`select status, assignee_id from public.tasks where id = $1`, [TASK_46]);
    expect(task.rows[0]).toEqual({ status: "in_progress", assignee_id: NOOR });
    const event = await db.query<{ type: string; agent: string }>(`select type, agent from public.events order by id desc limit 1`);
    expect(event.rows[0]).toEqual({ type: "claim_started", agent: "claude-code" });
  });

  it("refuses branch names that are not plain orx/ names", async () => {
    for (const branch of ["main", "--upload-pack=evil", "orx/../main", "orx/a.lock", "orx/UPPER"]) {
      const message = await rejects(
        asUser(db, NOOR, () => db.query(`select public.claim_task($1, 'claude-code', $2, null, '{}')`, [TASK_46, branch])),
      );
      expect(message).toBe("Branch names must look like orx/42-short-title");
    }
  });

  it("uses explicit globs when given", async () => {
    const result = await claim(NOOR, TASK_46, ["src/StarterPlayer/Spectate/**"]);
    expect(result.globs).toEqual(["src/StarterPlayer/Spectate/**"]);
  });

  it("names the claimant and suggests a free task when taken", async () => {
    const result = await claim(AIDAN, TASK_42);
    expect(result).toMatchObject({ status: "taken", claimant: "Nia Wanjiru", branch: "orx/42-bomb-timer" });
    expect(result.suggestion).toMatchObject({ number: 46, title: "Spectator camera" });
  });

  it("recognises your own claim", async () => {
    expect(await claim(OWNER, TASK_42)).toMatchObject({ status: "already_yours", branch: "orx/42-bomb-timer" });
  });

  it("refuses done tasks with a suggestion", async () => {
    expect(await claim(AIDAN, TASK_DONE)).toMatchObject({ status: "unavailable", reason: "done" });
  });

  it("locks exclusive areas to one claim", async () => {
    const assets = "cccccccc-0000-4000-8000-000000000005";
    const [first, second] = await db.query<{ id: string }>(`select id from public.tasks where number in (21, 15) order by number`).then((r) => r.rows);
    await db.query(`update public.tasks set area_ids = $1::uuid[] where id = any($2::uuid[])`, [[assets], [first!.id, second!.id]]);
    expect(await claim(AIDAN, first!.id)).toMatchObject({ status: "claimed" });
    expect(await claim(NOOR, second!.id)).toMatchObject({ status: "area_locked", area: "Assets", claimant: "Aidan Kim" });
  });

  it("locks overlapping asset areas: the whole Assets area and one asset inside it", async () => {
    const assets = "cccccccc-0000-4000-8000-000000000005";
    const areas = await db.query<{ id: string; name: string }>(
      `insert into public.areas (project_id, name, globs, exclusive) values
         ($1, 'Assets/Map', '{assets/Map.rbxm,assets/Map.rbxmx,assets/Map/**}', true),
         ($1, 'Assets/Lobby', '{assets/Lobby.rbxm,assets/Lobby.rbxmx,assets/Lobby/**}', true)
       returning id, name`,
      [PROJECT],
    );
    const map = areas.rows.find((area) => area.name === "Assets/Map")!.id;
    const lobby = areas.rows.find((area) => area.name === "Assets/Lobby")!.id;
    const [whole, mapTask, lobbyTask] = await db
      .query<{ id: string }>(`select id from public.tasks where number in (14, 15, 16) order by number`)
      .then((r) => r.rows);
    await db.query(`update public.tasks set area_ids = $1::uuid[] where id = $2`, [[assets], whole!.id]);
    await db.query(`update public.tasks set area_ids = $1::uuid[] where id = $2`, [[map], mapTask!.id]);
    await db.query(`update public.tasks set area_ids = $1::uuid[] where id = $2`, [[lobby], lobbyTask!.id]);

    expect(await claim(AIDAN, mapTask!.id)).toMatchObject({ status: "claimed" });
    expect(await claim(NOOR, lobbyTask!.id)).toMatchObject({ status: "claimed" });
    expect(await claim(OWNER, whole!.id)).toMatchObject({ status: "area_locked", claimant: expect.any(String) });
  });

  it("decides glob overlap like the CLI does", async () => {
    const overlap = async (a: string[], b: string[]) =>
      (await db.query<{ v: boolean }>(`select public.globs_may_overlap($1::text[], $2::text[]) as v`, [a, b])).rows[0]!.v;
    expect(await overlap(["assets/**"], ["assets/Map.rbxm"])).toBe(true);
    expect(await overlap(["assets/Map.rbxm"], ["assets/Lobby.rbxm"])).toBe(false);
    expect(await overlap(["assets/Map/**"], ["assets/Map.rbxm"])).toBe(false);
    expect(await overlap(["assets/Map.rbxm"], ["assets/Map.rbxm"])).toBe(true);
    expect(await overlap(["src/Round/**"], ["src/**"])).toBe(true);
  });

  it("keeps the glob helpers closed to anon, like every other function", async () => {
    const can = async (role: string, fn: string) =>
      (await db.query<{ v: boolean }>(`select has_function_privilege($1, $2, 'execute') as v`, [role, fn])).rows[0]!.v;
    for (const fn of ["public.globs_may_overlap(text[], text[])", "public.glob_literal_prefix(text)"]) {
      expect(await can("anon", fn)).toBe(false);
      expect(await can("authenticated", fn)).toBe(true);
    }
  });

  it("refuses viewers and strangers", async () => {
    const viewer = "44444444-4444-4444-8444-444444444444";
    await db.query(`insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', 'v@example.com')`, [viewer]);
    await db.query(`insert into public.memberships (project_id, user_id, role) values ($1, $2, 'viewer')`, [PROJECT, viewer]);
    expect(await rejects(claim(viewer, TASK_46))).toMatch(/Only builders/);
  });
});

describe("heartbeat, declare_files and release", () => {
  it("renews only your own claims", async () => {
    await db.query(`update public.claims set last_heartbeat = now() - interval '1 hour'`);
    const touched = await asUser(db, AIDAN, () => db.query<{ n: number }>(`select public.heartbeat($1::uuid[]) as n`, [[AIDAN_CLAIM, "eeeeeeee-0000-4000-8000-000000000042"]]));
    expect(touched.rows[0]!.n).toBe(1);
  });

  it("merges declared globs into the lease", async () => {
    const globs = await asUser(db, AIDAN, () =>
      db.query<{ g: string[] }>(`select public.declare_files($1, $2::text[]) as g`, [AIDAN_CLAIM, ["src/StarterGui/Hud/**", "src/StarterGui/Scoreboard/**"]]),
    );
    expect(globs.rows[0]!.g).toEqual(["src/StarterGui/Hud/**", "src/StarterGui/Scoreboard/**"]);
    expect(await rejects(asUser(db, NOOR, () => db.query(`select public.declare_files($1, '{x}')`, [AIDAN_CLAIM])))).toMatch(/No active claim/);
  });

  it("releases a claim, drops its lease and frees the task", async () => {
    await asUser(db, AIDAN, () => db.query(`select public.release_claim($1)`, [AIDAN_CLAIM]));
    const claimRow = await db.query<{ state: string }>(`select state from public.claims where id = $1`, [AIDAN_CLAIM]);
    expect(claimRow.rows[0]!.state).toBe("released");
    expect((await db.query(`select 1 from public.leases where claim_id = $1`, [AIDAN_CLAIM])).rows).toHaveLength(0);
    const task = await db.query<{ status: string; assignee_id: string | null }>(`select status, assignee_id from public.tasks where number = 47`);
    expect(task.rows[0]).toEqual({ status: "ready", assignee_id: null });
    expect(await claim(NOOR, task.rows.length ? (await db.query<{ id: string }>(`select id from public.tasks where number = 47`)).rows[0]!.id : "")).toMatchObject({ status: "claimed" });
  });
});

describe("reads", () => {
  it("reports active work with globs", async () => {
    const work = await asUser(db, NOOR, () => db.query<{ w: Json[] }>(`select public.active_work($1) as w`, [PROJECT]));
    expect(work.rows[0]!.w.map((entry) => entry.number)).toEqual([39, 42, 47]);
    expect(work.rows[0]!.w[1]).toMatchObject({ user_name: "Nia Wanjiru", agent: "claude-code", globs: ["src/ReplicatedStorage/Shared/Combat/**"] });
  });

  it("lists tasks with ready ones first", async () => {
    const tasks = await asUser(db, NOOR, () => db.query<{ t: Json[] }>(`select public.list_tasks($1, array['ready','backlog']::public.task_status[]) as t`, [PROJECT]));
    expect(tasks.rows[0]!.t[0]).toMatchObject({ number: 46, status: "ready", areas: ["Client"], claimed_by: null });
  });

  it("builds project context", async () => {
    const context = await asUser(db, NOOR, () => db.query<{ c: Json }>(`select public.project_context($1) as c`, [PROJECT]));
    expect(context.rows[0]!.c).toMatchObject({ project: { name: "Blockstrike", version: "v0.4.2" }, my_role: "builder" });
    const stranger = await asUser(db, "99999999-9999-4999-8999-999999999999", () => db.query<{ c: Json | null }>(`select public.project_context($1) as c`, [PROJECT]));
    expect(stranger.rows[0]!.c).toBeNull();
  });
});

describe("sync reports, contracts, progress and merges", () => {
  it("logs an event only when the sync state changes", async () => {
    const insert = (result: string) =>
      asUser(db, AIDAN, () =>
        db.query(`insert into public.sync_reports (project_id, claim_id, base_sha, result, details_json) values ($1, $2, 'abc', $3, $4)`, [
          PROJECT,
          AIDAN_CLAIM,
          result,
          JSON.stringify({ files: ["a.luau", "b.luau"], area: "StarterGui/Scoreboard" }),
        ]),
      );
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from public.events where type like 'sync_%'`)).rows[0]!.n;
    const before = await count();
    await insert("overlap");
    await insert("overlap");
    expect(await count()).toBe(before + 1);
    await insert("conflict");
    expect(await count()).toBe(before + 2);
    const latest = await db.query<{ type: string; payload_json: Json }>(`select type, payload_json from public.events order by id desc limit 1`);
    expect(latest.rows[0]).toMatchObject({ type: "sync_conflict", payload_json: { files: 2, title: "Round-end scoreboard UI" } });
  });

  it("records contract changes and lets others acknowledge them", async () => {
    await asUser(db, AIDAN, () =>
      db.query(`insert into public.contract_changes (project_id, claim_id, kind, name, summary) values ($1, $2, 'remote_event', 'RoundEnded', 'Now sends scores')`, [
        PROJECT,
        AIDAN_CLAIM,
      ]),
    );
    const context = await asUser(db, NOOR, () => db.query<{ c: { contract_changes: Json[] } }>(`select public.project_context($1) as c`, [PROJECT]));
    const change = context.rows[0]!.c.contract_changes[0]!;
    expect(change).toMatchObject({ name: "RoundEnded", by: "Aidan Kim", acknowledged: false });
    await asUser(db, NOOR, () => db.query(`select public.acknowledge_contract_changes($1::uuid[])`, [[change.id]]));
    const after = await asUser(db, NOOR, () => db.query<{ c: { contract_changes: Json[] } }>(`select public.project_context($1) as c`, [PROJECT]));
    expect(after.rows[0]!.c.contract_changes[0]).toMatchObject({ acknowledged: true });
    expect((await db.query<{ type: string }>(`select type from public.events where type = 'contract_changed'`)).rows).toHaveLength(1);
  });

  it("stores a progress note on your claim only", async () => {
    await asUser(db, AIDAN, () => db.query(`select public.log_progress($1, '  Wiring scores to the UI  ')`, [AIDAN_CLAIM]));
    const note = await db.query<{ progress_note: string }>(`select progress_note from public.claims where id = $1`, [AIDAN_CLAIM]);
    expect(note.rows[0]!.progress_note).toBe("Wiring scores to the UI");
    expect(await rejects(asUser(db, NOOR, () => db.query(`select public.log_progress($1, 'x')`, [AIDAN_CLAIM])))).toMatch(/No active claim/);
  });

  it("queues a merge once, moves the card to review and logs it", async () => {
    const first = await asUser(db, AIDAN, () => db.query<{ p: number }>(`select public.request_merge($1) as p`, [AIDAN_CLAIM]));
    const again = await asUser(db, AIDAN, () => db.query<{ p: number }>(`select public.request_merge($1) as p`, [AIDAN_CLAIM]));
    expect(first.rows[0]!.p).toBe(2);
    expect(again.rows[0]!.p).toBe(2);
    expect((await db.query<{ status: string }>(`select status from public.tasks where number = 47`)).rows[0]!.status).toBe("in_review");
    expect((await db.query<{ type: string }>(`select type from public.events order by id desc limit 1`)).rows[0]!.type).toBe("merge_queued");
  });

  it("cancels a queued merge when the claim is released", async () => {
    await asUser(db, AIDAN, () => db.query(`select public.request_merge($1)`, [AIDAN_CLAIM]));
    await asUser(db, AIDAN, () => db.query(`select public.release_claim($1)`, [AIDAN_CLAIM]));
    const entries = await db.query<{ state: string }>(`select state from public.merge_queue where claim_id = $1`, [AIDAN_CLAIM]);
    expect(entries.rows).toEqual([{ state: "cancelled" }]);
  });
});
