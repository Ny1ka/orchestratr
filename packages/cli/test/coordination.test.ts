import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readState } from "../src/config";
import { createFixture, commitFile, git, timerWith, writeFile, type Fixture } from "./fixture";

let f: Fixture;

beforeEach(async () => {
  f = await createFixture();
});

afterEach(() => {
  f?.cleanup();
});

async function claimOk(person: Fixture["nia"], task: number, globs: string[] = []) {
  const outcome = await person.coordinator.claim(task, globs);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome;
}

describe("claim", () => {
  it("claims a task, creates its worktree on a pushed orx/ branch and opens a lease", async () => {
    const { claim, overlaps } = await claimOk(f.nia, 1);
    expect(claim.branch).toBe("orx/1-round-timer");
    expect(claim.globs).toEqual(["src/Round/**"]);
    expect(overlaps).toEqual([]);
    expect(existsSync(join(claim.worktreePath, "src/Round/Timer.lua"))).toBe(true);
    expect(git(claim.worktreePath, "branch", "--show-current")).toBe("orx/1-round-timer");
    expect(git(f.root, "--git-dir", f.origin, "branch", "--list", "orx/*")).toContain("orx/1-round-timer");
    expect(git(f.nia.dir, "status", "--porcelain")).toBe("");

    const work = await f.nia.api.activeWork(f.config.projectId);
    expect(work).toMatchObject([{ number: 1, user_name: "nia", agent: "claude-code", branch: "orx/1-round-timer" }]);
    const tasks = await f.nia.api.listTasks(f.config.projectId);
    expect(tasks.find((task) => task.number === 1)).toMatchObject({ status: "in_progress", claimed_by: "nia" });
  });

  it("returns the same worktree when you claim your own task again", async () => {
    const first = await claimOk(f.nia, 1);
    const second = await claimOk(f.nia, 1);
    expect(second.reused).toBe(true);
    expect(second.claim.worktreePath).toBe(first.claim.worktreePath);
  });

  it("names who holds a task and suggests a free one", async () => {
    await claimOk(f.nia, 1);
    const outcome = await f.omar.coordinator.claim(1);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.message).toContain("already claimed by nia on orx/1-round-timer");
    expect(outcome.suggestion).toMatchObject({ number: 2 });
  });

  it("keeps exclusive areas to one claim at a time", async () => {
    await claimOk(f.nia, 4);
    const outcome = await f.omar.coordinator.claim(5);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.message).toContain("Studio area is exclusive and nia holds it");
  });

  it("warns both people once when their leases overlap", async () => {
    await claimOk(f.nia, 1);
    const omar = await claimOk(f.omar, 2);
    expect(omar.overlaps).toHaveLength(1);
    expect(omar.overlaps[0]).toContain("Overlap with nia in Round");

    const fresh = await f.nia.coordinator.checkAllLeaseOverlaps();
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toContain("Overlap with omar in Round");
    expect(await f.nia.coordinator.checkAllLeaseOverlaps()).toEqual([]);

    const reports = await f.server.db.query<{ result: string }>(`select result from public.sync_reports order by created_at`);
    expect(reports.rows.map((row) => row.result)).toEqual(["overlap", "overlap"]);
    const events = await f.server.db.query<{ type: string }>(`select type from public.events where type = 'sync_overlap'`);
    expect(events.rows.length).toBeGreaterThanOrEqual(1);
  });

  it("clears the overlap on the dashboard when the other claim is released", async () => {
    await claimOk(f.nia, 1);
    const omar = await claimOk(f.omar, 2);
    await f.nia.coordinator.checkAllLeaseOverlaps();
    await f.omar.coordinator.release();
    expect(await f.nia.coordinator.checkAllLeaseOverlaps()).toEqual([]);
    const latest = await f.server.db.query<{ result: string }>(
      `select r.result from public.sync_reports r join public.claims c on c.id = r.claim_id where c.user_id = $1 order by r.created_at desc limit 1`,
      [f.nia.userId],
    );
    expect(latest.rows[0]!.result).toBe("clean");
    expect(omar.claim.number).toBe(2);
  });

  it("widens the lease with declared files and warns about the new overlap", async () => {
    await claimOk(f.nia, 1);
    const omar = await claimOk(f.omar, 3);
    expect(omar.overlaps).toEqual([]);
    const declared = await f.omar.coordinator.declareFiles(["src/Round/Timer.lua"]);
    expect([...declared.globs].sort()).toEqual(["src/Round/Timer.lua", "src/UI/**"]);
    expect(declared.overlaps[0]).toContain("Overlap with nia");
  });

  it("releases the claim when its worktree can't be created", async () => {
    git(f.nia.dir, "checkout", "--quiet", "-b", "orx/1-round-timer");
    await expect(f.nia.coordinator.claim(1)).rejects.toThrow(/Could not create the worktree for #1, so the claim was released/);
    expect(await f.nia.api.activeWork(f.config.projectId)).toEqual([]);
    expect(readState(f.nia.repo).claims).toEqual({});
  });

  it("refuses viewers", async () => {
    const { Coordinator } = await import("../src/coordinator");
    const { VIC } = await import("./fixture");
    const viewer = new Coordinator(f.nia.repo, f.config, f.server.apiFor(VIC), "human");
    await expect(viewer.claim(1)).rejects.toThrow(/Only builders/);
  });
});

