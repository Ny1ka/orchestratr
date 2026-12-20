import { describe, expect, it } from "vitest";
import { normalizePlan, parseSpec, previewImport, specCandidates, specKey, type SpecPlan } from "../src";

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

  it("turns checklists into a phase named after their section, and ignores code blocks and tables", () => {
    const plan = parseSpec(`## Launch checklist
- [ ] Store page
- [x] Icon

\`\`\`md
- [ ] not a task
\`\`\`

| a | b |
|---|---|
| - [ ] nor this | x |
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
    expect(preview).toEqual({ phasesAdded: 1, tasksAdded: 1, tasksAdvanced: 1, tasksUnchanged: 1, tasksDone: 1, phasesReplaced: ["Prototype"] });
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
