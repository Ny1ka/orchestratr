import { describe, expect, it } from "vitest";
import { hasEarlierReading, normalizePlan, parseSpec, previewImport, specCandidates, specKey, type SpecPlan } from "../src";

const titles = (plan: SpecPlan) => plan.phases.map((phase) => [phase.name, phase.tasks.map((task) => `${task.status}: ${task.title}`)]);

describe("parseSpec", () => {
  it("reads milestones written as labelled bullets with comma lists", () => {
    const plan = parseSpec(`# Game plan

## Build milestones

- **M0 Foundations:** repo scaffold, sign-in, invite links.
- **M1 Combat:** hit detection, a Roblox kit with Rojo, Wally, Selene and StyLua, damage numbers. Gate: two players can duel.
`);
    expect(titles(plan)).toEqual([
      ["M0 Foundations", ["ready: Repo scaffold", "ready: Sign-in", "ready: Invite links"]],
      ["M1 Combat", ["backlog: Hit detection", "backlog: A Roblox kit with Rojo, Wally, Selene and StyLua", "backlog: Damage numbers", "backlog: Gate: two players can duel"]],
    ]);
  });

  it("reads phase headings, checkboxes, done and in-progress marks, and keeps sub-bullets as the description", () => {
    const plan = parseSpec(`## Phase 1: Setup ✅
- Create the place
- Import assets

## Phase 2: Rounds
- [x] Round timer
- [ ] Lobby (in progress)
  - Countdown before teleport
- ~~Old spawn system~~
- [ ] Scoreboard
`);
    expect(titles(plan)).toEqual([
      ["Phase 1: Setup", ["done: Create the place", "done: Import assets"]],
      ["Phase 2: Rounds", ["done: Round timer", "in_progress: Lobby", "done: Old spawn system", "ready: Scoreboard"]],
    ]);
    expect(plan.phases[1]!.tasks[1]!.description).toBe("- Countdown before teleport");
  });

  it("turns checklists into a phase named after their section, and ignores code blocks", () => {
    const plan = parseSpec(`## Launch checklist
- [ ] Store page
- [x] Icon

\`\`\`md
- [ ] not a task
\`\`\`
`);
    expect(titles(plan)).toEqual([["Launch checklist", ["ready: Store page", "done: Icon"]]]);
  });

  it("falls back to one phase per section when nothing looks like a plan", () => {
    const plan = parseSpec(`# Notes
Some prose.

## Menus
- Main menu
- Settings menu

## Audio
1. Music
2. Sound effects
`);
    expect(titles(plan)).toEqual([
      ["Menus", ["ready: Main menu", "ready: Settings menu"]],
      ["Audio", ["backlog: Music", "backlog: Sound effects"]],
    ]);
  });

  it("gives a long item a short title and keeps the rest, and has nothing for a README with no lists", () => {
    const long = `${"Build the trading system so players can swap items safely. ".repeat(4)}`;
    const plan = parseSpec(`## Milestone 1\n- ${long}\n`);
    expect(plan.phases[0]!.tasks[0]!.title).toBe("Build the trading system so players can swap items safely");
    expect(plan.phases[0]!.tasks[0]!.description.length).toBeGreaterThan(120);
    expect(parseSpec("# My game\n\nA fun game about racing.\n").phases).toEqual([]);
  });

  it("doesn't mistake a plural like Phases for a phase", () => {
    const plan = parseSpec("## Features\n- **Phases:** a row of cards, each with a bar\n- **Board:** columns\n");
    expect(plan.phases.map((phase) => phase.name)).toEqual(["Features"]);
  });
});