describe("sync", () => {
  it("reports clean, pushes the branch and records the report", async () => {
    const { claim } = await claimOk(f.nia, 1);
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(1, "local line1 = 100"));
    const report = await f.nia.coordinator.sync();
    expect(report.result).toBe("clean");
    expect(report.pushed).toBe(true);
    expect(git(claim.worktreePath, "rev-parse", "HEAD")).toBe(git(f.root, "--git-dir", f.origin, "rev-parse", claim.branch));
    const stored = await f.server.db.query<{ result: string; details_json: { files: string[] } }>(`select result, details_json from public.sync_reports where claim_id = $1`, [claim.claimId]);
    expect(stored.rows).toMatchObject([{ result: "clean", details_json: { files: [] } }]);
  });

  it("rebases a clean worktree onto a main that moved", async () => {
    const { claim } = await claimOk(f.nia, 1);
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(1, "local line1 = 100"));
    f.advanceMain("README.md", "# Blockstrike\n\nNow with rounds.\n");
    const report = await f.nia.coordinator.sync();
    expect(report).toMatchObject({ result: "clean", rebased: true, behindBy: 0 });
    expect(readFileSync(join(claim.worktreePath, "README.md"), "utf8")).toContain("Now with rounds.");
  });

  it("leaves uncommitted work alone and says why it did not rebase", async () => {
    const { claim } = await claimOk(f.nia, 1);
    f.advanceMain("README.md", "# Moved\n");
    writeFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(2, "local wip = true"));
    const report = await f.nia.coordinator.sync();
    expect(report.rebased).toBe(false);
    expect(report.behindBy).toBe(1);
    expect(report.summary).toContain("not rebased: you have uncommitted changes");
    expect(readFileSync(join(claim.worktreePath, "src/Round/Timer.lua"), "utf8")).toContain("local wip = true");
  });

  it("finds a textual conflict with another active branch and returns the hunks", async () => {
    const nia = await claimOk(f.nia, 1);
    commitFile(nia.claim.worktreePath, "src/Round/Timer.lua", timerWith(3, "local line3 = 'nia'"));
    await f.nia.coordinator.sync();

    const omar = await claimOk(f.omar, 2);
    commitFile(omar.claim.worktreePath, "src/Round/Timer.lua", timerWith(3, "local line3 = 'omar'"));
    const report = await f.omar.coordinator.sync();
    expect(report.result).toBe("conflict");
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]).toMatchObject({ against: "orx/1-round-timer", files: ["src/Round/Timer.lua"] });
    expect(report.conflicts[0]!.hunks["src/Round/Timer.lua"]).toMatch(/<<<<<<< [\s\S]*'omar'[\s\S]*=======[\s\S]*'nia'[\s\S]*>>>>>>> /);
    expect(report.summary).toContain("Conflict in 1 file with orx/1-round-timer");

    const events = await f.server.db.query<{ type: string }>(`select type from public.events where type = 'sync_conflict'`);
    expect(events.rows).toHaveLength(1);
  });

  it("reports an overlap when both branches change one file without conflicting", async () => {
    const nia = await claimOk(f.nia, 1);
    commitFile(nia.claim.worktreePath, "src/Round/Timer.lua", timerWith(1, "local line1 = 'nia'"));
    await f.nia.coordinator.sync();

    const omar = await claimOk(f.omar, 2);
    commitFile(omar.claim.worktreePath, "src/Round/Timer.lua", timerWith(11, "local line11 = 'omar'"));
    const report = await f.omar.coordinator.sync();
    expect(report.result).toBe("overlap");
    expect(report.overlaps).toEqual([{ against: "orx/1-round-timer", claimId: nia.claim.claimId, files: ["src/Round/Timer.lua"] }]);
    expect(report.conflicts).toEqual([]);
  });

  it("finds a conflict with main, aborts the rebase and leaves the worktree usable", async () => {
    const { claim } = await claimOk(f.nia, 1);
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(5, "local line5 = 'branch'"));
    f.advanceMain("src/Round/Timer.lua", timerWith(5, "local line5 = 'main'"));
    const report = await f.nia.coordinator.sync();
    expect(report.result).toBe("conflict");
    expect(report.rebased).toBe(false);
    expect(report.conflicts[0]).toMatchObject({ against: "main", files: ["src/Round/Timer.lua"] });
    expect(git(claim.worktreePath, "status", "--porcelain")).toBe("");
    expect(existsSync(join(f.nia.repo.commonDir, "worktrees"))).toBe(true);
    expect(git(claim.worktreePath, "rev-parse", "--abbrev-ref", "HEAD")).toBe(claim.branch);
  });

  it("never passes a teammate's unsafe branch name to git", async () => {
    const { isSafeBranchName } = await import("../src/sync");
    expect(isSafeBranchName("orx/42-bomb-timer")).toBe(true);
    for (const bad of ["--upload-pack=x", "main", "orx/../main", "orx/x.lock", "orx/a//b", "orx/"]) expect(isSafeBranchName(bad)).toBe(false);
    await claimOk(f.nia, 1);
    const omar = await claimOk(f.omar, 2);
    await f.server.db.query(`update public.claims set branch = '--output=/tmp/pwned' where user_id = $1`, [f.nia.userId]);
    commitFile(omar.claim.worktreePath, "src/Round/Timer.lua", timerWith(2, "x"));
    const report = await f.omar.coordinator.sync();
    expect(report.overlaps).toEqual([]);
    expect(report.conflicts).toEqual([]);
  });

  it("flags changes outside the lease", async () => {
    const { claim } = await claimOk(f.nia, 1);
    commitFile(claim.worktreePath, "src/UI/Shop.lua", "return { open = true }\n");
    const report = await f.nia.coordinator.sync();
    expect(report.outsideLease).toEqual(["src/UI/Shop.lua"]);
    expect(report.summary).toContain("Changed outside your lease: src/UI/Shop.lua");
  });
});

