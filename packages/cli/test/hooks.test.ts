import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRepo } from "../src/config";
import { adviseEdit, claudePreEditHook, preCommitHook } from "../src/hooks";
import { setUpRepo } from "../src/init";
import { createFixture, git, writeFile, type Fixture } from "./fixture";

let f: Fixture;

beforeEach(async () => {
  f = await createFixture();
});

afterEach(() => {
  f?.cleanup();
});

describe("git pre-commit hook", () => {
  it("refuses commits on main", async () => {
    const advice = await preCommitHook(f.nia.repo);
    expect(advice.block).toBe(true);
    expect(advice.messages[0]).toContain("commits go on task branches, not main");
  });

  it("lets the orx init setup files onto main", async () => {
    await setUpRepo(f.nia.repo, "Blockstrike");
    git(f.nia.dir, "add", "CLAUDE.md", "AGENTS.md", ".mcp.json", ".claude/settings.json", ".codex/config.toml");
    expect((await preCommitHook(f.nia.repo)).block).toBe(false);
    writeFile(f.nia.dir, "src/UI/Shop.lua", "return { sneaky = true }\n");
    git(f.nia.dir, "add", "src/UI/Shop.lua");
    expect((await preCommitHook(f.nia.repo)).block).toBe(true);
  });

  it("allows a one-off exception", async () => {
    process.env.ORX_ALLOW_MAIN_COMMIT = "1";
    try {
      expect((await preCommitHook(f.nia.repo)).block).toBe(false);
    } finally {
      delete process.env.ORX_ALLOW_MAIN_COMMIT;
    }
  });

  it("warns about staged files outside the lease inside a task worktree", async () => {
    const outcome = await f.nia.coordinator.claim(1);
    if (!outcome.ok) throw new Error(outcome.message);
    writeFile(outcome.claim.worktreePath, "src/UI/Shop.lua", "return { x = 1 }\n");
    git(outcome.claim.worktreePath, "add", ".");
    const advice = await preCommitHook(await findRepo(outcome.claim.worktreePath));
    expect(advice.block).toBe(false);
    expect(advice.messages[0]).toContain("1 staged file is outside the lease for #1: src/UI/Shop.lua");
  });
});

describe("Claude Code pre-edit hook", () => {
  it("says nothing for an edit inside the lease", async () => {
    const outcome = await f.nia.coordinator.claim(1);
    if (!outcome.ok) throw new Error(outcome.message);
    const output = await claudePreEditHook(JSON.stringify({ tool_input: { file_path: join(outcome.claim.worktreePath, "src/Round/Timer.lua") } }));
    expect(output).toBe("");
  });

  it("adds context for an edit outside the lease", async () => {
    const outcome = await f.nia.coordinator.claim(1);
    if (!outcome.ok) throw new Error(outcome.message);
    const output = await claudePreEditHook(JSON.stringify({ tool_input: { file_path: join(outcome.claim.worktreePath, "src/UI/New.lua") } }));
    const parsed = JSON.parse(output) as { hookSpecificOutput: { hookEventName: string; additionalContext: string; permissionDecision?: string } };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("PreToolUse");
    expect(parsed.hookSpecificOutput.permissionDecision).toBeUndefined();
    expect(parsed.hookSpecificOutput.additionalContext).toContain("src/UI/New.lua is outside your lease for #1");
  });

  it("points edits in the main checkout to the task worktree", async () => {
    const outcome = await f.nia.coordinator.claim(1);
    if (!outcome.ok) throw new Error(outcome.message);
    const advice = adviseEdit(f.nia.repo, join(f.nia.dir, "src/Round/Timer.lua"));
    expect(advice.messages[0]).toContain(`is in the main checkout, not a task worktree. Make task changes inside the worktree: #1 at ${outcome.claim.worktreePath}`);
  });

  it("passes on queued coordination warnings once", async () => {
    await f.nia.coordinator.claim(1);
    await f.omar.coordinator.claim(2);
    await f.nia.coordinator.checkAllLeaseOverlaps();
    const claim = Object.values((await import("../src/config")).readState(f.nia.repo).claims)[0]!;
    const path = join(claim.worktreePath, "src/Round/Timer.lua");
    expect(adviseEdit(f.nia.repo, path).messages).toEqual([expect.stringContaining("Overlap with omar")]);
    expect(adviseEdit(f.nia.repo, path).messages).toEqual([]);
  });

  it("ignores repos that are not linked and bad input", async () => {
    expect(await claudePreEditHook("not json")).toBe("");
    expect(await claudePreEditHook(JSON.stringify({ tool_input: {} }))).toBe("");
    expect(await claudePreEditHook(JSON.stringify({ tool_input: { file_path: "/definitely/not/a/repo/file.ts" } }))).toBe("");
  });
});

