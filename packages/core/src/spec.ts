/**
 * Turning a project's spec (a master prompt, PRD or plan in Markdown) into phases and tasks, the way a calendar app
 * imports an .ics file: read it, preview what would change, then merge it into the board without duplicating
 * anything. This is the instant, offline reading. A coding agent can do a deeper one (comparing the spec with the
 * code) through the get_spec and import_plan tools, and sends the same SpecPlan shape.
 */

export type SpecTaskStatus = "backlog" | "ready" | "in_progress" | "in_review" | "done";

export interface SpecTask {
  /** Stable across re-imports: a slug of the title. */
  key: string;
  title: string;
  description: string;
  status: SpecTaskStatus;
}

export interface SpecPhase {
  key: string;
  name: string;
  tasks: SpecTask[];
}

export interface SpecPlan {
  phases: SpecPhase[];
}

export const SPEC_MAX_BYTES = 512 * 1024;
export const SPEC_MAX_PHASES = 40;
export const SPEC_MAX_TASKS = 500;
const TITLE_MAX = 120;
const PHASE_NAME_MAX = 60;

// ---------------------------------------------------------------------------------------------------------------------
// Finding the spec in a repository

const NOT_A_SPEC = /^(readme|changelog|changes|history|license|licence|contributing|code_of_conduct|security|claude|agents|gemini|copilot-instructions|support|authors|notice|pull_request_template|issue_template)(\..*)?$/i;
const SKIPPED_FOLDERS = /(^|\/)(node_modules|vendor|\.git|\.github|\.orx|\.claude|\.codex|dist|build|out|coverage|Packages|third_party)\//;
const SPEC_WORDS: [RegExp, number][] = [
  [/master[\s_-]*prompt/i, 100],
  [/\bprompt\b|prompt/i, 60],
  [/\bspec(ification)?s?\b|spec/i, 60],
  [/\bprd\b|product[\s_-]*requirements?/i, 60],
  [/requirements?/i, 45],
  [/roadmap/i, 45],
  [/\bplan\b|plan(ning)?/i, 35],
  [/milestones?/i, 35],
  [/design[\s_-]*doc/i, 35],
  [/\bbrief\b|scope/i, 30],
  [/\bgoals?\b/i, 25],
  [/\btodo\b|tasks?/i, 20],
];

export interface SpecCandidate {
  path: string;
  size: number;
  score: number;
}

