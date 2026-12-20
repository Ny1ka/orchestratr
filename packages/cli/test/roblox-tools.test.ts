import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROBLOX_TOOLS, templateScaffold } from "@orchestratr/core";

/**
 * Runs the real Rojo, Selene and StyLua over the Roblox starter files. Skipped unless all three are found,
 * either in ORX_ROBLOX_TOOLS_DIR (a folder holding the three binaries) or on PATH.
 */
function findTool(name: string): string | null {
  const dirs = [process.env.ORX_ROBLOX_TOOLS_DIR, ...(process.env.PATH ?? "").split(delimiter)].filter((dir): dir is string => Boolean(dir));
  for (const dir of dirs) {
    for (const candidate of [join(dir, name), join(dir, name, name)]) {
      if (existsSync(candidate) && spawnSync(candidate, ["--version"]).status === 0) return candidate;
    }
  }
  return null;
}

const tools = { rojo: findTool("rojo"), selene: findTool("selene"), stylua: findTool("stylua") };
const haveTools = Object.values(tools).every(Boolean);

function run(tool: string, args: string[], cwd: string) {
  return spawnSync(tool, args, { cwd, encoding: "utf8" });
}

describe.skipIf(!haveTools)("Roblox starter files with the real tools", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "orx-roblox-"));
    const scaffold = templateScaffold("roblox", { projectName: "Tool Check", slug: "tool-check", defaultBranch: "main" });
    for (const file of scaffold.files) {
      mkdirSync(dirname(join(dir, file.path)), { recursive: true });
      writeFileSync(join(dir, file.path), file.content);
    }
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("runs the pinned versions", () => {
    for (const name of ["rojo", "selene", "stylua"] as const) {
      const version = execFileSync(tools[name]!, ["--version"], { encoding: "utf8" });
      expect(version).toContain(ROBLOX_TOOLS[name].split("@")[1]);
    }
  });

  it("passes Selene and StyLua as written", () => {
    const lint = run(tools.selene!, ["src"], dir);
    expect(lint.status, lint.stdout + lint.stderr).toBe(0);
    const format = run(tools.stylua!, ["--check", "src"], dir);
    expect(format.status, format.stdout + format.stderr).toBe(0);
  });

  it("builds with Rojo and maps each script to the right class", () => {
    const build = run(tools.rojo!, ["build", "-o", join(dir, "out.rbxl")], dir);
    expect(build.status, build.stderr).toBe(0);
    const sourcemap = JSON.parse(run(tools.rojo!, ["sourcemap", "default.project.json"], dir).stdout) as SourcemapNode;
    const classes = new Map<string, string>();
    const walk = (node: SourcemapNode) => {
      for (const path of node.filePaths ?? []) classes.set(path, node.className);
      node.children?.forEach(walk);
    };
    walk(sourcemap);
    expect(Object.fromEntries(classes)).toMatchObject({
      "src/ReplicatedStorage/Shared/Remotes.luau": "ModuleScript",
      "src/ServerScriptService/Main.server.luau": "Script",
      "src/StarterPlayer/StarterPlayerScripts/Main.client.luau": "LocalScript",
      "src/StarterGui/Hud.client.luau": "LocalScript",
    });
  });

  it("fails the checks on badly formatted code that reads an unknown global", () => {
    const bad = join(dir, "src/ServerScriptService/Bad.server.luau");
    writeFileSync(bad, "local x  =   {1,2}\nprint(x, undefinedGlobal)\n");
    try {
      expect(run(tools.selene!, ["src"], dir).status).not.toBe(0);
      expect(run(tools.stylua!, ["--check", "src"], dir).status).not.toBe(0);
    } finally {
      rmSync(bad);
    }
  });
});

interface SourcemapNode {
  className: string;
  filePaths?: string[];
  children?: SourcemapNode[];
}
