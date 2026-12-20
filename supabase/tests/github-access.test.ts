import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createTestDatabase } from "./harness";

const PROJECT = "aaaaaaaa-0000-4000-8000-000000000001";
const OWNER = "11111111-1111-4111-8111-111111111111";
const BUILDER = "22222222-2222-4222-8222-222222222222";

let db: PGlite;

async function rejects(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the statement to fail");
}

const save = (installations: unknown) =>
  asService(db, () => db.query(`select public.save_github_access($1, $2::jsonb)`, [OWNER, JSON.stringify(installations)]));

beforeEach(async () => {
  db = await createTestDatabase({ seed: true });
});

describe("save_github_access", () => {
  it("replaces what a person can reach, shared repos included", async () => {
    await save([
      { id: 77, account: "nia-w", owned: true, repos: [] },
      { id: 55, account: "sam", owned: false, repos: [{ fullName: "sam/coop", defaultBranch: "trunk", private: true, admin: false }] },
    ]);
    await save([{ id: 55, account: "sam", owned: false, repos: [{ fullName: "sam/other", defaultBranch: "main", private: false, admin: true }] }]);

    const installations = await db.query<{ installation_id: number; owned: boolean }>(
      `select installation_id, owned from public.github_installations where user_id = $1`,
      [OWNER],
    );
    expect(installations.rows).toEqual([{ installation_id: 55, owned: false }]);
    const access = await db.query<{ repo_full_name: string; admin: boolean }>(`select repo_full_name, admin from public.github_repo_access where user_id = $1`, [OWNER]);
    expect(access.rows).toEqual([{ repo_full_name: "sam/other", admin: true }]);
  });

  it("is for the github-link function only, and shared repos stay private to it", async () => {
    expect(await rejects(asUser(db, OWNER, () => db.query(`select public.save_github_access($1, '[]'::jsonb)`, [OWNER])))).toMatch(/permission denied/);
    await save([{ id: 55, account: "sam", owned: false, repos: [{ fullName: "sam/coop", defaultBranch: "main", private: true, admin: false }] }]);
    expect(await rejects(asUser(db, OWNER, () => db.query(`select * from public.github_repo_access`)))).toMatch(/permission denied/);
  });
});

describe("connect_project_repo", () => {
  it("leaves branch protection off, and says why, when a collaborator who isn't an admin links the repo", async () => {
    await asService(db, () => db.query(`select public.connect_project_repo($1, 'sam/coop', 'main', 55, false)`, [PROJECT]));
    const row = await db.query<{ github_protection: string; github_protection_note: string; github_installation_id: number }>(
      `select github_protection, github_protection_note, github_installation_id from public.projects where id = $1`,
      [PROJECT],
    );
    expect(row.rows[0]).toMatchObject({ github_protection: "unavailable", github_installation_id: 55 });
    expect(row.rows[0]!.github_protection_note).toMatch(/Only an admin/);

    await asService(db, () => db.query(`select public.connect_project_repo($1, 'sam/coop', 'main', 55, true)`, [PROJECT]));
    const admin = await db.query<{ github_protection: string | null }>(`select github_protection from public.projects where id = $1`, [PROJECT]);
    expect(admin.rows[0]!.github_protection).toBeNull();
    expect(await rejects(asUser(db, BUILDER, () => db.query(`select public.connect_project_repo($1, 'x/y', 'main', 1, true)`, [PROJECT])))).toMatch(
      /permission denied/,
    );
  });
});
