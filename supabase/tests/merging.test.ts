import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const AIDAN = "22222222-2222-4222-8222-222222222222";
const NOOR = "33333333-3333-4333-8333-333333333333";
const RECOIL_CLAIM = "eeeeeeee-0000-4000-8000-000000000039";
const SCOREBOARD_CLAIM = "eeeeeeee-0000-4000-8000-000000000047";
const BOMB_CLAIM = "eeeeeeee-0000-4000-8000-000000000042";

let db: PGlite;
type Json = Record<string, unknown>;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

async function nextJob(lockSeconds = 60): Promise<Json | null> {
  const result = await asService(db, () => db.query<{ job: Json | null }>(`select public.merge_queue_next($1) as job`, [lockSeconds]));
  return result.rows[0]!.job;
}

async function link(): Promise<void> {
  await asService(db, () => db.query(`update public.projects set repo_full_name = 'demo/blockstrike' where id = $1`, [PROJECT]));
  await asService(db, () => db.query(`select public.link_github_installation($1, 4242)`, [PROJECT]));
}

async function entryOf(claimId: string): Promise<Json> {
  const result = await db.query<Json>(`select * from public.merge_queue where claim_id = $1 order by created_at desc limit 1`, [claimId]);
  return result.rows[0]!;
}

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
});

describe("GitHub link", () => {
  it("can't be set by owners directly", async () => {
    const message = await rejects(asUser(db, OWNER, () => db.query(`update public.projects set github_installation_id = 1 where id = $1`, [PROJECT])));
    expect(message).toContain("permission denied");
    const version = await rejects(asUser(db, OWNER, () => db.query(`update public.projects set current_version = '9.9.9' where id = $1`, [PROJECT])));
    expect(version).toContain("permission denied");
  });

  it("still lets owners edit project details", async () => {
    await asUser(db, OWNER, () => db.query(`update public.projects set name = 'Blockstrike 2' where id = $1`, [PROJECT]));
    const row = await db.query<{ name: string }>(`select name from public.projects where id = $1`, [PROJECT]);
    expect(row.rows[0]!.name).toBe("Blockstrike 2");
  });

  it("is dropped when the repo changes", async () => {
    await link();
    await asService(db, () => db.query(`update public.projects set github_protection = 'on' where id = $1`, [PROJECT]));
    await asUser(db, OWNER, () => db.query(`update public.projects set repo_full_name = 'demo/other' where id = $1`, [PROJECT]));
    const row = await db.query<Json>(`select github_installation_id, github_protection from public.projects where id = $1`, [PROJECT]);
    expect(row.rows[0]).toEqual({ github_installation_id: null, github_protection: null });
  });

  it("keeps the worker functions away from signed-in users", async () => {
    const message = await rejects(asUser(db, OWNER, () => db.query(`select public.merge_queue_next(60)`)));
    expect(message).toContain("permission denied");
    const inbox = await rejects(asUser(db, OWNER, () => db.query(`select * from public.github_inbox`)));
    expect(inbox).toContain("permission denied");
  });

  it("unlinks every project on an uninstall", async () => {
    await link();
    const result = await asService(db, () => db.query<{ n: number }>(`select public.forget_github_installation(4242) as n`));
    expect(result.rows[0]!.n).toBe(1);
  });
});

