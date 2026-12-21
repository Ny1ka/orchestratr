import type { GitHubIssueRow, GitHubMilestoneRow, GitHubPullRow, SetupFacts, TaskStatus } from "@orchestratr/core";
import type { EventRow, PeopleActivity, ProjectSnapshot, ReleaseRow, TaskRow } from "@/lib/types";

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

  // The same work as GitHub issues and milestones: what a project connected to GitHub shows.
  const repoUrl = "https://github.com/example/blockstrike";
  const people = { nia: { login: "nia-w", avatar_url: null }, aidan: { login: "aidank", avatar_url: null }, noor: { login: "noor-o", avatar_url: null } };
  const milestoneOf: Record<string, number> = { [phase.prototype]: 1, [phase.core]: 2, [phase.polish]: 3, [phase.launch]: 4 };
  const assigneesOf: Record<number, GitHubIssueRow["assignees"]> = { 42: [people.nia], 47: [people.aidan], 39: [people.noor] };
  const labelsOf: Record<number, GitHubIssueRow["labels"]> = { 42: [{ name: "gameplay", color: "1d76db" }], 39: [{ name: "weapons", color: "e99695" }], 46: [{ name: "good first issue", color: "7057ff" }], 44: [{ name: "economy", color: "0e8a16" }] };
  const issues: GitHubIssueRow[] = tasks.map((entry) => ({
    number: entry.number,
    title: entry.title,
    state: entry.status === "done" ? "closed" : "open",
    state_reason: entry.status === "done" ? "completed" : null,
    html_url: `${repoUrl}/issues/${entry.number}`,
    author_login: "nia-w",
    assignees: assigneesOf[entry.number] ?? [],
    labels: labelsOf[entry.number] ?? [],
    milestone_number: entry.phase_id ? (milestoneOf[entry.phase_id] ?? null) : null,
    comments: entry.number % 4,
    created_at: ago(60 * 24 * 10),
    updated_at: ago(entry.number),
    closed_at: entry.status === "done" ? ago(60 * 24) : null,
  }));
  const pulls: GitHubPullRow[] = [
    { number: 48, title: "Recoil patterns per weapon", state: "open", merged: false, draft: false, html_url: `${repoUrl}/pull/48`, author_login: "noor-o", closes: [39], created_at: ago(300), updated_at: ago(20) },
  ];
  const milestone = (number: number, title: string, state: "open" | "closed", dueInDays: number | null): GitHubMilestoneRow => ({
    number,
    title,
    description: "",
    state,
    due_on: dueInDays === null ? null : new Date(now.getTime() + dueInDays * 86_400_000).toISOString(),
    open_issues: issues.filter((issue) => issue.milestone_number === number && issue.state === "open").length,
    closed_issues: issues.filter((issue) => issue.milestone_number === number && issue.state === "closed").length,
    html_url: `${repoUrl}/milestone/${number}`,
    updated_at: ago(60),
  });
  const milestones = [milestone(1, "Prototype", "closed", -20), milestone(2, "Core gameplay", "open", 20), milestone(3, "Polish", "open", 34), milestone(4, "Launch", "open", 42)];

  return {
    project: {
      id: "demo",
      name: "Blockstrike",
      slug: "blockstrike",
      repo_full_name: "example/blockstrike",
      default_branch: "main",
      template: "roblox",
      current_version: "v0.4.2",
      github_installation_id: 1,
      github_protection: "on",
      github_protection_note: null,
      repo_setup_at: ago(60 * 24 * 47),
      repo_setup_note: null,
      deletion_requested_at: null,
      deletion_requested_by: null,
      github_synced_at: ago(2),
      github_sync_note: null,
      created_at: ago(60 * 24 * 48),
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
    mergeQueue: [{ claim_id: "c-39", position: 1, state: "queued", updated_at: ago(6) }],
    events: [
      { id: 6, type: "merged", actor_id: users.aidan.id, payload_json: { task_number: 45, branch: "orx/45-ammo-pickups" }, created_at: ago(4) },
      { id: 5, type: "sync_overlap", actor_id: users.nia.id, payload_json: { area: "Shared/Combat", files: 2 }, created_at: ago(9) },
      { id: 4, type: "claim_started", actor_id: users.aidan.id, payload_json: { title: "Round-end scoreboard UI" }, created_at: ago(12) },
      { id: 3, type: "claim_started", actor_id: users.nia.id, payload_json: { title: "Bomb plant and defuse timer" }, created_at: ago(38) },
      { id: 2, type: "claim_started", actor_id: users.noor.id, payload_json: { title: "Weapon recoil patterns" }, created_at: ago(65) },
      { id: 1, type: "release_created", actor_id: null, payload_json: { tag: "v0.4.2" }, created_at: ago(120) },
    ],
    issues,
    pulls,
    milestones,
  };
}

const DEMO_HOUR = 60;
const DEMO_DAY = 24 * DEMO_HOUR;