/** The repository's Markdown files that look like a spec, best first. A repo with only a README has none. */
export function specCandidates(files: { path: string; size: number }[]): SpecCandidate[] {
  const found: SpecCandidate[] = [];
  for (const file of files) {
    if (!/\.(md|markdown|mdx)$/i.test(file.path) || SKIPPED_FOLDERS.test(`${file.path}`) || file.size === 0 || file.size > SPEC_MAX_BYTES) continue;
    const name = file.path.split("/").pop()!;
    if (NOT_A_SPEC.test(name)) continue;
    let score = 0;
    for (const [pattern, weight] of SPEC_WORDS) if (pattern.test(name)) score = Math.max(score, weight);
    if (score === 0) continue;
    const depth = file.path.split("/").length - 1;
    // Near the root and in docs/ beat deep folders; a longer file is more likely the real spec.
    score += (depth === 0 ? 10 : /^docs?\//i.test(file.path) && depth === 1 ? 8 : -3 * depth) + Math.min(10, Math.log2(1 + file.size / 1024));
    found.push({ path: file.path, size: file.size, score });
  }
  return found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a spec

/** A slug that survives small edits in capitalisation and punctuation. */
export function specKey(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/`[^`]*`/g, (code) => code.replace(/[^a-z0-9]+/g, "-"))
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "item"
  );
}

/** Markdown inline syntax down to readable text: links keep their words, emphasis goes, code keeps its backticks. */
function plainText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** A phase's name: "Phase 2", "Milestone: Launch", "Week 3", "M1 Dashboard", "v1.0". Not the bare word "Phases". */
const PHASE_WORD = /\b(milestone|phase|stage|sprint|iteration|release|week|epic|step|part)\s*(#?\d+|[ivx]+\b|[:—–-]\s*\S)|^(m|v)\d+(\.\d+)*\b/i;
const DONE_MARK = /(✅|✔️?|☑️?|\((done|complete|completed|shipped)\)|\[(done|complete|completed)\]|[-–—:]\s*(done|complete|completed|shipped)\.?$)/i;
const DOING_MARK = /(🚧|⏳|\((in progress|wip|started|ongoing)\)|\[(in progress|wip)\]|[-–—:]\s*(in progress|wip)\.?$)/i;

function statusOf(raw: string, checkbox: "done" | "open" | null): { text: string; status: "done" | "in_progress" | "todo" } {
  let text = raw.trim();
  let status: "done" | "in_progress" | "todo" = checkbox === "done" ? "done" : "todo";
  const struck = /^~~(.+)~~$/.exec(text);
  if (struck) {
    text = struck[1]!;
    status = "done";
  }
  if (DONE_MARK.test(text)) {
    status = "done";
    text = text.replace(DONE_MARK, "").trim();
  } else if (status !== "done" && DOING_MARK.test(text)) {
    status = "in_progress";
    text = text.replace(DOING_MARK, "").trim();
  }
  return { text, status };
}

/** A long item becomes a short title and a description holding the rest. */
function titleAndDescription(text: string): { title: string; description: string } {
  const clean = plainText(text).replace(/[.;:]+$/, "");
  if (clean.length <= TITLE_MAX) return { title: capitalize(clean), description: "" };
  const sentence = /^(.{10,}?[.!?])\s/.exec(clean)?.[1];
  const title = sentence && sentence.length <= TITLE_MAX ? sentence.replace(/[.!?]$/, "") : `${clean.slice(0, TITLE_MAX - 1).replace(/\s+\S*$/, "")}…`;
  return { title: capitalize(title), description: clean };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Splits on a character outside backticks, parentheses and brackets. */
function splitOutside(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inCode = false;
  let current = "";
  for (const char of text) {
    if (char === "`") inCode = !inCode;
    else if (!inCode && (char === "(" || char === "[")) depth += 1;
    else if (!inCode && (char === ")" || char === "]")) depth = Math.max(0, depth - 1);
    if (!inCode && depth === 0 && separator.test(char)) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/**
 * "monorepo scaffold, sign-in, invite links. Gate: two agents get warnings" becomes one task per item and sentence.
 * A run like "Rojo, Wally, Selene and StyLua" stays inside the item before it: it names things, it isn't a list of work.
 */
function splitWorkList(text: string): string[] {
  const sentences = splitOutside(text, /[.]/).filter((sentence) => sentence.length > 1);
  const items: string[] = [];
  for (const sentence of sentences) {
    const fragments = splitOutside(sentence, /[,;]/).map((fragment) => fragment.replace(/^(and|or|plus)\s+/i, ""));
    const merged: string[] = [];
    for (let index = 0; index < fragments.length; index += 1) {
      let end = index;
      while (end < fragments.length && /^\S+$/.test(fragments[end]!)) end += 1;
      const closesNameList = end < fragments.length && /^\S+ (and|or) \S+$/.test(fragments[end]!);
      if (merged.length > 0 && end > index && closesNameList) {
        merged[merged.length - 1] = [merged.at(-1), ...fragments.slice(index, end + 1)].join(", ");
        index = end;
        continue;
      }
      merged.push(fragments[index]!);
    }
    items.push(...merged);
  }
  return items;
}

interface Line {
  kind: "heading" | "item" | "text";
  level: number;
  indent: number;
  text: string;
  checkbox: "done" | "open" | null;
}

function lex(markdown: string): Line[] {
  const lines: Line[] = [];
  let fence: string | null = null;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(raw);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1]!.slice(0, 3);
      else if (raw.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (fence || /^\s*\|/.test(raw) || /^\s*<!--/.test(raw)) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw);
    if (heading) {
      lines.push({ kind: "heading", level: heading[1]!.length, indent: 0, text: heading[2]!, checkbox: null });
      continue;
    }
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(raw);
    if (item && item[3]!.trim()) {
      lines.push({
        kind: "item",
        level: 0,
        indent: item[1]!.replace(/\t/g, "    ").length,
        text: item[3]!,
        checkbox: item[2] === undefined ? null : item[2] === " " ? "open" : "done",
      });
      continue;
    }
    if (raw.trim()) lines.push({ kind: "text", level: 0, indent: raw.length - raw.trimStart().length, text: raw.trim(), checkbox: null });
  }
  return lines;
}

interface DraftTask {
  text: string;
  status: "done" | "in_progress" | "todo";
  details: string[];
}

interface DraftPhase {
  name: string;
  status: "done" | "in_progress" | "todo";
  tasks: DraftTask[];
  /** Where it came from, to prefer the most specific reading. */
  from: "heading" | "label" | "checklist" | "section";
}

/** "**M0 Foundations:** a, b, c" → label "M0 Foundations", rest "a, b, c". */
function boldLabel(text: string): { label: string; rest: string } | null {
  const match = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*[:—–-]?\s*(.*)$/.exec(text.trim());
  if (!match) return null;
  return { label: match[1]!.replace(/[:.]$/, "").trim(), rest: match[2]!.trim() };
}

