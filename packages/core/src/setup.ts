/**
 * The setup guide: what a person still has to do before Orchestratr is working for their project.
 * Owners set the project up; builders join one that exists; viewers only watch, so they have nothing to set up.
 */

export type SetupRole = "owner" | "builder" | "viewer";

export type SetupStepId = "create" | "github" | "plan" | "team" | "clone" | "first-task";

export type SetupStepState = "done" | "current" | "todo";

export interface SetupFacts {
  /** A GitHub repository name is set on the project. */
  repoNamed: boolean;
  /** The GitHub App is installed for that repository. */
  githubLinked: boolean;
  /** Orchestratr's setup files (agent rules, MCP config, project link) are committed in the repository. */
  repoSetUp: boolean;
  memberCount: number;
  taskCount: number;
  /** Anyone has ever claimed a task in this project (which needs orx, a sign-in and a linked repo). */
  anyoneClaimed: boolean;
  /** The person looking has ever claimed a task here. */
  iClaimed: boolean;
}

export interface SetupStep {
  id: SetupStepId;
  state: SetupStepState;
  /** True when Orchestratr can see the step is done; false when only the person can tell (steps on their computer). */
  detectable: boolean;
}

export interface SetupProgress {
  steps: SetupStep[];
  done: number;
  total: number;
  complete: boolean;
  current: SetupStepId | null;
}

// Connecting the repository is one step: Orchestratr links it and commits its setup files itself. Nothing is set up
// from a terminal; the app signs orx in, and orx adds its git hooks the first time it runs in the repo.
const OWNER_STEPS: SetupStepId[] = ["create", "github", "plan", "team", "first-task"];
const BUILDER_STEPS: SetupStepId[] = ["clone", "first-task"];

function isDone(id: SetupStepId, role: SetupRole, facts: SetupFacts): boolean {
  switch (id) {
    case "create":
      return true;
    // Getting the code onto someone's computer shows only through their first claim.
    case "clone":
      return facts.iClaimed;
    case "github":
      return facts.repoNamed && facts.githubLinked && facts.repoSetUp;
    case "plan":
      return facts.taskCount > 0;
    case "team":
      return facts.memberCount > 1;
    case "first-task":
      return role === "owner" ? facts.anyoneClaimed : facts.iClaimed;
  }
}

const DETECTED_DIRECTLY: ReadonlySet<SetupStepId> = new Set(["create", "github", "plan", "team", "first-task"]);

export function setupProgress(role: SetupRole, facts: SetupFacts): SetupProgress {
  const ids = role === "owner" ? OWNER_STEPS : role === "builder" ? BUILDER_STEPS : [];
  let current: SetupStepId | null = null;
  const steps = ids.map((id): SetupStep => {
    const done = isDone(id, role, facts);
    let state: SetupStepState = done ? "done" : "todo";
    if (!done && current === null) {
      current = id;
      state = "current";
    }
    return { id, state, detectable: DETECTED_DIRECTLY.has(id) };
  });
  const done = steps.filter((step) => step.state === "done").length;
  return { steps, done, total: steps.length, complete: done === steps.length, current };
}
