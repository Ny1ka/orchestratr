import { describe, expect, it } from "vitest";
import {
  generateInviteToken,
  hashInviteToken,
  isPlausibleInviteToken,
  isValidRepoFullName,
  isValidSlug,
  overallProgress,
  phaseProgress,
  slugify,
  taskBranchName,
  toPercent,
} from "../src/index";

describe("progress math", () => {
  it("scores task statuses per the spec", () => {
    expect(phaseProgress(["backlog", "ready", "in_progress", "in_review", "done"])).toBeCloseTo((0 + 0 + 0.5 + 0.8 + 1) / 5);
  });

  it("counts an empty phase as zero", () => {
    expect(phaseProgress([])).toBe(0);
  });

  it("weights phases", () => {
    const overall = overallProgress([
      { weight: 3, taskStatuses: ["done"] },
      { weight: 1, taskStatuses: ["backlog"] },
    ]);
    expect(overall).toBeCloseTo(0.75);
  });

  it("ignores zero-weight phases and handles no phases", () => {
    expect(overallProgress([{ weight: 0, taskStatuses: ["done"] }])).toBe(0);
    expect(overallProgress([])).toBe(0);
  });

  it("rounds to a clamped percent", () => {
    expect(toPercent(0.484)).toBe(48);
    expect(toPercent(1.2)).toBe(100);
    expect(toPercent(-1)).toBe(0);
  });
});

describe("invite tokens", () => {
  it("generates unique url-safe tokens", () => {
    const first = generateInviteToken();
    const second = generateInviteToken();
    expect(first).not.toBe(second);
    expect(isPlausibleInviteToken(first)).toBe(true);
  });

  it("hashes to sha256 hex", async () => {
    expect(await hashInviteToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("rejects malformed tokens", () => {
    expect(isPlausibleInviteToken("../etc")).toBe(false);
    expect(isPlausibleInviteToken("")).toBe(false);
  });
});

describe("slugs and names", () => {
  it("slugifies names", () => {
    expect(slugify("  Blockstrike: Round 2! ")).toBe("blockstrike-round-2");
    expect(slugify("Café Déjà")).toBe("cafe-deja");
    expect(isValidSlug("blockstrike-round-2")).toBe(true);
    expect(isValidSlug("-bad")).toBe(false);
  });

  it("validates GitHub repo names", () => {
    expect(isValidRepoFullName("Ny1ka/orchestratr")).toBe(true);
    expect(isValidRepoFullName("no-slash")).toBe(false);
    expect(isValidRepoFullName("a/b/c")).toBe(false);
  });

  it("builds task branch names", () => {
    expect(taskBranchName(42, "Bomb plant and defuse timer")).toBe("orx/42-bomb-plant-and-defuse-timer");
    expect(taskBranchName(7, "!!!")).toBe("orx/7");
  });
});
