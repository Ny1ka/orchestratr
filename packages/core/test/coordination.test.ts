import { describe, expect, it } from "vitest";
import {
  agentRulesBlock,
  classifySync,
  describeArea,
  detectAgent,
  extractConflictHunks,
  globSetsOverlap,
  globsOverlap,
  matchesGlob,
  RULES_BLOCK_START,
  upsertRulesBlock,
} from "../src/index";

describe("glob matching", () => {
  it("handles ** across directories and * within one", () => {
    expect(matchesGlob("src/ReplicatedStorage/Shared/Combat/Damage.luau", "src/ReplicatedStorage/Shared/**")).toBe(true);
    expect(matchesGlob("src/ReplicatedStorage/Shared", "src/ReplicatedStorage/Shared/**")).toBe(true);
    expect(matchesGlob("src/ReplicatedStorage/SharedX/a.luau", "src/ReplicatedStorage/Shared/**")).toBe(false);
    expect(matchesGlob("src/a/b/c.luau", "src/**/*.luau")).toBe(true);
    expect(matchesGlob("src/c.luau", "src/**/*.luau")).toBe(true);
    expect(matchesGlob("src/a/c.luau", "src/*.luau")).toBe(false);
    expect(matchesGlob("./src/x.lua", "src/x.lua")).toBe(true);
    expect(matchesGlob("src/a+b.lua", "src/a+b.lua")).toBe(true);
    expect(matchesGlob("src/axb.lua", "src/a.b.lua")).toBe(false);
  });

  it("detects overlapping globs conservatively", () => {
    expect(globsOverlap("src/Shared/**", "src/Shared/Combat/**")).toBe(true);
    expect(globsOverlap("src/Shared/Combat/**", "src/Shared/**")).toBe(true);
    expect(globsOverlap("src/Server/**", "src/Client/**")).toBe(false);
    expect(globsOverlap("src/Shared/Combat/Damage.luau", "src/Shared/**")).toBe(true);
    expect(globsOverlap("src/a.luau", "src/a.luau")).toBe(true);
    expect(globsOverlap("src/a.luau", "src/b.luau")).toBe(false);
    expect(globSetsOverlap(["src/Server/**", "src/Shared/Combat/**"], ["src/Shared/**"])).toEqual(["src/Shared/Combat/**"]);
  });

  it("names areas readably", () => {
    expect(describeArea("src/ReplicatedStorage/Shared/Combat/**")).toBe("Shared/Combat");
    expect(describeArea("src/ServerScriptService/**")).toBe("ServerScriptService");
  });
});

describe("sync classification", () => {
  it("prefers conflict, then overlap", () => {
    expect(classifySync([], [])).toBe("clean");
    expect(classifySync([], [{ against: "orx/2", claimId: null, files: ["a"] }])).toBe("overlap");
    expect(classifySync([{ against: "main", claimId: null, files: ["a"], hunks: {} }], [{ against: "x", claimId: null, files: ["b"] }])).toBe("conflict");
  });

  it("extracts conflict hunks with context", () => {
    const content = ["one", "two", "three", "<<<<<<< ours", "mine", "=======", "theirs", ">>>>>>> theirs", "four", "five", "six"].join("\n");
    const hunk = extractConflictHunks(content);
    expect(hunk.startsWith("two\nthree\n<<<<<<< ours")).toBe(true);
    expect(hunk.endsWith(">>>>>>> theirs\nfour\nfive")).toBe(true);
  });
});

describe("rules block", () => {
  it("appends once and replaces in place", () => {
    const block = agentRulesBlock("Blockstrike");
    const first = upsertRulesBlock("# My rules\n\nBe nice.\n", block);
    expect(first.startsWith("# My rules\n\nBe nice.\n\n<!-- BEGIN:orchestratr -->")).toBe(true);
    const second = upsertRulesBlock(first, agentRulesBlock("Renamed"));
    expect(second.split(RULES_BLOCK_START)).toHaveLength(2);
    expect(second).toContain("Renamed is built");
    expect(upsertRulesBlock("", block)).toBe(`${block}\n`);
  });
});

describe("agent detection", () => {
  it("maps MCP client names", () => {
    expect(detectAgent("claude-code")).toBe("claude-code");
    expect(detectAgent("codex-mcp-client")).toBe("codex");
    expect(detectAgent("Cursor")).toBe("cursor");
    expect(detectAgent("zed")).toBe("other");
    expect(detectAgent(null)).toBe("human");
  });
});