/** Reads a spec into phases and tasks. Never throws; a spec with no structure comes back with no phases. */
export function parseSpec(markdown: string): SpecPlan {
  const lines = lex(markdown);
  const phases: DraftPhase[] = [];
  const claimed = new Set<number>();

  // 1. Bullets labelled like phases: "- **M1 Dashboard:** home, board, phases".
  lines.forEach((line, index) => {
    if (line.kind !== "item") return;
    const label = boldLabel(line.text);
    if (!label || !PHASE_WORD.test(label.label)) return;
    const { text: name, status } = statusOf(label.label, line.checkbox);
    const phase: DraftPhase = { name: plainText(name), status, tasks: [], from: "label" };
    for (const item of splitWorkList(label.rest)) phase.tasks.push({ ...statusOf(item, null), details: [] });
    claimed.add(index);
    for (let next = index + 1; next < lines.length && lines[next]!.kind === "item" && lines[next]!.indent > line.indent; next += 1) {
      phase.tasks.push({ ...statusOf(lines[next]!.text, lines[next]!.checkbox), details: [] });
      claimed.add(next);
    }
    phases.push(phase);
  });

  // 2. Headings named like phases ("## Phase 2: Combat", "### Milestone 3"), with their list items as tasks.
  lines.forEach((line, index) => {
    if (line.kind !== "heading" || !PHASE_WORD.test(plainText(line.text))) return;
    const { text: name, status } = statusOf(plainText(line.text), null);
    const phase: DraftPhase = { name, status, tasks: [], from: "heading" };
    let topIndent: number | null = null;
    for (let next = index + 1; next < lines.length; next += 1) {
      const candidate = lines[next]!;
      if (candidate.kind === "heading" && candidate.level <= line.level) break;
      if (candidate.kind !== "item" || claimed.has(next)) continue;
      topIndent ??= candidate.indent;
      if (candidate.indent <= topIndent) {
        phase.tasks.push({ ...statusOf(candidate.text, candidate.checkbox), details: [] });
        claimed.add(next);
      } else if (phase.tasks.length > 0) {
        phase.tasks.at(-1)!.details.push(plainText(candidate.text));
        claimed.add(next);
      }
    }
    if (phase.tasks.length > 0) phases.push(phase);
  });

  // 3. Checklists anywhere else become a phase named after their section.
  let section = "Checklist";
  const checklists = new Map<string, DraftPhase>();
  lines.forEach((line, index) => {
    if (line.kind === "heading") section = statusOf(plainText(line.text), null).text;
    if (line.kind !== "item" || line.checkbox === null || claimed.has(index)) return;
    const phase = checklists.get(section) ?? { name: section, status: "todo" as const, tasks: [], from: "checklist" as const };
    checklists.set(section, phase);
    phase.tasks.push({ ...statusOf(line.text, line.checkbox), details: [] });
    claimed.add(index);
  });
  phases.push(...checklists.values());

  // 4. Nothing shaped like a plan: each section with a list is a phase.
  if (phases.length === 0) {
    let current: DraftPhase | null = null;
    let topIndent: number | null = null;
    for (const line of lines) {
      if (line.kind === "heading") {
        current = { name: statusOf(plainText(line.text), null).text, status: "todo", tasks: [], from: "section" };
        topIndent = null;
        phases.push(current);
      } else if (line.kind === "item") {
        if (!current) {
          current = { name: "Plan", status: "todo", tasks: [], from: "section" };
          phases.push(current);
        }
        topIndent ??= line.indent;
        if (line.indent <= topIndent) current.tasks.push({ ...statusOf(line.text, line.checkbox), details: [] });
        else current.tasks.at(-1)?.details.push(plainText(line.text));
      }
    }
  }

  return finishPlan(phases);
}

/** Orders phases as the document does, drops empty ones, makes keys unique and settles statuses. */
function finishPlan(drafts: DraftPhase[]): SpecPlan {
  const usedPhaseKeys = new Set<string>();
  const usedTaskKeys = new Set<string>();
  const phases: SpecPhase[] = [];
  let taskCount = 0;
  for (const draft of drafts) {
    if (draft.tasks.length === 0 || phases.length >= SPEC_MAX_PHASES) continue;
    const name = plainText(draft.name).slice(0, PHASE_NAME_MAX) || "Phase";
    let key = specKey(name);
    for (let suffix = 2; usedPhaseKeys.has(key); suffix += 1) key = `${specKey(name)}-${suffix}`;
    usedPhaseKeys.add(key);
    const tasks: SpecTask[] = [];
    for (const draftTask of draft.tasks) {
      if (taskCount >= SPEC_MAX_TASKS) break;
      const { title, description } = titleAndDescription(draftTask.text);
      if (!title) continue;
      const taskKey = specKey(title);
      if (usedTaskKeys.has(taskKey)) continue;
      usedTaskKeys.add(taskKey);
      const details = [description, ...draftTask.details.map((detail) => `- ${detail}`)].filter(Boolean).join("\n");
      const status: SpecTaskStatus = draft.status === "done" || draftTask.status === "done" ? "done" : draftTask.status === "in_progress" ? "in_progress" : "backlog";
      tasks.push({ key: taskKey, title, description: details, status });
      taskCount += 1;
    }
    if (tasks.length > 0) phases.push({ key, name, tasks });
  }
  // Work that isn't started is Ready in the first unfinished phase and Backlog after it.
  const current = phases.find((phase) => phase.tasks.some((task) => task.status !== "done"));
  if (current) for (const task of current.tasks) if (task.status === "backlog") task.status = "ready";
  return { phases };
}

