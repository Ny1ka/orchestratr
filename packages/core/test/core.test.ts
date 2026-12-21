import { describe, expect, it } from "vitest";
import {
  generateInviteToken,
  hashInviteToken,
  inviteAppLink,
  inviteMessage,
  isPlausibleInviteToken,
  parseInviteInput,
  isValidRepoFullName,
  isValidSlug,
  CLOSED_ONLY_SCORES,
  overallProgress,
  phaseProgress,
  slugify,
  taskBranchName,
  toPercent,
} from "../src/index";

describe("progress math", () => {
  it("scores task statuses per the spec", () => {
    expect(phaseProgress(["backlog", "ready", "in_progress", "in_review", "done"])).toBeCloseTo((0 + 0 + 0.5 + 0.8 + 1) / 5);
    expect(phaseProgress(["ready", "in_progress", "in_review", "done"], CLOSED_ONLY_SCORES)).toBe(0.25);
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

describe("invites in the desktop app", () => {
  const token = "a".repeat(20) + "B_-9".repeat(5) + "xyz";

  it("links straight into the app", () => {
    expect(token).toHaveLength(43);
    expect(inviteAppLink(token)).toBe(`orchestratr://join/${token}`);
  });

  it("reads the token from a code, an app link or an old web link", () => {
    expect(parseInviteInput(`  ${token}\n`)).toBe(token);
    expect(parseInviteInput(`orchestratr://join/${token}`)).toBe(token);
    expect(parseInviteInput(`https://orx.example.com/join/${token}?x=1`)).toBe(token);
    expect(parseInviteInput(`orchestratr://join/${token}extra`)).toBeNull();
    expect(parseInviteInput("orchestratr://join/short")).toBeNull();
    expect(parseInviteInput("")).toBeNull();
  });

  it("writes a message with the download, the link and the code", () => {
    const message = inviteMessage({ projectName: "Blockstrike", token, downloadUrl: "https://github.com/o/r/releases/latest" });
    expect(message).toContain("You're invited to Blockstrike on Orchestratr.");
    expect(message).toContain("1. Install Orchestratr: https://github.com/o/r/releases/latest");
    expect(message).toContain(`2. Open this link to join: orchestratr://join/${token}`);
    expect(message).toContain(`3. Or, in the app, choose Join a project and paste this code: ${token}`);
    expect(inviteMessage({ projectName: "B", token, downloadUrl: null })).toContain("1. Open this link");
  });
});
