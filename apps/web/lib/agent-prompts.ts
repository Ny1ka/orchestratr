// What to say to a coding agent, word for word, in the places the app suggests it.

/** Picks up work: the agent lists the ready tasks, claims one and starts. */
export const CLAIM_PROMPT = "Check orchestratr for tasks, claim the next ready one and start on it.";

/** Checks the spec against the code and fills in the board from what it finds. */
export const COMPARE_PROMPT =
  "Use orchestratr's get_spec to read this project's spec, compare it with the code, and send every phase and task with import_plan, marking what's already built as done.";

/** Adds the server by hand, for when Claude Code doesn't offer the project's .mcp.json. */
export const CLAUDE_MCP_ADD = "claude mcp add orchestratr -- orx mcp";
