import type { AgentKind } from "./domain";

/** Maps an MCP client name (from its initialize request) or a user setting to an agent kind. */
export function detectAgent(clientName: string | null | undefined): AgentKind {
  const name = (clientName ?? "").toLowerCase();
  if (!name) return "human";
  if (name.includes("claude")) return "claude-code";
  if (name.includes("codex")) return "codex";
  if (name.includes("cursor")) return "cursor";
  if (name === "human") return "human";
  return "other";
}
