import { describe, expect, it } from "vitest";
import { chartAxisDates, mergesPerDay, parseChartRange, setupProgress, splitPercent, tasksDoneSince, weekAgo, type SetupFacts } from "../src";

describe("spotlight figure", () => {
  it("splits to one decimal with the fraction and percent sign apart, clamped", () => {
    expect(splitPercent(0.4864)).toEqual({ whole: "48", frac: ".6%", text: "48.6%" });
    expect(splitPercent(1)).toEqual({ whole: "100", frac: ".0%", text: "100.0%" });
    expect(splitPercent(0)).toMatchObject({ text: "0.0%" });
    expect(splitPercent(1.7).text).toBe("100.0%");
    expect(splitPercent(-0.2).text).toBe("0.0%");
    expect(splitPercent(Number.NaN).text).toBe("0.0%");
    expect(splitPercent(0.99999).text).toBe("100.0%");
  });

  it("accepts only the offered chart ranges", () => {
    expect(parseChartRange("2")).toBe(2);
    expect(parseChartRange("26")).toBe(26);
    expect(parseChartRange("3")).toBe(8);
    expect(parseChartRange(undefined)).toBe(8);
    expect(parseChartRange("8; drop")).toBe(8);
  });
});

describe("merges per day", () => {
  const now = new Date("2026-12-20T15:00:00Z");

  it("has one bucket per day ending today, counts merges and marks tagged days", () => {
    const days = mergesPerDay({
      merges: [
        { created_at: "2026-12-20T01:00:00Z" },
        { created_at: "2026-12-20T23:59:00Z" },
        { created_at: "2026-12-19T12:00:00Z" },
        { created_at: "2026-12-06T23:59:59Z" }, // the day before the range
        { created_at: "not a date" },
      ],
      releases: [
        { created_at: "2026-12-19T18:00:00Z", tag: "v0.2.0" },
        { created_at: "2026-12-19T09:00:00Z", tag: "v0.1.9" },
        { created_at: "2025-01-01T00:00:00Z", tag: "v0.0.1" },
      ],
      weeks: 2,
      now,
    });
    expect(days).toHaveLength(14);
    expect(days[0]!.date).toBe("2026-12-07");
    expect(days.at(-1)).toEqual({ date: "2026-12-20", merges: 2, tags: [], change: 1 });
    expect(days.at(-2)).toEqual({ date: "2026-12-19", merges: 1, tags: ["v0.1.9", "v0.2.0"], change: 1 });
    expect(days.reduce((sum, day) => sum + day.merges, 0)).toBe(3);
    expect(days[0]!.change).toBe(0);
  });

  it("labels the axis evenly with the first and last day", () => {
    const days = mergesPerDay({ merges: [], releases: [], weeks: 8, now });
    expect(days).toHaveLength(56);
    const labels = chartAxisDates(days);
    expect(labels).toHaveLength(5);
    expect(labels[0]).toBe(days[0]!.date);
    expect(labels.at(-1)).toBe("2026-12-20");
    expect(chartAxisDates(days.slice(0, 3))).toEqual(days.slice(0, 3).map((day) => day.date));
    expect(chartAxisDates([])).toEqual([]);
  });
});

describe("tasks done this week", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  it("counts merged and hand-moved-to-done tasks once each, inside the week", () => {
    const events = [
      { type: "merged", created_at: "2026-12-19T10:00:00Z", payload_json: { task_id: "a" } },
      { type: "task_moved", created_at: "2026-12-19T11:00:00Z", payload_json: { task_id: "a", to: "done" } },
      { type: "task_moved", created_at: "2026-12-18T11:00:00Z", payload_json: { task_id: "b", to: "done" } },
      { type: "task_moved", created_at: "2026-12-18T11:00:00Z", payload_json: { task_id: "c", to: "in_review" } },
      { type: "merged", created_at: "2026-12-10T11:00:00Z", payload_json: { task_id: "d" } },
      { type: "claimed", created_at: "2026-12-19T11:00:00Z", payload_json: { task_id: "e" } },
      { type: "merged", created_at: "2026-12-19T11:00:00Z", payload_json: null },
    ];
    expect(tasksDoneSince(events, weekAgo(now))).toBe(2);
  });
});

describe("setup guide", () => {
  const fresh: SetupFacts = { repoNamed: false, githubLinked: false, repoSetUp: false, memberCount: 1, taskCount: 0, anyoneClaimed: false, iClaimed: false };

  it("walks an owner from a new project to the first claimed task, with no terminal steps", () => {
    const start = setupProgress("owner", fresh);
    expect(start.steps.map((step) => step.id)).toEqual(["create", "github", "plan", "team", "first-task"]);
    expect(start.steps.map((step) => step.state)).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(start).toMatchObject({ done: 1, total: 5, complete: false, current: "github" });

    // Steps done out of order count, and the current step is the first one left.
    const planned = setupProgress("owner", { ...fresh, taskCount: 4, memberCount: 2 });
    expect(planned.current).toBe("github");
    expect(planned.done).toBe(3);

    // A linked repo isn't connected until Orchestratr's files are in it.
    expect(setupProgress("owner", { ...fresh, repoNamed: true, githubLinked: true }).current).toBe("github");
    expect(setupProgress("owner", { ...fresh, repoNamed: true, githubLinked: true, repoSetUp: true }).current).toBe("plan");

    const finished = setupProgress("owner", { repoNamed: true, githubLinked: true, repoSetUp: true, memberCount: 2, taskCount: 4, anyoneClaimed: true, iClaimed: false });
    expect(finished).toMatchObject({ done: 5, complete: true, current: null });
  });

  it("gives a builder the joining steps, done by their own first claim", () => {
    const joined = setupProgress("builder", { ...fresh, anyoneClaimed: true, memberCount: 3, taskCount: 5 });
    expect(joined.steps.map((step) => [step.id, step.state])).toEqual([
      ["clone", "current"],
      ["first-task", "todo"],
    ]);
    expect(setupProgress("builder", { ...fresh, iClaimed: true }).complete).toBe(true);
  });

  it("has nothing for a viewer to set up", () => {
    expect(setupProgress("viewer", fresh)).toEqual({ steps: [], done: 0, total: 0, complete: true, current: null });
  });

  it("marks which steps Orchestratr can see for itself", () => {
    const detectable = setupProgress("owner", fresh).steps.filter((step) => step.detectable).map((step) => step.id);
    expect(detectable).toEqual(["create", "github", "plan", "team", "first-task"]);
    expect(setupProgress("builder", fresh).steps.filter((step) => !step.detectable).map((step) => step.id)).toEqual(["clone"]);
  });
});
