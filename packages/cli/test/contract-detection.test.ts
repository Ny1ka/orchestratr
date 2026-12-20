import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Coordinator } from "../src/coordinator";
import { commitFile, createFixture, type Fixture } from "./fixture";

const REMOTES = "src/ReplicatedStorage/Shared/Remotes.luau";
const remotesWith = (...names: string[]) =>
  [
    'local folder = Instance.new("Folder")',
    ...names.flatMap((name, index) => [`local remote${index} = Instance.new("RemoteEvent")`, `remote${index}.Name = "${name}"`, `remote${index}.Parent = folder`]),
    "return folder",
    "",
  ].join("\n");

let f: Fixture;

beforeEach(async () => {
  f = await createFixture();
});

afterEach(() => {
  f?.cleanup();
});

describe("automatic contract changes (Roblox template)", () => {
  it("records a renamed RemoteEvent once, and teammates see it in their context", async () => {
    const nia = new Coordinator(f.nia.repo, { ...f.config, template: "roblox" }, f.nia.api, "claude-code");
    const claimed = await nia.claim(1);
    if (!claimed.ok) throw new Error(claimed.message);
    commitFile(claimed.claim.worktreePath, REMOTES, remotesWith("RoundStarted", "RoundEnded"));

    const first = await nia.sync(1);
    expect(first.contracts).toBe("Remotes: +RoundEnded, +RoundStarted");
    expect(first.summary).toContain("Contract change recorded for your teammates: Remotes: +RoundEnded, +RoundStarted");

    const omarContext = await f.omar.coordinator.context();
    expect(omarContext.contract_changes).toMatchObject([{ kind: "remote", summary: "Remotes: +RoundEnded, +RoundStarted", acknowledged: false }]);

    expect((await nia.sync(1)).contracts).toBeNull();

    commitFile(claimed.claim.worktreePath, REMOTES, remotesWith("RoundStarted", "RoundFinished"));
    expect((await nia.sync(1)).contracts).toBe("Remotes: +RoundFinished, +RoundStarted");
    const later = await f.omar.coordinator.context();
    expect(later.contract_changes.map((change) => change.summary)).toContain("Remotes: +RoundFinished, +RoundStarted");
  });

  it("stays quiet for body-only edits and for projects without contract rules", async () => {
    const nia = new Coordinator(f.nia.repo, { ...f.config, template: "roblox" }, f.nia.api, "claude-code");
    const claimed = await nia.claim(1);
    if (!claimed.ok) throw new Error(claimed.message);
    commitFile(claimed.claim.worktreePath, "src/ServerScriptService/Round.server.luau", "print('round')\n");
    expect((await nia.sync(1)).contracts).toBeNull();

    const plain = new Coordinator(f.omar.repo, f.config, f.omar.api, "codex");
    const other = await plain.claim(2);
    if (!other.ok) throw new Error(other.message);
    commitFile(other.claim.worktreePath, REMOTES, remotesWith("Shop"));
    expect((await plain.sync(2)).contracts).toBeNull();
  });
});