describe("orx init", () => {
  it("writes rules, MCP config, the Claude hook, Codex config, gitignore and git hooks, and is idempotent", async () => {
    const root = f.nia.dir;
    writeFileSync(join(root, "CLAUDE.md"), "# House rules\n\nUse tabs.\n");
    writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { other: { command: "other-server" } } }));

    const first = await setUpRepo(f.nia.repo, "Blockstrike");
    expect(Object.fromEntries(first.map((change) => [change.path, change.action]))).toEqual({
      "CLAUDE.md": "updated",
      "AGENTS.md": "created",
      ".mcp.json": "updated",
      ".claude/settings.json": "created",
      ".codex/config.toml": "created",
      ".gitignore": "unchanged",
      "git hook pre-commit": "created",
      "git hook pre-push": "created",
    });

    const claudeMd = readFileSync(join(root, "CLAUDE.md"), "utf8");
    expect(claudeMd).toMatch(/^# House rules\n\nUse tabs\.\n\n<!-- BEGIN:orchestratr -->/);
    expect(claudeMd).toContain("Blockstrike is built by several people");
    expect(JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8"))).toEqual({
      mcpServers: { other: { command: "other-server" }, orchestratr: { command: "orx", args: ["mcp"] } },
    });
    const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8")) as { hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] } };
    expect(settings.hooks.PreToolUse[0]).toMatchObject({ matcher: "Edit|Write|MultiEdit|NotebookEdit", hooks: [{ command: "orx hook claude-pre-edit" }] });
    expect(readFileSync(join(root, ".codex/config.toml"), "utf8")).toBe('[mcp_servers.orchestratr]\ncommand = "orx"\nargs = ["mcp"]\n');
    const hook = join(f.nia.repo.commonDir, "hooks", "pre-commit");
    expect(readFileSync(hook, "utf8")).toContain("orx hook pre-commit");

    const second = await setUpRepo(f.nia.repo, "Blockstrike");
    expect(second.every((change) => change.action === "unchanged")).toBe(true);
  });

  it("leaves someone else's git hook alone", async () => {
    const hook = join(f.nia.repo.commonDir, "hooks", "pre-push");
    writeFileSync(hook, "#!/bin/sh\necho mine\n");
    chmodSync(hook, 0o755);
    const changes = await setUpRepo(f.nia.repo, "Blockstrike");
    expect(changes.find((change) => change.path === "git hook pre-push")).toMatchObject({ action: "skipped" });
    expect(readFileSync(hook, "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  it("adds the worktree folder to a .gitignore that lacks it", async () => {
    writeFileSync(join(f.nia.dir, ".gitignore"), "node_modules\n");
    await setUpRepo(f.nia.repo, "Blockstrike");
    expect(readFileSync(join(f.nia.dir, ".gitignore"), "utf8")).toBe("node_modules\n\n# Orchestratr task worktrees\n/.orx/worktrees/\n");
    expect(existsSync(join(f.nia.dir, "AGENTS.md"))).toBe(true);
  });
});
