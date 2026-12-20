/**
 * The setup guide: what a person still has to do before Orchestratr is working for their project.
 * Owners set the project up; builders join one that exists; viewers only watch, so they have nothing to set up.
 */

export type SetupRole = "owner" | "builder" | "viewer";

export type SetupStepId = "create" | "github" | "plan" | "team" | "clone" | "board" | "agents";

export type SetupStepState = "done" | "current" | "todo";

export interface SetupFacts {
  /** A GitHub repository name is set on the project. */
  repoNamed: boolean;
  /** The GitHub App is installed for that repository. */
  githubLinked: boolean;
  /** Orchestratr's setup files (agent rules, MCP config, project link) are committed in the repository. */
  repoSetUp: boolean;
  /** The person has opened the project's board. */
  boardSeen: boolean;
  /** The person has opened the invite section (inviting anyone is up to them: a project can be one person). */
  invitesSeen: boolean;
  /** This computer's coding agents are signed in as the person, so they can reach the project. */
  agentsReady: boolean;
  /** The person looking has ever claimed a task here. */
  iClaimed: boolean;
}

export interface SetupStep {
  id: SetupStepId;
  state: SetupStepState;
  /** True when Orchestratr can see the step is done; false when only the person can tell (steps on their computer). */
  detectable: boolean;
  /** Helpful but not needed: setup is complete without it. */
  optional: boolean;
}

export interface SetupProgress {
  steps: SetupStep[];
  /** Required steps done, out of total required steps. */
  done: number;
  total: number;
  complete: boolean;
  current: SetupStepId | null;
}

// Owners connect the repository, look over the board (and import their spec into it) and see how to invite people.
// Connecting a coding agent is explained but optional, and so is getting the code for someone who joins.
const OWNER_STEPS: SetupStepId[] = ["create", "github", "plan", "team", "agents"];
const BUILDER_STEPS: SetupStepId[] = ["clone", "board", "agents"];
const OPTIONAL: ReadonlySet<SetupStepId> = new Set(["agents", "clone"]);

function isDone(id: SetupStepId, facts: SetupFacts): boolean {
  switch (id) {
    case "create":
      return true;
    case "github":
      return facts.repoNamed && facts.githubLinked && facts.repoSetUp;
    case "plan":
    case "board":
      return facts.boardSeen;
    case "team":
      return facts.invitesSeen;
    case "agents":
      return facts.agentsReady || facts.iClaimed;
    // Getting the code onto someone's computer shows only through their first claim.
    case "clone":
      return facts.iClaimed;
  }
}

export function setupProgress(role: SetupRole, facts: SetupFacts): SetupProgress {
  const ids = role === "owner" ? OWNER_STEPS : role === "builder" ? BUILDER_STEPS : [];
  const required = ids.filter((id) => !OPTIONAL.has(id));
  const current = required.find((id) => !isDone(id, facts)) ?? null;
  const steps = ids.map(
    (id): SetupStep => ({
      id,
      state: isDone(id, facts) ? "done" : id === current ? "current" : "todo",
      detectable: id !== "clone",
      optional: OPTIONAL.has(id),
    }),
  );
  const done = required.filter((id) => isDone(id, facts)).length;
  return { steps, done, total: required.length, complete: done === required.length, current };
}
