import type { TaskStatus } from "@orchestratr/core";
import type { ProjectSnapshot, TaskRow } from "@/lib/types";

/** The seeded demo project as in-memory rows, for the development-only preview routes. */
export function demoSnapshot(now: Date = new Date()): ProjectSnapshot {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const users = {
    nia: { id: "u-nia", github_login: "nia-w", display_name: "Nia Wanjiru", avatar_url: null },
    aidan: { id: "u-aidan", github_login: "aidank", display_name: "Aidan Kim", avatar_url: null },
    noor: { id: "u-noor", github_login: "noor-o", display_name: "Noor Okafor", avatar_url: null },
  };
  const phase = { prototype: "p-1", core: "p-2", polish: "p-3", launch: "p-4" };
  const area = { server: "a-server", client: "a-client", shared: "a-shared", ui: "a-ui", assets: "a-assets" };

  let order = 0;
  const task = (number: number, title: string, status: TaskStatus, phaseId: string, areaIds: string[] = [], assigneeId: string | null = null): TaskRow => ({
    id: `t-${number}`,
    number,
    title,
    description: "",
    status,
    order: order++,
    phase_id: phaseId,
    area_ids: areaIds,
    assignee_id: assigneeId,
    updated_at: ago(60),
  });

  const tasks: TaskRow[] = [
    ...["Rojo project layout", "Spawn and respawn loop", "Basic movement tuning", "Test map blockout", "Hitscan weapon prototype", "Team assignment", "Round state machine", "Debug HUD"].map(
      (title, index) => task(index + 1, title, "done", phase.prototype, [area.server]),
    ),
    task(42, "Bomb plant and defuse timer", "in_progress", phase.core, [area.shared], users.nia.id),
    task(39, "Weapon recoil patterns", "in_review", phase.core, [area.shared], users.noor.id),
    task(47, "Round-end scoreboard UI", "in_progress", phase.core, [area.ui], users.aidan.id),
    task(44, "Buy menu economy", "in_progress", phase.core, [area.server]),
    task(46, "Spectator camera", "ready", phase.core, [area.client]),
    ...(
      [
        [9, "Damage and armor model"],
        [10, "Ammo and reload"],
        [11, "Kill feed"],
        [12, "Team scores"],
        [13, "Round timer"],
        [45, "Ammo pickups"],
      ] as const
    ).map(([number, title]) => task(number, title, "done", phase.core, [area.shared])),
    ...["Hit markers and sounds", "Weapon view models", "Map lighting pass", "Settings menu", "Crosshair options", "Performance budget"].map((title, index) =>
      task(14 + index, title, "backlog", phase.polish),
    ),
    ...["Analytics events", "Store page assets", "Moderation tools", "Launch checklist"].map((title, index) => task(20 + index, title, "backlog", phase.launch)),
  ];

  return {
    project: {
      id: "demo",
      name: "Blockstrike",
      slug: "blockstrike",
      repo_full_name: "example/blockstrike",
      default_branch: "main",
      template: "roblox",
      current_version: "v0.4.2",
    },
    members: [
      { role: "owner", joined_at: ago(60 * 24 * 30), user: users.nia },
      { role: "builder", joined_at: ago(60 * 24 * 29), user: users.aidan },
      { role: "builder", joined_at: ago(60 * 24 * 28), user: users.noor },
    ],
    phases: [
      { id: phase.prototype, name: "Prototype", order: 0, weight: 1, target_date: "2026-11-30", status: "done" },
      { id: phase.core, name: "Core gameplay", order: 1, weight: 1, target_date: "2027-01-10", status: "current" },
      { id: phase.polish, name: "Polish", order: 2, weight: 1, target_date: "2027-01-24", status: "upcoming" },
      { id: phase.launch, name: "Launch", order: 3, weight: 1, target_date: "2027-02-01", status: "upcoming" },
    ],
    areas: [
      { id: area.assets, name: "Assets", globs: ["assets/**"], exclusive: true },
      { id: area.client, name: "Client", globs: ["src/StarterPlayer/**"], exclusive: false },
      { id: area.server, name: "Server", globs: ["src/ServerScriptService/**"], exclusive: false },
      { id: area.shared, name: "Shared", globs: ["src/ReplicatedStorage/Shared/**"], exclusive: false },
      { id: area.ui, name: "UI", globs: ["src/StarterGui/**"], exclusive: false },
    ],
    tasks,
    claims: [
      { id: "c-42", task_id: "t-42", user_id: users.nia.id, agent: "claude-code", branch: "orx/42-bomb-timer", started_at: ago(38), last_heartbeat: ago(2) },
      { id: "c-39", task_id: "t-39", user_id: users.noor.id, agent: "claude-code", branch: "orx/39-recoil", started_at: ago(65), last_heartbeat: ago(20) },
      { id: "c-47", task_id: "t-47", user_id: users.aidan.id, agent: "codex", branch: "orx/47-scoreboard", started_at: ago(12), last_heartbeat: ago(1) },
    ],
    syncReports: [
      {
        claim_id: "c-42",
        result: "overlap",
        details_json: { files: ["src/ReplicatedStorage/Shared/Combat/Damage.luau", "src/ReplicatedStorage/Shared/Combat/Weapons.luau"] },
        created_at: ago(9),
      },
      { claim_id: "c-47", result: "clean", details_json: {}, created_at: ago(5) },
    ],
    mergeQueue: [{ claim_id: "c-39", position: 1, state: "queued" }],
    events: [
      { id: 6, type: "merged", actor_id: users.aidan.id, payload_json: { task_number: 45, branch: "orx/45-ammo-pickups" }, created_at: ago(4) },
      { id: 5, type: "sync_overlap", actor_id: users.nia.id, payload_json: { area: "Shared/Combat", files: 2 }, created_at: ago(9) },
      { id: 4, type: "claim_started", actor_id: users.aidan.id, payload_json: { title: "Round-end scoreboard UI" }, created_at: ago(12) },
      { id: 3, type: "claim_started", actor_id: users.nia.id, payload_json: { title: "Bomb plant and defuse timer" }, created_at: ago(38) },
      { id: 2, type: "claim_started", actor_id: users.noor.id, payload_json: { title: "Weapon recoil patterns" }, created_at: ago(65) },
      { id: 1, type: "release_created", actor_id: null, payload_json: { tag: "v0.4.2" }, created_at: ago(120) },
    ],
  };
}
