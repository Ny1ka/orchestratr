import { describe, expect, it } from "vitest";
import { diffContracts, extractContracts, isSharedModulePath, maskLuau, summarizeContractChanges } from "../src";

const COMBAT = "src/ReplicatedStorage/Shared/Combat/Damage.luau";
const REMOTES = "src/ReplicatedStorage/Shared/Remotes.luau";

describe("isSharedModulePath", () => {
  it("counts modules in Shared, not scripts, tests or other folders", () => {
    expect(isSharedModulePath(COMBAT)).toBe(true);
    expect(isSharedModulePath("src/ReplicatedStorage/Shared/Util.lua")).toBe(true);
    expect(isSharedModulePath("src/ReplicatedStorage/Shared/Boot.client.luau")).toBe(false);
    expect(isSharedModulePath("src/ReplicatedStorage/Shared/Boot.server.luau")).toBe(false);
    expect(isSharedModulePath("src/ReplicatedStorage/Shared/Damage.spec.luau")).toBe(false);
    expect(isSharedModulePath("src/ServerScriptService/Round.luau")).toBe(false);
    expect(isSharedModulePath("src/ReplicatedStorage/Shared/data.json")).toBe(false);
  });
});

describe("maskLuau", () => {
  it("keeps offsets and hides comments and string contents", () => {
    const source = 'local a = "x--y" -- note\n--[[ block\nstill ]] local b = [[long\nstring]] .. \'q\'\n';
    const masked = maskLuau(source);
    expect(masked).toHaveLength(source.length);
    expect(masked.split("\n").length).toBe(source.split("\n").length);
    expect(masked).not.toContain("note");
    expect(masked).not.toContain("block");
    expect(masked).not.toContain("long");
    expect(masked).toContain("local b");
  });

  it("survives unterminated strings and comments", () => {
    expect(() => maskLuau('local s = "open\n--[[ never closed')).not.toThrow();
  });
});

describe("extractContracts: remotes", () => {
  it("reads RemoteEvent and RemoteFunction names set on Instance.new results", () => {
    const source = [
      'local folder = Instance.new("Folder")',
      'local planted = Instance.new("RemoteEvent")',
      'planted.Name = "BombPlanted"',
      "local ask = Instance.new('RemoteFunction', folder)",
      "ask.Name = 'GetLoadout'",
      'local fast = Instance.new("UnreliableRemoteEvent")',
      'fast.Name = "AimUpdate"',
      'local nameless = Instance.new("RemoteEvent")',
      'folder.Name = "Remotes"',
    ].join("\n");
    expect(extractContracts(REMOTES, source).remotes).toEqual([
      { name: "AimUpdate", kind: "UnreliableRemoteEvent" },
      { name: "BombPlanted", kind: "RemoteEvent" },
      { name: "GetLoadout", kind: "RemoteFunction" },
    ]);
  });

  it("ignores remotes in comments and strings", () => {
    const source = [
      '-- local old = Instance.new("RemoteEvent") old.Name = "Gone"',
      'local doc = "local x = Instance.new(\\"RemoteEvent\\") x.Name = \\"Fake\\""',
      "--[[",
      'local y = Instance.new("RemoteEvent")',
      'y.Name = "AlsoFake"',
      "]]",
    ].join("\n");
    expect(extractContracts(REMOTES, source).remotes).toEqual([]);
  });

  it("reads Rojo model files for remotes", () => {
    expect(extractContracts("src/ReplicatedStorage/Remotes/DefuseStarted.model.json", '{ "className": "RemoteEvent" }').remotes).toEqual([
      { name: "DefuseStarted", kind: "RemoteEvent" },
    ]);
    expect(extractContracts("src/ReplicatedStorage/Remotes/Folder.model.json", '{ "className": "Folder" }').remotes).toEqual([]);
    expect(extractContracts("src/ReplicatedStorage/Remotes/Broken.model.json", "{ not json").remotes).toEqual([]);
  });
});