/** Releases matching the seed, newest first. */
export function demoReleases(now: Date = new Date()): ReleaseRow[] {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  return [
    {
      id: "r-3",
      tag: "v0.4.2",
      sha: "9f2c1ab3d4e5f60718293a4b5c6d7e8f90a1b2c3",
      changelog_md: "- Kill feed (#11)\n- Team scores (#12)\n- Round timer (#13)\n- 1 other commit",
      previous_tag: "v0.4.1",
      files_changed: 12,
      task_numbers: [11, 12, 13],
      created_at: ago(2 * DEMO_HOUR),
    },
    {
      id: "r-2",
      tag: "v0.4.1",
      sha: "5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80",
      changelog_md: "- Damage and armor model (#9)\n- Ammo and reload (#10)",
      previous_tag: "v0.4.0",
      files_changed: 9,
      task_numbers: [9, 10],
      created_at: ago(4 * DEMO_DAY),
    },
    {
      id: "r-1",
      tag: "v0.4.0",
      sha: "1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d",
      changelog_md: "- Team assignment (#6)\n- Round state machine (#7)",
      previous_tag: null,
      files_changed: 14,
      task_numbers: [6, 7],
      created_at: ago(9 * DEMO_DAY),
    },
  ];
}

/** Merged events matching the seed, newest first. */
export function demoMergeEvents(now: Date = new Date()): EventRow[] {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const merges: [string, number, string, number][] = [
    ["u-aidan", 45, "Ammo pickups", 4],
    ["u-nia", 13, "Round timer", DEMO_DAY + 2 * DEMO_HOUR],
    ["u-noor", 12, "Team scores", 2 * DEMO_DAY + 3 * DEMO_HOUR],
    ["u-aidan", 11, "Kill feed", 3 * DEMO_DAY + DEMO_HOUR],
    ["u-nia", 10, "Ammo and reload", 4 * DEMO_DAY + 5 * DEMO_HOUR],
    ["u-noor", 9, "Damage and armor model", 6 * DEMO_DAY + 2 * DEMO_HOUR],
    ["u-aidan", 7, "Round state machine", 9 * DEMO_DAY + 6 * DEMO_HOUR],
    ["u-nia", 6, "Team assignment", 10 * DEMO_DAY + 4 * DEMO_HOUR],
  ];
  return merges.map(([actor, number, title, minutes], index) => ({
    id: 100 - index,
    type: "merged",
    actor_id: actor,
    payload_json: { task_id: `t-${number}`, task_number: number, title, pr_number: 40 + number },
    created_at: ago(minutes),
  }));
}

/** Agents used over the last months and this week's finished work, matching the demo merges. */
export function demoPeopleActivity(now: Date = new Date()): PeopleActivity {
  return {
    agentHistory: [
      { user_id: "u-nia", agent: "claude-code" },
      { user_id: "u-nia", agent: "human" },
      { user_id: "u-aidan", agent: "codex" },
      { user_id: "u-aidan", agent: "claude-code" },
      { user_id: "u-noor", agent: "claude-code" },
    ],
    recentEvents: demoMergeEvents(now).filter((event) => now.getTime() - Date.parse(event.created_at) < 7 * DEMO_DAY * 60_000),
  };
}

/**
 * A steady few merges a day for the spotlight chart, going back six months: the demo's real merges plus filler with
 * fixed counts (no randomness, so screenshots don't change).
 */
export function demoChartMerges(now: Date = new Date()): EventRow[] {
  const pattern = [1, 0, 3, 2, 3, 0, 0, 2, 1, 3, 3, 1, 2, 1, 4, 5, 4, 0, 2, 3, 4, 3, 1, 2, 2, 3, 5, 5, 5, 1, 2, 3, 4, 4, 6, 2, 1, 5, 5, 5, 5, 4, 4, 4, 4, 5, 5, 4, 1, 3, 2, 4];
  const filler: EventRow[] = [];
  let id = 1000;
  for (let day = 8; day < 182; day += 1) {
    const count = pattern[day % pattern.length]!;
    for (let index = 0; index < count; index += 1) {
      filler.push({ id: id++, type: "merged", actor_id: "u-nia", payload_json: {}, created_at: new Date(now.getTime() - (day * DEMO_DAY + index * 37) * 60_000).toISOString() });
    }
  }
  return [...demoMergeEvents(now), ...filler];
}

/** Older releases for the chart's white bars, on top of the three the Versions demo lists. */
export function demoChartReleases(now: Date = new Date()): { created_at: string; tag: string }[] {
  const ago = (days: number) => new Date(now.getTime() - days * DEMO_DAY * 60_000).toISOString();
  return [...demoReleases(now), { created_at: ago(23), tag: "v0.3.2" }, { created_at: ago(38), tag: "v0.3.0" }];
}

export function demoSetupFacts(): SetupFacts {
  return { repoNamed: true, githubLinked: true, repoSetUp: true, boardSeen: true, invitesSeen: true, agentsReady: true, iClaimed: true };
}