describe("merge queue worker functions", () => {
  it("hands out nothing until the project is linked to GitHub", async () => {
    expect(await nextJob()).toBeNull();
    await link();
    const job = await nextJob();
    expect(job).toMatchObject({
      state: "queued",
      pr_number: 61,
      attempts: 0,
      project: { id: PROJECT, repo: "demo/blockstrike", default_branch: "main", installation_id: 4242 },
      claim: { id: RECOIL_CLAIM, branch: "orx/39-recoil", user_id: NOOR, agent: "claude-code" },
      task: { number: 39, title: "Weapon recoil patterns" },
    });
  });

  it("locks a job while it is worked on and only hands out the head of each queue", async () => {
    await link();
    await asUser(db, AIDAN, () => db.query(`select public.request_merge($1)`, [SCOREBOARD_CLAIM]));
    expect(await nextJob()).not.toBeNull();
    expect(await nextJob()).toBeNull();
    await db.query(`update public.merge_queue set locked_until = now() - interval '1 second'`);
    const again = await nextJob();
    expect(again).toMatchObject({ claim: { id: RECOIL_CLAIM }, attempts: 0 });
  });

  it("finishes a merge: claim merged, task done, lease gone, queue compacted, event logged", async () => {
    await link();
    expect(await asUser(db, AIDAN, () => db.query<{ p: number }>(`select public.request_merge($1) as p`, [SCOREBOARD_CLAIM]))).toMatchObject({ rows: [{ p: 2 }] });
    const job = (await nextJob())!;
    await asService(db, () => db.query(`select public.merge_queue_finish($1, 'abc1234')`, [job.id]));

    expect(await entryOf(RECOIL_CLAIM)).toMatchObject({ state: "merged", merged_sha: "abc1234", locked_until: null });
    expect(await entryOf(SCOREBOARD_CLAIM)).toMatchObject({ state: "queued", position: 1 });
    const claim = await db.query<{ state: string }>(`select state from public.claims where id = $1`, [RECOIL_CLAIM]);
    expect(claim.rows[0]!.state).toBe("merged");
    const task = await db.query<{ status: string }>(`select status from public.tasks where number = 39`);
    expect(task.rows[0]!.status).toBe("done");
    const leases = await db.query(`select 1 from public.leases where claim_id = $1`, [RECOIL_CLAIM]);
    expect(leases.rows).toHaveLength(0);
    const events = await db.query<{ type: string; actor_id: string; payload_json: Json }>(
      `select type, actor_id, payload_json from public.events where type in ('merged', 'task_moved', 'claim_released') and payload_json->>'task_number' = '39'`,
    );
    expect(events.rows).toEqual([
      { type: "merged", actor_id: NOOR, payload_json: expect.objectContaining({ task_number: 39, branch: "orx/39-recoil", pr_number: 61, sha: "abc1234" }) },
    ]);

    const last = await asUser(db, AIDAN, () => db.query<{ value: Json }>(`select public.last_merge($1) as value`, [PROJECT]));
    expect(last.rows[0]!.value).toMatchObject({ number: 39, by: "Noor Okafor", sha: "abc1234" });
  });

  it("bounces with a report and moves the card back to In progress", async () => {
    await link();
    const job = (await nextJob())!;
    const report = { reason: "conflict", files: ["src/Shared/Combat/Damage.luau"], hunks: {}, other_tasks: [{ number: 42 }] };
    await asService(db, () => db.query(`select public.merge_queue_bounce($1, $2)`, [job.id, JSON.stringify(report)]));
    expect(await entryOf(RECOIL_CLAIM)).toMatchObject({ state: "bounced", report_json: report });
    const task = await db.query<{ status: string }>(`select status from public.tasks where number = 39`);
    expect(task.rows[0]!.status).toBe("in_progress");
    const event = await db.query<{ payload_json: Json }>(`select payload_json from public.events where type = 'merge_bounced'`);
    expect(event.rows[0]!.payload_json).toMatchObject({ task_number: 39, reason: "conflict", files: 1 });

    const mine = await asUser(db, NOOR, () => db.query<{ value: Json[] }>(`select public.my_merge_status($1) as value`, [PROJECT]));
    expect(mine.rows[0]!.value[0]).toMatchObject({ state: "bounced", report: { reason: "conflict" } });
    const theirs = await asUser(db, AIDAN, () => db.query<{ value: Json[] }>(`select public.my_merge_status($1) as value`, [PROJECT]));
    expect(theirs.rows[0]!.value).toEqual([]);

    const requeued = await asUser(db, NOOR, () => db.query<{ p: number }>(`select public.request_merge($1) as p`, [RECOIL_CLAIM]));
    expect(requeued.rows[0]!.p).toBe(1);
    expect(await entryOf(RECOIL_CLAIM)).toMatchObject({ state: "queued" });
  });

  it("refuses to finish or bounce an entry twice", async () => {
    await link();
    const job = (await nextJob())!;
    await asService(db, () => db.query(`select public.merge_queue_finish($1, 'abc')`, [job.id]));
    expect(await rejects(asService(db, () => db.query(`select public.merge_queue_bounce($1, '{}')`, [job.id])))).toBe("Merge queue entry is not live");
  });

  it("records pull requests merged outside the queue", async () => {
    const result = await asService(db, () =>
      db.query<{ ok: boolean }>(`select public.mark_branch_merged($1, 'orx/42-bomb-timer', 'def5678', 70) as ok`, [PROJECT]),
    );
    expect(result.rows[0]!.ok).toBe(true);
    const claim = await db.query<{ state: string }>(`select state from public.claims where id = $1`, [BOMB_CLAIM]);
    expect(claim.rows[0]!.state).toBe("merged");
    const unknown = await asService(db, () => db.query<{ ok: boolean }>(`select public.mark_branch_merged($1, 'orx/999-nope', 'x', 1) as ok`, [PROJECT]));
    expect(unknown.rows[0]!.ok).toBe(false);
  });

  it("cancels a queued entry and compacts the queue when its claim is released", async () => {
    await asUser(db, AIDAN, () => db.query(`select public.request_merge($1)`, [SCOREBOARD_CLAIM]));
    await asUser(db, NOOR, () => db.query(`select public.release_claim($1)`, [RECOIL_CLAIM]));
    expect(await entryOf(RECOIL_CLAIM)).toMatchObject({ state: "cancelled" });
    expect(await entryOf(SCOREBOARD_CLAIM)).toMatchObject({ state: "queued", position: 1 });
  });
});

describe("releases", () => {
  it("records a tag once, updates the version and logs the release", async () => {
    const record = () =>
      asService(db, () =>
        db.query<{ ok: boolean }>(`select public.record_release($1, 'v0.5.0', 'aaa111', '- Bomb timer (#42)', 'v0.4.2', 7, '{42,39}', true) as ok`, [PROJECT]),
      );
    expect((await record()).rows[0]!.ok).toBe(true);
    expect((await record()).rows[0]!.ok).toBe(false);
    const project = await db.query<{ current_version: string }>(`select current_version from public.projects where id = $1`, [PROJECT]);
    expect(project.rows[0]!.current_version).toBe("v0.5.0");
    const release = await db.query<Json>(`select previous_tag, files_changed, task_numbers from public.releases where tag = 'v0.5.0'`);
    expect(release.rows[0]).toEqual({ previous_tag: "v0.4.2", files_changed: 7, task_numbers: [42, 39] });
    const events = await db.query<{ payload_json: Json }>(`select payload_json from public.events where type = 'release_created' and actor_id is null order by id desc limit 1`);
    expect(events.rows[0]!.payload_json).toEqual({ tag: "v0.5.0", sha: "aaa111", tasks: 2 });
  });

  it("leaves the version alone for an older tag", async () => {
    await asService(db, () => db.query(`select public.record_release($1, 'v0.3.9', 'bbb', '', null, 0, '{}', false)`, [PROJECT]));
    const project = await db.query<{ current_version: string }>(`select current_version from public.projects where id = $1`, [PROJECT]);
    expect(project.rows[0]!.current_version).toBe("v0.4.2");
  });
});
