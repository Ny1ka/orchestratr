import { diffContracts, summarizeContractChanges, type ContractChange } from "@orchestratr/core";
import { Git } from "./git";

const CONTRACT_FILE = /\.(luau|lua)$|\.model\.json$/;
const MAX_FILES = 200;

export interface DetectedContracts {
  changes: ContractChange[];
  summary: string;
}

async function fileAt(git: Git, revision: string, path: string): Promise<string | null> {
  const result = await git.raw(["show", `${revision}:${path}`], { allowFailure: true });
  return result.code === 0 ? result.stdout : null;
}

/**
 * Contract changes committed on a task branch since it left the main line: RemoteEvent and RemoteFunction
 * names anywhere, and what modules in Shared export. Uncommitted edits don't count until they are committed.
 */
export async function detectContractChanges(worktreePath: string, mainRef: string): Promise<DetectedContracts> {
  const git = new Git(worktreePath);
  const base = await git.mergeBase("HEAD", mainRef);
  if (!base) return { changes: [], summary: "" };
  const files = (await git.changedSince(base)).filter((path) => CONTRACT_FILE.test(path)).slice(0, MAX_FILES);
  const changes: ContractChange[] = [];
  for (const path of files) {
    changes.push(...diffContracts(path, await fileAt(git, base, path), await fileAt(git, "HEAD", path)));
  }
  return { changes, summary: summarizeContractChanges(changes) };
}