describe("parseSpec on a design spec with a roadmap table and topic sections", () => {
  // Shaped like a real game design spec: a stage table for the roadmap, then sections by topic, a catalog table,
  // rules mixed into the lists, a concrete first sprint and a list of open decisions.
  const spec = `# Skyrun — Design Spec

> **Agent instructions:** follow the rules below.

## 1. Vision
- Fast, readable racing
- Expressive cars

## 2. Roadmap

| Stage | Build | Done when |
| --- | --- | --- |
| 0. Driving lab | One test track, camera, car handling | Driving feels good on a test track |
| 1. Race slice | Two cars, lap timer, results screen | Two players finish a race |
| 2. Garage and shop | Coins, garage UI, paint shop | Purchases save exactly once |

## 3. Driving
- Steering responds instantly, with a drift when the brake is released
- Never let the car clip through walls
- **Boost:** short burst with a visible cooldown

### Camera
The camera follows the car from behind and pulls back at speed, so the track ahead stays visible on a phone.

## 4. Cars

| Class | Car | Handling |
| --- | --- | --- |
| Street | Comet | Grippy |
| Street | Viper | Loose |
| Rally | Mule | Heavy |

## 5. Economy
- Earn coins from each race
- The paint shop sells colors for coins

**Working rules:**
- Keep commits small

## 6. First sprint: checklist
1. Build the test track and car handling
2. Add Comet and Viper with a lap timer

**Open decisions:** coin payout per race; paint shop prices. Assign an owner to each before launch.
`;
  const plan = parseSpec(spec);
  const phase = (name: string) => plan.phases.find((candidate) => candidate.name === name)!.tasks.map((task) => task.title);
  const all = plan.phases.flatMap((candidate) => candidate.tasks.map((task) => task.title));

  it("takes the phases from the roadmap table, not from a heading that happens to say sprint", () => {
    expect(plan.phases.map((candidate) => candidate.name)).toEqual(["Stage 0: Driving lab", "Stage 1: Race slice", "Stage 2: Garage and shop"]);
  });

  it("places each topic's work in the phase it belongs to, and ends each phase with its gate", () => {
    expect(phase("Stage 0: Driving lab")).toEqual(
      expect.arrayContaining(["Steering responds instantly, with a drift when the brake is released", "Boost: short burst with a visible cooldown", "Camera", "Build the test track and car handling"]),
    );
    expect(phase("Stage 0: Driving lab").at(-1)).toBe("Done when: Driving feels good on a test track");
    expect(phase("Stage 2: Garage and shop")).toEqual(expect.arrayContaining(["Earn coins from each race", "The paint shop sells colors for coins", "Decide: paint shop prices"]));
  });

  it("puts catalog rows where the plan names them, and keeps the roadmap's own items only when nothing details them", () => {
    expect(phase("Stage 1: Race slice")).toEqual(expect.arrayContaining(["Car: Comet", "Car: Viper", "Add Comet and Viper with a lap timer", "Results screen"]));
    // "One test track", "Camera" and "Car handling" are detailed elsewhere in Stage 0; "Lap timer" by the sprint.
    expect(all).not.toEqual(expect.arrayContaining(["One test track"]));
    expect(all).not.toContain("Lap timer");
  });

  it("leaves out the vision, rules and agent notes, and keeps the prose of a subsection as its description", () => {
    for (const notWork of ["Fast, readable racing", "Never let the car clip through walls", "Keep commits small", "Agent instructions"]) expect(all.join("|")).not.toContain(notWork);
    const camera = plan.phases[0]!.tasks.find((task) => task.title === "Camera")!;
    expect(camera.description).toContain("pulls back at speed");
  });

  it("splits open decisions into one task each, without the advice after them", () => {
    expect(all.filter((title) => title.startsWith("Decide:"))).toEqual(["Decide: coin payout per race", "Decide: paint shop prices"]);
  });

  it("doesn't take a sentence starting with a version for a phase", () => {
    const sentence = parseSpec("## M1 Lobby\n- Queue\n\n## M2 Shop\n- Coins\n\n**v1 is done when this scenario passes end to end** with two people:\n- Both join\n");
    expect(sentence.phases.map((candidate) => candidate.name)).toEqual(["M1 Lobby", "M2 Shop"]);
  });

  it("reads a numbered bold label by its name", () => {
    const labelled = parseSpec("## Agent integration\n**1. CLI (`orx`)**, a single binary. Commands:\n- `orx claim`\n");
    expect(labelled.phases[0]!.tasks.map((task) => task.title)).toContain("CLI (`orx`)");
  });
});

