export const RULES_BLOCK_START = "<!-- BEGIN:orchestratr -->";
export const RULES_BLOCK_END = "<!-- END:orchestratr -->";

export function agentRulesBlock(projectName: string): string {
  return `${RULES_BLOCK_START}
## Orchestratr: shared project coordination

${projectName} is built by several people and agents at once. Orchestratr keeps the work from colliding. Use its MCP tools (server \`orchestratr\`) or the \`orx\` CLI:

- At the start of every session, call \`get_project_context\`. When asked to check Orchestratr for tasks, call \`list_tasks\` and claim the best ready one.
- The board is built from the project's spec. \`get_spec\` returns it with every task's status; after comparing it with the code, send the phases and tasks with \`import_plan\` (it only adds and moves tasks forward).
- Never edit files outside a claimed task. Claim one with \`claim_task\` (or ask the human which one). Work in the task's worktree, on its \`orx/...\` branch.
- Before editing a path outside your lease, call \`declare_files\` with that path or glob.
- Call \`check_conflicts\` before each batch of commits and before finishing. If it reports an overlap or conflict, read who else is working there and adapt; resolve conflicts on your branch, never on \`main\`.
- When you change a shared interface (module exports, RemoteEvent or RemoteFunction names, a database schema, an API route), call \`record_contract_change\`.
- Use \`log_progress\` for a one-line status the team can see.
- Finish with \`request_merge\`. Never commit or push to \`main\` directly.
${RULES_BLOCK_END}`;
}

/** Inserts or replaces the Orchestratr block, leaving everything else in the file untouched. */
export function upsertRulesBlock(existing: string, block: string): string {
  const start = existing.indexOf(RULES_BLOCK_START);
  const end = existing.indexOf(RULES_BLOCK_END);
  if (start !== -1 && end !== -1 && end > start) {
    return `${existing.slice(0, start)}${block}${existing.slice(end + RULES_BLOCK_END.length)}`;
  }
  if (existing.trim() === "") return `${block}\n`;
  return `${existing.replace(/\s*$/, "")}\n\n${block}\n`;
}