// ---------------------------------------------------------------------------------------------------------------------
// Previewing an import

const STATUS_RANK: Record<SpecTaskStatus, number> = { backlog: 0, ready: 1, in_progress: 2, in_review: 3, done: 4 };

export interface BoardForImport {
  phases: { name: string; specKey: string | null; taskCount: number }[];
  tasks: { title: string; specKey: string | null; status: SpecTaskStatus }[];
}

export interface ImportPreview {
  phasesAdded: number;
  tasksAdded: number;
  /** Already on the board, moving forward (say Ready → Done) because the spec says so. */
  tasksAdvanced: number;
  tasksUnchanged: number;
  tasksDone: number;
  /** Empty phases from the template that the spec's phases replace. */
  phasesReplaced: string[];
}

/** What importing would do. Matches the database's rules: by key, then by title; statuses only move forward. */
export function previewImport(plan: SpecPlan, board: BoardForImport): ImportPreview {
  const byKey = new Map(board.tasks.filter((task) => task.specKey).map((task) => [task.specKey!, task]));
  const byTitle = new Map(board.tasks.map((task) => [task.title.trim().toLowerCase(), task]));
  const phaseKeys = new Set(board.phases.flatMap((phase) => (phase.specKey ? [phase.specKey] : [])));
  const preview: ImportPreview = { phasesAdded: 0, tasksAdded: 0, tasksAdvanced: 0, tasksUnchanged: 0, tasksDone: 0, phasesReplaced: [] };
  // Only the first import replaces the template's empty phases (as the database does).
  const firstImport = board.phases.every((phase) => phase.specKey === null);
  const replaced = plan.phases.length > 0 && firstImport ? board.phases.filter((phase) => phase.taskCount === 0) : [];
  preview.phasesReplaced = replaced.map((phase) => phase.name);
  const remaining = new Set(board.phases.filter((phase) => !replaced.includes(phase)).map((phase) => phase.name.trim().toLowerCase()));
  for (const phase of plan.phases) {
    if (!phaseKeys.has(phase.key) && !remaining.has(phase.name.trim().toLowerCase())) preview.phasesAdded += 1;
    for (const task of phase.tasks) {
      if (task.status === "done") preview.tasksDone += 1;
      const existing = byKey.get(task.key) ?? byTitle.get(task.title.trim().toLowerCase());
      if (!existing) preview.tasksAdded += 1;
      else if (STATUS_RANK[task.status] > STATUS_RANK[existing.status]) preview.tasksAdvanced += 1;
      else preview.tasksUnchanged += 1;
    }
  }
  return preview;
}

/** Checks and tidies a plan that came from outside (an agent's import_plan call) before it reaches the database. */
export function normalizePlan(input: { phases: { name: string; tasks: { title: string; description?: string; status?: string }[] }[] }): SpecPlan {
  const drafts: DraftPhase[] = input.phases.map((phase) => ({
    name: phase.name,
    status: "todo",
    from: "section",
    tasks: phase.tasks.map((task) => ({
      text: task.title,
      status: task.status === "done" ? "done" : task.status === "in_progress" || task.status === "in_review" ? "in_progress" : "todo",
      details: task.description ? [task.description] : [],
    })),
  }));
  const plan = finishPlan(drafts);
  // An agent's descriptions are prose, not bullet points; and it may say exactly which tasks are Ready.
  const given = new Map(input.phases.flatMap((phase) => phase.tasks.map((task) => [specKey(plainText(task.title).replace(/[.;:]+$/, "")), task])));
  for (const phase of plan.phases) {
    for (const task of phase.tasks) {
      const source = given.get(task.key);
      if (!source) continue;
      if (source.description !== undefined) task.description = source.description.slice(0, 10_000);
      if (source.status === "ready" || source.status === "backlog" || source.status === "in_review") task.status = source.status;
    }
  }
  return plan;
}