describe("done and release", () => {
  it("refuses uncommitted changes and empty branches, then joins the merge queue", async () => {
    const { claim } = await claimOk(f.nia, 1);
    await expect(f.nia.coordinator.done()).rejects.toThrow(/no commits beyond main/);
    writeFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(1, "dirty"));
    await expect(f.nia.coordinator.done()).rejects.toThrow(/Commit or discard your changes first: src\/Round\/Timer.lua/);
    git(claim.worktreePath, "commit", "--quiet", "--no-verify", "-am", "Timer");
    const result = await f.nia.coordinator.done();
    expect(result.position).toBe(1);
    const task = await f.server.db.query<{ status: string }>(`select status from public.tasks where id = $1`, [f.taskIds[1]]);
    expect(task.rows[0]!.status).toBe("in_review");
    expect(git(f.root, "--git-dir", f.origin, "rev-parse", claim.branch)).toBe(git(claim.worktreePath, "rev-parse", "HEAD"));
  });

  it("refuses to queue a branch with a conflict", async () => {
    const { claim } = await claimOk(f.nia, 1);
    commitFile(claim.worktreePath, "src/Round/Timer.lua", timerWith(5, "local line5 = 'branch'"));
    f.advanceMain("src/Round/Timer.lua", timerWith(5, "local line5 = 'main'"));
    await expect(f.nia.coordinator.done()).rejects.toThrow(/Conflict in 1 file with main/);
  });

  it("releases the claim, frees the task and removes a clean worktree", async () => {
    const { claim } = await claimOk(f.nia, 1);
    const result = await f.nia.coordinator.release();
    expect(result.removedWorktree).toBe(true);
    expect(existsSync(claim.worktreePath)).toBe(false);
    expect(readState(f.nia.repo).claims).toEqual({});
    expect(await f.nia.api.activeWork(f.config.projectId)).toEqual([]);
    const outcome = await f.omar.coordinator.claim(1);
    expect(outcome.ok).toBe(true);
  });

  it("keeps a worktree that has uncommitted work", async () => {
    const { claim } = await claimOk(f.nia, 1);
    writeFile(claim.worktreePath, "src/Round/New.lua", "wip\n");
    const result = await f.nia.coordinator.release();
    expect(result.removedWorktree).toBe(false);
    expect(existsSync(join(claim.worktreePath, "src/Round/New.lua"))).toBe(true);
  });

  it("forgets local claims that were released somewhere else", async () => {
    const { claim } = await claimOk(f.nia, 1);
    await f.nia.api.releaseClaim(claim.claimId);
    const context = await f.nia.coordinator.context();
    expect(context.my_claims).toEqual([]);
  });

  it("keeps leases alive with heartbeats", async () => {
    const { claim } = await claimOk(f.nia, 1);
    await f.server.db.query(`update public.claims set last_heartbeat = now() - interval '1 hour' where id = $1`, [claim.claimId]);
    expect(await f.nia.coordinator.heartbeat()).toBe(1);
    const row = await f.server.db.query<{ fresh: boolean }>(`select last_heartbeat > now() - interval '1 minute' as fresh from public.claims where id = $1`, [claim.claimId]);
    expect(row.rows[0]!.fresh).toBe(true);
  });
});
