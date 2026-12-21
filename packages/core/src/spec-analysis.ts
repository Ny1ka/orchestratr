/**
 * Comparing a spec with the code. Reading the spec (spec.ts) says what to build; only something that reads the code can
 * say how far it has got. The desktop app runs the person's own coding agent (Claude Code, or Codex) read-only in the
 * project's folder with these instructions, and gets back a plan with a status and evidence for every task. The plan
 * then goes through the same preview and import as any other.
 */
import { normalizePlan, type SpecPlan, type SpecTaskStatus } from "./spec";

export type AnalysisAgent = "claude" | "codex";

export const ANALYSIS_STATUSES = ["backlog", "ready", "in_progress", "done"] as const;

/** The answer's shape, as JSON Schema: both agents can be held to it. */
export const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "phases"],
  properties: {
    summary: { type: "string", description: "Two or three sentences: where the project stands against the spec." },
    phases: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "tasks"],
        properties: {
          name: { type: "string" },
          tasks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["title", "description", "status", "evidence"],
              properties: {
                title: { type: "string" },
                description: { type: "string" },
                status: { type: "string", enum: [...ANALYSIS_STATUSES] },
                evidence: { type: "array", items: { type: "string" }, description: "File paths (and symbols) that show the work, for done and in_progress tasks." },
              },
            },
          },
        },
      },
    },
  },
} as const;

/** The instructions. They go in on stdin, ahead of the spec and the board. */
export function analysisPrompt(projectName: string): string {
  return [
    `You are helping Orchestratr, a shared project board, track ${projectName} against its spec. Your working directory is the project's code. Only read: don't change, create or delete any file, and don't run anything that writes.`,
    "",
    "The input has the spec, the tasks already on the board, and a rough automatic reading of the spec.",
    "",
    "1. Break the spec into the phases it builds in, in order: its roadmap, milestones or stages. If it has none, group the work by area in a sensible build order.",
    "2. In each phase, list the concrete work the spec asks for: one task per deliverable a person or coding agent could pick up and finish. Include each decision the spec leaves open as a task starting \"Decide:\". Leave out vision statements, principles and rules (things to always or never do); put a rule in the description of the task it constrains.",
    "3. Look through the code to see how far each task has got. done: built and wired in. in_progress: partly built or stubbed. ready: not started, and in the first unfinished phase. backlog: not started, later. Judge by the files, not by what the spec hopes. For done and in_progress tasks, give the file paths (and symbols) that show it as evidence; otherwise leave evidence empty.",
    "4. When a task means the same as one already on the board, use the board's title exactly, so nothing is duplicated.",
    "5. Titles: short, under 90 characters. Descriptions: one to three sentences from the spec, with what done looks like.",
    "",
    "Use the automatic reading as a checklist so nothing in the spec is missed, not as the answer. Answer with the JSON only.",
  ].join("\n");
}

export interface AnalysisBoard {
  phases: string[];
  tasks: { title: string; status: SpecTaskStatus; phase: string | null }[];
}

/** What goes on stdin: the spec, the board as it is, and the automatic reading. */
export function analysisInput(input: { spec: string; specPath: string | null; board: AnalysisBoard; draft: SpecPlan }): string {
  const board =
    input.board.tasks.length === 0
      ? "(The board is empty.)"
      : input.board.tasks.map((task) => `- [${task.status}] ${task.title}${task.phase ? ` (${task.phase})` : ""}`).join("\n");
  const draft = input.draft.phases.map((phase) => `${phase.name}\n${phase.tasks.map((task) => `- ${task.title}`).join("\n")}`).join("\n\n");
  return [
    `<spec path="${(input.specPath ?? "uploaded").replace(/"/g, "'")}">`,
    input.spec,
    "</spec>",
    "",
    "<board>",
    `Phases: ${input.board.phases.join(", ") || "(none)"}`,
    board,
    "</board>",
    "",
    "<automatic_reading>",
    draft || "(Nothing was found automatically.)",
    "</automatic_reading>",
  ].join("\n");
}

export interface AnalysisResult {
  plan: SpecPlan;
  summary: string;
  /** Tasks the agent found built or partly built. */
  done: number;
  inProgress: number;
}

