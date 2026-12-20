import { describe, expect, it } from "vitest";
import {
  buildChangelog,
  compareVersionTags,
  describeBounce,
  evaluateChecks,
  filesWithConflictMarkers,
  parseVersionTag,
  squashCommitTitle,
  taskNumberFromSubject,
} from "../src";

describe("commit subjects", () => {
  it("round-trips the queue's squash title", () => {
    const title = squashCommitTitle(42, "Bomb plant and defuse timer", 61);
    expect(title).toBe("#42 Bomb plant and defuse timer (#61)");
    expect(taskNumberFromSubject(title)).toBe(42);
  });

  it("reads branch merges and ignores everything else", () => {
    expect(taskNumberFromSubject("Merge pull request #12 from demo/orx/7-spawn-loop")).toBe(7);
    expect(taskNumberFromSubject("Fix typo in README")).toBeNull();
    expect(taskNumberFromSubject("Bump #3")).toBeNull();
  });
});

describe("changelog", () => {
  it("lists each task once and counts other commits", () => {
    expect(buildChangelog([{ number: 42, title: "Bomb timer" }, { number: 39, title: "Recoil" }, { number: 42, title: "Bomb timer" }], 2)).toBe(
      "- Bomb timer (#42)\n- Recoil (#39)\n- 2 other commits",
    );
    expect(buildChangelog([])).toBe("- No task changes");
  });
});

describe("version tags", () => {
  it("parses versions and rejects other tags", () => {
    expect(parseVersionTag("v1.2.3")).toEqual({ parts: [1, 2, 3], prerelease: null });
    expect(parseVersionTag("0.4-beta.2")).toEqual({ parts: [0, 4], prerelease: "beta.2" });
    expect(parseVersionTag("latest")).toBeNull();
  });

  it("orders like semver", () => {
    const tags = ["v0.10.0", "v0.2.0", "v0.2.0-beta.10", "v0.2.0-beta.2", "nightly", "v1.0"];
    expect([...tags].sort(compareVersionTags)).toEqual(["nightly", "v0.2.0-beta.2", "v0.2.0-beta.10", "v0.2.0", "v0.10.0", "v1.0"]);
    expect(compareVersionTags("v1.0", "1.0.0")).toBe(0);
  });
});

describe("conflict markers", () => {
  it("finds added marker lines only", () => {
    const diff = [
      "diff --git a/src/a.lua b/src/a.lua",
      "+++ b/src/a.lua",
      "+<<<<<<< HEAD",
      "+local x = 1",
      "+=======",
      "+>>>>>>> orx/1-x",
      "diff --git a/docs/b.md b/docs/b.md",
      "+++ b/docs/b.md",
      "+Title",
      "+=======",
      "-<<<<<<< old removed line",
    ].join("\n");
    expect(filesWithConflictMarkers(diff)).toEqual(["src/a.lua"]);
  });
});

describe("checks", () => {
  it("waits, passes and fails", () => {
    expect(evaluateChecks([])).toEqual({ state: "passed" });
    expect(evaluateChecks([{ name: "lint", status: "in_progress", conclusion: null }])).toEqual({ state: "pending", waitingOn: ["lint"] });
    expect(evaluateChecks([{ name: "lint", status: "completed", conclusion: "success" }], ["test"])).toEqual({ state: "pending", waitingOn: ["test"] });
    expect(
      evaluateChecks([
        { name: "lint", status: "completed", conclusion: "failure" },
        { name: "test", status: "queued", conclusion: null },
      ]),
    ).toEqual({ state: "failed", failed: ["lint"] });
    expect(evaluateChecks([{ name: "docs", status: "completed", conclusion: "skipped" }])).toEqual({ state: "passed" });
  });
});

describe("bounce reports", () => {
  it("says what to do next", () => {
    expect(describeBounce({ reason: "conflict", files: ["a.lua"], failedChecks: [], otherTasks: [{ number: 42, title: "Bomb timer", description: "" }] })).toBe(
      "Conflicts with main in a.lua, changed by #42 Bomb timer. Resolve on your branch, then request the merge again.",
    );
    expect(describeBounce({ reason: "checks_failed", files: [], failedChecks: ["selene"], otherTasks: [] })).toContain("Checks failed: selene");
  });
});
