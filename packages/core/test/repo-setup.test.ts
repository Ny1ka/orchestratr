import { describe, expect, it } from "vitest";
import { orxSessionFileName, parseRepoInput, planRepoSetup, PROJECT_CONFIG_PATH, repoSetupPaths, RULES_BLOCK_START, type ProjectConfig } from "../src";

const CONFIG: ProjectConfig = {
  version: 1,
  projectId: "aaaaaaaa-0000-4000-8000-0000000000aa",
  slug: "skyrun",
  name: "Skyrun",
  supabaseUrl: "https://abc.supabase.co",
  publishableKey: "sb_publishable_x",
  defaultBranch: "main",
  remote: "origin",
  template: "roblox",
};

describe("repo setup plan", () => {
  it("creates every file in an empty repo, project link and Roblox starter files included", () => {
    const input = { projectName: "Skyrun", slug: "skyrun", defaultBranch: "main", template: "roblox", projectConfig: CONFIG };
    const plan = planRepoSetup(() => null, input);
    const paths = plan.map((change) => change.path);
    expect(paths).toEqual(expect.arrayContaining(["CLAUDE.md", "AGENTS.md", ".mcp.json", ".claude/settings.json", ".codex/config.toml", ".gitignore", PROJECT_CONFIG_PATH, "default.project.json"]));
    expect(plan.every((change) => change.action === "created" && change.content)).toBe(true);
    expect(JSON.parse(plan.find((change) => change.path === PROJECT_CONFIG_PATH)!.content!)).toEqual(CONFIG);
    expect(new Set(repoSetupPaths(input))).toEqual(new Set(paths));
  });

  it("merges into what's there and changes nothing the second time", () => {
    const files = new Map<string, string>([
      ["CLAUDE.md", "# My game\n\nHouse rules.\n"],
      [".mcp.json", JSON.stringify({ mcpServers: { other: { command: "x" } } })],
      [".gitignore", "node_modules/\n"],
      ["default.project.json", "{}\n"],
    ]);
    const input = { projectName: "Skyrun", slug: "skyrun", defaultBranch: "main", template: "roblox", projectConfig: CONFIG };
    const first = planRepoSetup((path) => files.get(path) ?? null, input);
    const claude = first.find((change) => change.path === "CLAUDE.md")!;
    expect(claude.action).toBe("updated");
    expect(claude.content).toContain("House rules.");
    expect(claude.content).toContain(RULES_BLOCK_START);
    const mcp = JSON.parse(first.find((change) => change.path === ".mcp.json")!.content!);
    expect(Object.keys(mcp.mcpServers)).toEqual(["other", "orchestratr"]);
    // A repo that already has the Rojo project keeps its own files.
    expect(first.find((change) => change.path === "default.project.json")).toMatchObject({ action: "unchanged" });
    expect(first.some((change) => change.path === "src/ReplicatedStorage/Shared/Remotes.luau")).toBe(false);

    for (const change of first) if (change.content !== undefined) files.set(change.path, change.content);
    const second = planRepoSetup((path) => files.get(path) ?? null, input);
    expect(second.filter((change) => change.content !== undefined)).toEqual([]);
  });

  it("leaves a file it can't parse alone", () => {
    const plan = planRepoSetup((path) => (path === ".mcp.json" ? "{ not json" : null), { projectName: "P", slug: "p", defaultBranch: "main" });
    expect(plan.find((change) => change.path === ".mcp.json")).toMatchObject({ action: "skipped" });
  });
});

describe("repo input", () => {
  it("takes owner/name or any GitHub link to it", () => {
    expect(parseRepoInput("Ny1ka/blockstrike")).toBe("Ny1ka/blockstrike");
    expect(parseRepoInput(" https://github.com/Ny1ka/blockstrike ")).toBe("Ny1ka/blockstrike");
    expect(parseRepoInput("https://github.com/Ny1ka/blockstrike.git")).toBe("Ny1ka/blockstrike");
    expect(parseRepoInput("github.com/Ny1ka/blockstrike/tree/main/src")).toBe("Ny1ka/blockstrike");
    expect(parseRepoInput("https://www.github.com/Ny1ka/block.strike?tab=readme")).toBe("Ny1ka/block.strike");
    expect(parseRepoInput("git@github.com:Ny1ka/blockstrike.git")).toBe("Ny1ka/blockstrike");
  });

  it("refuses anything else", () => {
    expect(parseRepoInput("blockstrike")).toBeNull();
    expect(parseRepoInput("https://gitlab.com/Ny1ka/blockstrike")).toBeNull();
    expect(parseRepoInput("https://github.com/Ny1ka")).toBeNull();
    expect(parseRepoInput("-bad/name")).toBeNull();
  });
});

describe("orxSessionFileName", () => {
  it("names the same file for a URL with or without a trailing slash", () => {
    expect(orxSessionFileName("https://abc.supabase.co")).toBe("session-abc.supabase.co.json");
    expect(orxSessionFileName("https://abc.supabase.co/")).toBe("session-abc.supabase.co.json");
    expect(orxSessionFileName("http://127.0.0.1:54321")).toBe("session-127.0.0.1_54321.json");
  });
});