/** Checks the agent's answer and turns it into a plan; evidence goes at the end of each description. */
export function readAnalysis(answer: unknown): AnalysisResult | { error: string } {
  const value = answer as { summary?: unknown; phases?: unknown } | null;
  if (!value || typeof value !== "object" || !Array.isArray(value.phases)) return { error: "The agent's answer wasn't a plan." };
  const phases: { name: string; tasks: { title: string; description?: string; status?: string }[] }[] = [];
  for (const rawPhase of value.phases.slice(0, 40)) {
    const phase = rawPhase as { name?: unknown; tasks?: unknown };
    if (typeof phase.name !== "string" || !phase.name.trim() || !Array.isArray(phase.tasks)) continue;
    const tasks = phase.tasks.flatMap((rawTask) => {
      const task = rawTask as { title?: unknown; description?: unknown; status?: unknown; evidence?: unknown };
      if (typeof task.title !== "string" || !task.title.trim()) return [];
      const status = (ANALYSIS_STATUSES as readonly string[]).includes(task.status as string) ? (task.status as string) : "backlog";
      const evidence = Array.isArray(task.evidence) ? task.evidence.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, 12) : [];
      const description = [typeof task.description === "string" ? task.description.trim() : "", evidence.length > 0 ? `Evidence: ${evidence.join(", ")}` : ""].filter(Boolean).join("\n\n");
      return [{ title: task.title.trim().slice(0, 200), description, status }];
    });
    if (tasks.length > 0) phases.push({ name: phase.name.trim().slice(0, 120), tasks });
  }
  if (phases.length === 0) return { error: "The agent didn't find any phases or tasks in the spec." };
  const plan = normalizePlan({ phases });
  const all = plan.phases.flatMap((phase) => phase.tasks);
  return {
    plan,
    summary: typeof value.summary === "string" ? value.summary.trim().slice(0, 1000) : "",
    done: all.filter((task) => task.status === "done").length,
    inProgress: all.filter((task) => task.status === "in_progress").length,
  };
}

/** Claude Code, headless and read-only: only reading tools and read-only git, no MCP servers, nothing asked. */
export function claudeAnalysisArgs(): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    // So the app can tell when it's writing its answer, which takes minutes on a big spec.
    "--include-partial-messages",
    "--json-schema",
    JSON.stringify(ANALYSIS_SCHEMA),
    "--tools",
    "Read,Glob,Grep,Bash",
    // Read, Glob and Grep are allowed by default only inside the project's folder; leaving them out of this list keeps
    // them there (anything outside is denied, since nothing can be asked in dontAsk mode).
    "--allowedTools",
    "Bash(git log:*),Bash(git ls-files:*),Bash(git show:*),Bash(git status:*)",
    "--permission-mode",
    "dontAsk",
    "--strict-mcp-config",
    "--mcp-config",
    '{"mcpServers":{}}',
  ];
}

/** Codex, in its read-only sandbox, writing its final answer to a file. */
export function codexAnalysisArgs(folder: string, schemaFile: string, answerFile: string): string[] {
  return ["exec", "-s", "read-only", "-C", folder, "--ephemeral", "--output-schema", schemaFile, "-o", answerFile, "-"];
}

/** A one-line description of what Claude Code is doing, from one line of its stream-json output. */
export function claudeActivity(event: unknown): string | null {
  const value = event as { type?: unknown; message?: { content?: unknown }; event?: { type?: unknown; content_block?: { type?: unknown; name?: unknown } } } | null;
  if (value?.type === "stream_event" && value.event?.type === "content_block_start") {
    const block = value.event.content_block;
    if (block?.type === "tool_use" && block.name === "StructuredOutput") return "Writing up what it found";
    if (block?.type === "thinking") return "Thinking it over";
    return null;
  }
  if (!value || value.type !== "assistant" || !Array.isArray(value.message?.content)) return null;
  for (const part of value.message.content as { type?: unknown; name?: unknown; input?: Record<string, unknown> }[]) {
    if (part.type !== "tool_use") continue;
    const input = part.input ?? {};
    const target = [input.file_path, input.pattern, input.path, input.command].find((field): field is string => typeof field === "string");
    const short = target ? target.replace(/^.*?([^/]+\/[^/]+)$/, "$1").slice(0, 80) : "";
    if (part.name === "Read") return `Reading ${short}`;
    if (part.name === "Grep") return `Searching for ${short}`;
    if (part.name === "Glob") return `Looking for ${short}`;
    if (part.name === "Bash") return `Running ${short}`;
  }
  return null;
}

/** The structured answer from Claude Code's final stream-json line, or why there isn't one. */
export function claudeAnswer(event: unknown): { answer: unknown } | { error: string } | null {
  const value = event as { type?: unknown; is_error?: unknown; structured_output?: unknown; result?: unknown; subtype?: unknown } | null;
  if (!value || value.type !== "result") return null;
  if (value.is_error === true) return { error: typeof value.result === "string" && value.result ? value.result.slice(0, 300) : `Claude Code stopped (${String(value.subtype ?? "error")}).` };
  if (value.structured_output !== undefined) return { answer: value.structured_output };
  if (typeof value.result === "string") {
    try {
      return { answer: JSON.parse(value.result) };
    } catch {
      return { error: "Claude Code didn't answer with a plan." };
    }
  }
  return { error: "Claude Code didn't answer with a plan." };
}

/** Whether a clone's .git/config points at the GitHub repository (https, ssh or git@ form, with or without .git). */
export function remoteMatchesRepo(gitConfig: string, repoFullName: string): boolean {
  const wanted = repoFullName.toLowerCase();
  for (const match of gitConfig.matchAll(/^\s*url\s*=\s*(.+)$/gim)) {
    const url = match[1]!.trim().toLowerCase();
    const found = /github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url);
    if (found && found[1] === wanted) return true;
  }
  return false;
}