describe("specCandidates", () => {
  it("finds spec-like Markdown, best first, and ignores READMEs and dependencies", () => {
    const found = specCandidates([
      { path: "README.md", size: 4000 },
      { path: "CLAUDE.md", size: 900 },
      { path: "docs/ROADMAP.md", size: 3000 },
      { path: "Master Prompt.md", size: 20_000 },
      { path: "node_modules/pkg/SPEC.md", size: 9000 },
      { path: "src/notes.md", size: 100 },
      { path: "docs/design/spec.md", size: 2000 },
    ]);
    expect(found.map((candidate) => candidate.path)).toEqual(["Master Prompt.md", "docs/design/spec.md", "docs/ROADMAP.md"]);
    expect(specCandidates([{ path: "README.md", size: 10 }])).toEqual([]);
  });
});

describe("previewImport", () => {
  const plan = parseSpec("## Phase 1: Core\n- [x] Movement\n- Jumping\n- Swimming\n");

  it("counts what's new, what moves forward and what the template's empty phases make way for", () => {
    const preview = previewImport(plan, {
      phases: [
        { name: "Prototype", specKey: null, taskCount: 0 },
        { name: "Polish", specKey: null, taskCount: 2 },
      ],
      tasks: [
        { title: "movement", specKey: null, status: "ready" },
        { title: "Jumping", specKey: "jumping", status: "in_progress" },
      ],
    });
    expect(preview).toMatchObject({ phasesAdded: 1, tasksAdded: 1, tasksAdvanced: 1, tasksUnchanged: 1, tasksDone: 1, phasesReplaced: ["Prototype"] });
    expect(preview).toMatchObject({ tasksMoved: 0, tasksRemoved: 0, tasksKept: 0, phasesRemoved: [] });
  });

  it("replaces empty phases only on the first import", () => {
    const preview = previewImport(plan, {
      phases: [
        { name: "Phase 1: Core", specKey: "phase-1-core", taskCount: 2 },
        { name: "Beta", specKey: null, taskCount: 0 },
      ],
      tasks: [],
    });
    expect(preview.phasesReplaced).toEqual([]);
    expect(preview.phasesAdded).toBe(0);
  });

  it("reading again moves an earlier reading's tasks, removes its untouched leftovers and empty phases, keeps started work", () => {
    const board = {
      phases: [
        { name: "16. First playable sprint", specKey: "16-first-playable-sprint", taskCount: 4 },
        { name: "Ideas", specKey: null, taskCount: 1 },
      ],
      tasks: [
        { title: "Movement", specKey: "movement", status: "ready" as const, phase: "16. First playable sprint", touched: false },
        { title: "Old wording of jumping", specKey: "old-wording-of-jumping", status: "backlog" as const, phase: "16. First playable sprint", touched: false },
        { title: "Assigned leftover", specKey: "assigned-leftover", status: "backlog" as const, phase: "Ideas", touched: true },
        { title: "Hand-made", specKey: null, status: "backlog" as const, phase: "Ideas", touched: false },
      ],
    };
    expect(hasEarlierReading(board)).toBe(true);
    const preview = previewImport(plan, board, { replaceEarlier: true });
    expect(preview).toMatchObject({ phasesAdded: 1, tasksAdded: 2, tasksMoved: 1, tasksRemoved: 1, tasksKept: 1, phasesRemoved: ["16. First playable sprint"] });
    // Without it, nothing moves or goes.
    expect(previewImport(plan, board)).toMatchObject({ tasksMoved: 0, tasksRemoved: 0, phasesRemoved: [] });
    expect(hasEarlierReading({ phases: [{ name: "Ideas", specKey: null, taskCount: 0 }], tasks: [] })).toBe(false);
  });
});

describe("normalizePlan", () => {
  it("tidies a plan an agent sends, keeping its statuses and descriptions", () => {
    const plan = normalizePlan({
      phases: [
        { name: "M1 Dashboard", tasks: [{ title: "Board view", status: "done" }, { title: "Timeline view", status: "ready", description: "Not started; needs the releases table." }] },
        { name: "M2", tasks: [{ title: "board view" }] },
      ],
    });
    expect(titles(plan)).toEqual([["M1 Dashboard", ["done: Board view", "ready: Timeline view"]]]);
    expect(plan.phases[0]!.tasks[1]!.description).toBe("Not started; needs the releases table.");
    expect(specKey("  **Board** view! ")).toBe("board-view");
  });
});