describe("extractContracts: module exports", () => {
  it("collects functions, methods, assignments, table keys and exported types of the returned module", () => {
    const source = [
      "--!strict",
      "export type Hit = { amount: number }",
      "type Internal = number",
      "local Damage = {",
      "  MAX = 100,",
      '  ["armorFactor"] = 0.5,',
      "  scale = function(a, b)",
      "    local x, y = a, b",
      "    for i = 1, 3 do x += i end",
      "    return x, y",
      "  end,",
      "  _cache = {},",
      "}",
      "",
      "function Damage.apply(target, amount)",
      "  local function helper() end",
      "  Damage.notAnExport = true",
      "end",
      "",
      "function Damage:reset() end",
      "Damage.VERSION = 2",
      "local function private() end",
      "",
      "return Damage",
    ].join("\n");
    expect(extractContracts(COMBAT, source).exports).toEqual(["apply", "armorFactor", "MAX", "reset", "scale", "type Hit", "VERSION"]);
  });

  it("collects keys of a returned table literal", () => {
    const source = "local function a() end\nreturn {\n  fire = a,\n  stop = function() end,\n  nested = { inner = 1 },\n}\n";
    expect(extractContracts(COMBAT, source).exports).toEqual(["fire", "nested", "stop"]);
  });

  it("finds no exports outside Shared or in scripts", () => {
    const source = "local M = {}\nfunction M.go() end\nreturn M\n";
    expect(extractContracts("src/ServerScriptService/Round.luau", source).exports).toEqual([]);
    expect(extractContracts("src/ReplicatedStorage/Shared/Boot.client.luau", source).exports).toEqual([]);
  });

  it("never throws on odd input", () => {
    for (const source of ["", "return", "return {", "local M = {\nreturn M", "}}}{{{", "function M.(", "\u0000\uffff"]) {
      expect(() => extractContracts(COMBAT, source)).not.toThrow();
    }
  });
});

describe("diffContracts", () => {
  it("reports a renamed export as one removed and one added", () => {
    const before = "local M = {}\nfunction M.dealDamage() end\nreturn M\n";
    const after = "local M = {}\nfunction M.applyDamage() end\nreturn M\n";
    expect(diffContracts(COMBAT, before, after)).toEqual([
      { kind: "export", path: COMBAT, name: "applyDamage", change: "added" },
      { kind: "export", path: COMBAT, name: "dealDamage", change: "removed" },
    ]);
  });

  it("reports added, removed and re-kinded remotes", () => {
    const before = 'local a = Instance.new("RemoteEvent")\na.Name = "BombPlanted"\nlocal b = Instance.new("RemoteEvent")\nb.Name = "Loadout"\n';
    const after = 'local c = Instance.new("RemoteEvent")\nc.Name = "DefuseStarted"\nlocal b = Instance.new("RemoteFunction")\nb.Name = "Loadout"\n';
    expect(diffContracts(REMOTES, before, after)).toEqual([
      { kind: "remote", path: REMOTES, name: "BombPlanted", change: "removed" },
      { kind: "remote", path: REMOTES, name: "DefuseStarted", change: "added" },
      { kind: "remote", path: REMOTES, name: "Loadout", change: "changed", detail: "RemoteEvent → RemoteFunction" },
    ]);
  });

  it("treats a new or deleted file as all added or all removed, and ignores body-only edits", () => {
    const module = "local M = {}\nfunction M.go() print(1) end\nreturn M\n";
    expect(diffContracts(COMBAT, null, module)).toEqual([{ kind: "export", path: COMBAT, name: "go", change: "added" }]);
    expect(diffContracts(COMBAT, module, null)).toEqual([{ kind: "export", path: COMBAT, name: "go", change: "removed" }]);
    expect(diffContracts(COMBAT, module, module.replace("print(1)", "print(2)"))).toEqual([]);
  });
});

describe("summarizeContractChanges", () => {
  it("writes one line for teammates", () => {
    const changes = [
      ...diffContracts(REMOTES, 'local a = Instance.new("RemoteEvent")\na.Name = "BombPlanted"\n', 'local a = Instance.new("RemoteEvent")\na.Name = "DefuseStarted"\n'),
      ...diffContracts(COMBAT, "local M = {}\nfunction M.dealDamage() end\nreturn M\n", "local M = {}\nfunction M.applyDamage() end\nreturn M\n"),
    ];
    expect(summarizeContractChanges(changes)).toBe("Remotes: −BombPlanted, +DefuseStarted; Shared/Combat/Damage exports: +applyDamage, −dealDamage");
    expect(summarizeContractChanges([])).toBe("");
  });
});
