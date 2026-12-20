import { describe, expect, it } from "vitest";
import { asUser, createTestDatabase } from "./harness";

describe("migrations and seed", () => {
  it("apply cleanly and seed the demo project", async () => {
    const db = await createTestDatabase({ seed: true });
    const tasks = await db.query<{ count: number }>("select count(*)::int as count from public.tasks");
    expect(tasks.rows[0]?.count).toBe(29);
    const users = await db.query<{ display_name: string }>("select display_name from public.users order by display_name");
    expect(users.rows.map((row) => row.display_name)).toEqual(["Aidan Kim", "Nia Wanjiru", "Noor Okafor"]);
  });

  it("hides projects from non-members", async () => {
    const db = await createTestDatabase({ seed: true });
    const owner = "11111111-1111-4111-8111-111111111111";
    const stranger = "99999999-9999-4999-8999-999999999999";
    const asOwner = await asUser(db, owner, () => db.query("select id from public.projects"));
    expect(asOwner.rows).toHaveLength(1);
    const asStranger = await asUser(db, stranger, () => db.query("select id from public.projects"));
    expect(asStranger.rows).toHaveLength(0);
  });
});
