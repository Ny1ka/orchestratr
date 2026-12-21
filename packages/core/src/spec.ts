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

// How a spec is read. Specs come in every shape, so the reader looks for two things separately:
//  1. The roadmap: the order work happens in. Phase headings ("## Phase 2: Combat"), a table of stages or milestones,
//     or bold milestone labels ("- **M1 Dashboard:** home, board, phases"). Its rows become the board's phases.
//  2. The work: list items, checklists, table rows, bold-labelled paragraphs, open decisions and prose-only
//     subsections, from every section that describes something to build (not the vision, principles or rules).
// Work under a phase heading belongs to that phase; work in topic sections ("## Combat design") goes to the phase
// whose wording it shares most. With no roadmap at all, each top-level section becomes a phase.

/** "Phase 2", "Milestone: Launch" is not enough: the word must lead and be numbered, like "Stage 0", "Sprint 3", "M1", "v1.0", "Q3". */
const PHASE_START =
  /^(?:(?:phase|milestone|stage|sprint|iteration|release|week|day|month|quarter|epic|step|part|wave|chapter)\s*(?:#?\d+[a-z]?|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)(?![a-z])|(?:m|v|q|w|s|p)\d+(?:\.\d+)*(?![a-z]))/i;
const PHASE_HEADER = /^(?:phase|milestone|stage|sprint|iteration|release|week|day|month|quarter|epic|step|part|wave|version|timeline|order|#)s?$/i;
const WORK_HEADER = /build|deliver|scope|work|task|feature|what|content|include|goal|focus|description|items?|plan|outputs?|summary/i;
const GATE_HEADER = /done when|exit|gate|accept|criteria|success|definition of done|\bdod\b|outcome|verif|milestone check|ready when/i;
const STATUS_HEADER = /^(status|state|progress|done\??)$/i;
/** Tables that compare options or explain terms describe decisions, not work. */
const SKIPPED_TABLE_HEADER = /^(option|alternatives?|verdict|pros?|cons?|good at|weak at|why|rationale|trade-?offs?|owner|owners|role|roles|team|who|person|assignee|term|definition|meaning|shortcut|key|field|variable|setting|depends on)$/i;
/** Sections that set the scene instead of listing work: their bullets are principles, not tasks. */
const CONTEXT_SECTION =
  /^(?:table of contents|contents|toc|glossary|definitions|references|resources|links|appendix|license|faq|background|context|overview|introduction|intro|vision|product vision|product overview|purpose|summary|executive summary|audience|about|changelog|history|notes?|non-goals|out of scope|assumptions|principles|design principles|pillars|experience pillars|motivation|problem|problem statement|personas?|how to use|how to use this|role and mission|mission|working rules|rules|guidelines|conventions|code style|style guide|agent instructions|instructions)\b/i;
const DECISIONS_LABEL = /open (?:design )?(?:decisions|questions)|decisions? (?:to make|needed|pending)|to decide|unresolved|open issues/i;
const NOTE_LABEL = /^(?:note|notes|example|e\.g|why|context|source|purpose|goal|goals|intent|vision|tip|warning|important|caution|audience|status|agent instructions|instructions|reminder|non-goals|out of scope)\b/i;
/** Bullets that forbid something are rules to follow while working, not work. */
const PROHIBITION = /^(?:never|don['’]?t|do not|does not|avoid|no\s|not\s|must not|should not|shouldn['’]t|cannot|can['’]t|without)\b/i;

const DONE_MARK = /(✅|✔️?|☑️?|\((done|complete|completed|shipped)\)|\[(done|complete|completed)\]|[-–—:]\s*(done|complete|completed|shipped)\.?$)/i;
const DOING_MARK = /(🚧|⏳|\((in progress|wip|started|ongoing)\)|\[(in progress|wip)\]|[-–—:]\s*(in progress|wip)\.?$)/i;

type DraftStatus = "done" | "in_progress" | "todo";

function statusOf(raw: string, checkbox: "done" | "open" | null): { text: string; status: DraftStatus } {
  let text = raw.trim();
  let status: DraftStatus = checkbox === "done" ? "done" : "todo";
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

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A section title without its numbering: "16. First playable sprint" → "First playable sprint". */
function cleanTitle(text: string): string {
  return plainText(text)
    .replace(/^(?:§\s*)?(?:\d+(?:\.\d+)*|[A-Z]|[ivx]+)[.)]\s+/i, "")
    .replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, "")
    .trim();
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

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|approx|incl|min|max|no|fig|cf|al))$/i;

/** The text up to the end of its first sentence (or semicolon or dash), outside brackets and code. */
function firstClause(text: string): string {
  let depth = 0;
  let inCode = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "`") inCode = !inCode;
    else if (!inCode && (char === "(" || char === "[")) depth += 1;
    else if (!inCode && (char === ")" || char === "]")) depth = Math.max(0, depth - 1);
    if (inCode || depth > 0) continue;
    const next = text[index + 1];
    if ((char === "." || char === "!" || char === "?") && (next === undefined || next === " ") && !ABBREVIATION.test(text.slice(0, index))) {
      return text.slice(0, index);
    }
    if (char === ";" || (char === "—" && index > 0)) return text.slice(0, index).trim();
  }
  return text;
}

/** A title of at most `max` characters, cut at a clause boundary where possible. */
function shortTitle(text: string, max: number = TITLE_MAX): string {
  const clause = firstClause(text).replace(/[.;:,]+$/, "").trim();
  if (clause.length <= max) return capitalize(clause);
  const window = clause.slice(0, max - 1);
  const comma = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" ("));
  if (comma >= 40) return capitalize(window.slice(0, comma));
  return `${capitalize(window.replace(/\s+\S*$/, ""))}…`;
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
      while (end < fragments.length && /^\p{Lu}\S*$/u.test(fragments[end]!)) end += 1;
      const closesNameList = end < fragments.length && /^\p{Lu}\S* (and|or) \p{Lu}\S*$/u.test(fragments[end]!);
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

/** "**M0 Foundations:** a, b, c" → label "M0 Foundations", rest "a, b, c". */
function boldLabel(text: string): { label: string; rest: string } | null {
  const match = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*[:—–.,-]?\s*([\s\S]*)$/.exec(text.trim());
  if (!match) return null;
  return { label: match[1]!.replace(/[:.]$/, "").trim(), rest: match[2]!.trim() };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the Markdown into sections

interface ItemNode {
  kind: "item";
  indent: number;
  text: string;
  checkbox: "done" | "open" | null;
  /** Starts a new list (the node before it wasn't an item). */
  startsList: boolean;
}

interface TableNode {
  kind: "table";
  header: string[];
  rows: string[][];
}

interface ParaNode {
  kind: "para";
  text: string;
}

type BodyNode = ItemNode | TableNode | ParaNode;

interface Section {
  level: number;
  title: string;
  nodes: BodyNode[];
  children: Section[];
  parent: Section | null;
}

function tableCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return splitOutside(inner.replace(/\\\|/g, "\u0000"), /\|/).map((cell) => cell.replace(/\u0000/g, "|").trim());
}

function readSections(markdown: string): Section {
  const root: Section = { level: 0, title: "", nodes: [], children: [], parent: null };
  let current = root;
  let fence: string | null = null;
  let comment = false;
  let paragraph: string[] = [];
  let table: string[] = [];
  let lastItem: ItemNode | null = null;
  let blankSinceItem = false;

  const flushParagraph = () => {
    if (paragraph.length > 0) current.nodes.push({ kind: "para", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushTable = () => {
    if (table.length >= 2 && /^\s*\|?\s*:?-{2,}/.test(table[1]!)) {
      const header = tableCells(table[0]!).map(plainText);
      const rows = table.slice(2).map(tableCells).filter((cells) => cells.some(Boolean));
      if (rows.length > 0) current.nodes.push({ kind: "table", header, rows });
    }
    table = [];
  };

  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(raw);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1]!.slice(0, 3);
      else if (raw.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (fence) continue;
    if (comment) {
      if (raw.includes("-->")) comment = false;
      continue;
    }
    if (/^\s*<!--/.test(raw)) {
      comment = !raw.includes("-->");
      continue;
    }
    if (/^\s*\|/.test(raw)) {
      flushParagraph();
      lastItem = null;
      table.push(raw);
      continue;
    }
    flushTable();
    if (!raw.trim()) {
      flushParagraph();
      if (lastItem) blankSinceItem = true;
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw);
    if (heading) {
      flushParagraph();
      lastItem = null;
      const level = heading[1]!.length;
      while (current !== root && current.level >= level) current = current.parent!;
      const section: Section = { level, title: heading[2]!, nodes: [], children: [], parent: current };
      current.children.push(section);
      current = section;
      continue;
    }
    // Quotes and HTML are notes around the spec, not part of it.
    if (/^\s*(>|<)/.test(raw)) {
      flushParagraph();
      lastItem = null;
      continue;
    }
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(raw);
    if (item && item[3]!.trim()) {
      flushParagraph();
      const node: ItemNode = {
        kind: "item",
        indent: item[1]!.replace(/\t/g, "    ").length,
        text: item[3]!.trim(),
        checkbox: item[2] === undefined ? null : item[2] === " " ? "open" : "done",
        startsList: current.nodes.at(-1)?.kind !== "item",
      };
      current.nodes.push(node);
      lastItem = node;
      blankSinceItem = false;
      continue;
    }
    // A line under an item continues it when it's indented, or follows it directly.
    if (lastItem && (/^\s{2,}/.test(raw) || !blankSinceItem) && current.nodes.at(-1) === lastItem) {
      lastItem.text = `${lastItem.text} ${raw.trim()}`;
      continue;
    }
    lastItem = null;
    paragraph.push(raw.trim());
  }
  flushParagraph();
  flushTable();
  return root;
}

function* walk(section: Section): Generator<Section> {
  yield section;
  for (const child of section.children) yield* walk(child);
}

function pathOf(section: Section): Section[] {
  const path: Section[] = [];
  for (let at: Section | null = section; at && at.level > 0; at = at.parent) path.unshift(at);
  return path;
}

// ---------------------------------------------------------------------------------------------------------------------
// The work in a section

interface WorkItem {
  title: string;
  description: string;
  status: DraftStatus;
  /** The section titles above it, for placing it in a phase. */
  context: string;
  /** The top-level section it came from, and the one it's written in. */
  topSection: Section | null;
  section: Section;
  /** What it's called when the spec refers to it elsewhere ("Comet"), for catalog rows. */
  name: string | null;
  /** The words to place it by (the title without prefixes like "Test:"). */
  matchText: string;
  /** Placed on its own words only, never pulled along with its section (open decisions are each about something else). */
  independent?: boolean;
  order: number;
}

let workOrder = 0;

function workItem(title: string, description: string, status: DraftStatus, section: Section, topSection: Section | null, name: string | null = null, matchText: string = title): WorkItem {
  // The document's own title ("… Design & Polish Spec") says nothing about where one item goes.
  const context = pathOf(section)
    .filter((part) => !(part.level === 1 && part.parent?.level === 0 && part.parent.children.length === 1))
    .map((part) => cleanTitle(part.title))
    .join(" › ");
  return { title, description, status, context, topSection, section, name, matchText, order: (workOrder += 1) };
}

/** One item's title and description: a bold label stays in front ("Light: tiny directional spark…"). */
function describeItem(raw: string): { title: string; description: string } {
  const clean = plainText(raw).replace(/[.;:]+$/, "");
  const title = shortTitle(clean);
  return { title, description: title.replace(/…$/, "").toLowerCase() === clean.toLowerCase() ? "" : clean };
}

function tableItems(table: TableNode, section: Section, topSection: Section | null): WorkItem[] {
  const { header, rows } = table;
  if (header.some((cell) => SKIPPED_TABLE_HEADER.test(cell))) return [];
  const width = Math.max(header.length, ...rows.map((row) => row.length));
  if (width < 1) return [];
  const statusColumn = header.findIndex((cell) => STATUS_HEADER.test(cell));
  const firstColumn = rows.map((row) => plainText(row[0] ?? ""));
  // A first column that repeats ("Shadow Clans", "Shadow Clans", …) groups the rows; the second names each one.
  const grouped = width > 1 && new Set(firstColumn).size < rows.length;
  const isTest = header.some((cell) => /test|accept|criteria|\bqa\b/i.test(cell)) || /test|accept|\bqa\b/i.test(section.title);
  return rows.flatMap((row): WorkItem[] => {
    const cells = row.map(plainText);
    const nameAt = grouped ? 1 : 0;
    const name = cells[nameAt] ?? "";
    if (!name) return [];
    let title: string;
    if (grouped) title = `${header[1] || "Item"}: ${name}`;
    else if (isTest) title = `Test: ${name}`;
    else if (name.split(/\s+/).length <= 3 && cells[1] && !GATE_HEADER.test(header[1] ?? "") && statusColumn !== 1) title = `${name}: ${firstClause(cells[1])}`;
    else title = name;
    const description = cells
      .map((cell, index) => (index === nameAt || index === statusColumn || !cell ? null : `${header[index] || "Detail"}: ${cell}`))
      .filter(Boolean)
      .join("\n");
    const { status } = statusColumn >= 0 ? statusOf(row[statusColumn] ?? "", null) : { status: "todo" as DraftStatus };
    return [workItem(shortTitle(statusOf(title, null).text), description, status, section, topSection, name, `${name} ${grouped ? "" : (cells[1] ?? "")}`)];
  });
}

/** The work written in one section's own text (not its subsections'). */
function sectionWork(section: Section, topSection: Section | null, skip: ReadonlySet<BodyNode>, proseTask = true): WorkItem[] {
  const items: WorkItem[] = [];
  const prose: string[] = [];
  let listIndent = 0;
  let lastTop: WorkItem | null = null;
  // A bold line on its own ("**Working rules:**") heads the list below it; rules and principles there aren't work.
  let skipList = false;
  for (const node of section.nodes) {
    if (skip.has(node)) continue;
    if (node.kind !== "item") skipList = false;
    if (node.kind === "item") {
      if (skipList) continue;
      if (node.startsList) listIndent = node.indent;
      const { text, status } = statusOf(node.text, node.checkbox);
      if (node.indent > listIndent) {
        // Sub-bullets describe the item above them.
        if (lastTop) lastTop.description = [lastTop.description, `- ${plainText(text)}`].filter(Boolean).join("\n");
        continue;
      }
      lastTop = null;
      const clean = plainText(text);
      if (!clean || PROHIBITION.test(clean)) continue;
      const { title, description } = describeItem(text);
      lastTop = workItem(title, description, status, section, topSection);
      items.push(lastTop);
    } else if (node.kind === "table") {
      lastTop = null;
      items.push(...tableItems(node, section, topSection));
    } else {
      lastTop = null;
      const label = boldLabel(node.text);
      if (label && DECISIONS_LABEL.test(label.label)) {
        // The list is the first sentence; what follows is advice about it.
        const rest = label.rest.split(/\.\s+(?=[A-Z])/)[0]!;
        const choices = splitOutside(rest, /;/).length > 1 ? splitOutside(rest, /;/) : splitOutside(rest, /,/);
        for (const choice of choices) {
          const clean = plainText(choice).replace(/[.;:]+$/, "");
          if (clean) items.push({ ...workItem(shortTitle(`Decide: ${clean}`), "", "todo", section, topSection, null, clean), independent: true });
        }
      } else if (label && !label.rest) {
        skipList = CONTEXT_SECTION.test(cleanTitle(label.label)) || /\b(rules|principles|guidelines|conventions|non-goals|out of scope|instructions)\b/i.test(label.label);
      } else if (label && label.rest && !NOTE_LABEL.test(label.label) && label.label.split(/\s+/).length <= 10) {
        const { text, status } = statusOf(cleanTitle(label.label), null);
        items.push(workItem(shortTitle(text), plainText(label.rest), status, section, topSection));
      } else if (!label || !NOTE_LABEL.test(label.label)) {
        prose.push(plainText(node.text));
      }
    }
  }
  // A subsection written as prose ("### 2.5D camera") is one piece of work, described by its text. Not the roadmap's own section.
  const text = section.nodes.some((node) => skip.has(node)) ? "" : prose.join("\n\n");
  if (proseTask && section.level > 0 && text && ((items.length === 0 && text.length >= 40) || text.length >= 240)) {
    const { text: title, status } = statusOf(cleanTitle(section.title), null);
    items.unshift(workItem(shortTitle(title), text.slice(0, 2000), status, section, topSection));
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------------
// The roadmap

interface DraftTask {
  text: string;
  status: DraftStatus;
  details: string[];
  /** Already a finished title (work items); otherwise `text` is shortened into one. */
  title?: string;
  description?: string;
}

interface DraftPhase {
  name: string;
  status: DraftStatus;
  tasks: DraftTask[];
  /** The roadmap's own summary of the phase, for matching work to it. */
  summary: string;
  /** Tasks the roadmap names in passing ("camera, movement, dummy"): dropped when the spec details them elsewhere. */
  seeds: DraftTask[];
  from: "heading" | "table" | "label" | "section";
}

function phaseName(raw: string): { name: string; status: DraftStatus } {
  const { text, status } = statusOf(plainText(raw), null);
  return { name: text.replace(/[.:]+$/, ""), status };
}

/** "| Stage | Build | Done when |" with a row per stage. */
function tablePhases(root: Section): { phases: DraftPhase[]; table: TableNode | null } {
  for (const section of walk(root)) {
    for (const node of section.nodes) {
      if (node.kind !== "table" || node.rows.length < 2) continue;
      const names = node.rows.map((row) => plainText(row[0] ?? ""));
      const headerSaysPhase = PHASE_HEADER.test(node.header[0] ?? "");
      const rowsSayPhase = names.filter((name) => PHASE_START.test(cleanTitle(name)) || PHASE_START.test(name)).length >= Math.ceil(names.length * 0.6);
      if (!headerSaysPhase && !rowsSayPhase) continue;
      const workAt = node.header.findIndex((cell, index) => index > 0 && WORK_HEADER.test(cell) && !GATE_HEADER.test(cell));
      const gateAt = node.header.findIndex((cell, index) => index > 0 && GATE_HEADER.test(cell));
      const statusAt = node.header.findIndex((cell) => STATUS_HEADER.test(cell));
      const work = workAt > 0 ? workAt : [1, 2].find((index) => index !== gateAt && index !== statusAt && index < node.header.length) ?? -1;
      const word = capitalize((node.header[0] ?? "").replace(/s$/i, "").toLowerCase());
      const phases = node.rows.map((row): DraftPhase => {
        const cell = plainText(row[0] ?? "");
        const numbered = /^(\d+[a-z]?)[.):]?\s+(.+)$/.exec(cell);
        const named = headerSaysPhase && numbered && !PHASE_START.test(cell) ? `${word} ${numbered[1]}: ${numbered[2]}` : cell;
        const { name, status: nameStatus } = phaseName(named);
        const rowStatus = statusAt >= 0 ? statusOf(row[statusAt] ?? "", null).status : "todo";
        const seeds = work >= 0 ? splitWorkList(plainText(row[work] ?? "")).map((text): DraftTask => ({ ...statusOf(text, null), details: [] })) : [];
        const gate = gateAt >= 0 ? plainText(row[gateAt] ?? "") : "";
        const tasks: DraftTask[] = gate ? [{ text: `${node.header[gateAt]}: ${gate}`, status: "todo", details: [] }] : [];
        return {
          name,
          status: nameStatus === "done" || rowStatus === "done" ? "done" : nameStatus === "in_progress" || rowStatus === "in_progress" ? "in_progress" : "todo",
          tasks,
          seeds,
          summary: [row[work] ?? "", gate].join(" "),
          from: "table",
        };
      });
      return { phases, table: node };
    }
  }
  return { phases: [], table: null };
}

/** "- **M1 Dashboard:** home, board, phases" (and the bullets under it). */
function labelPhases(root: Section): { phases: DraftPhase[]; used: Set<BodyNode> } {
  const phases: DraftPhase[] = [];
  const used = new Set<BodyNode>();
  for (const section of walk(root)) {
    section.nodes.forEach((node, index) => {
      if (node.kind !== "item" && node.kind !== "para") return;
      const label = boldLabel(node.text);
      if (!label || !namesPhase(label.label)) return;
      const { name, status } = phaseName(cleanTitle(label.label));
      const seeds = splitWorkList(plainText(label.rest)).map((text): DraftTask => ({ ...statusOf(text, null), details: [] }));
      used.add(node);
      const tasks: DraftTask[] = [];
      if (node.kind === "item") {
        for (let next = index + 1; next < section.nodes.length; next += 1) {
          const child = section.nodes[next]!;
          if (child.kind !== "item" || child.indent <= node.indent) break;
          tasks.push({ ...statusOf(child.text, child.checkbox), details: [] });
          used.add(child);
        }
      }
      phases.push({ name, status, tasks: [...seeds, ...tasks], seeds: [], summary: `${name} ${label.rest}`, from: "label" });
    });
  }
  return { phases, used };
}

/** "M1 Dashboard" or "Stage 2: Social and FFA" names a phase; "v1 is done when this scenario passes end to end" is a sentence. */
function namesPhase(text: string): boolean {
  const title = cleanTitle(text);
  return PHASE_START.test(title) && title.split(/\s+/).length <= 8;
}

function isPhaseSection(section: Section): boolean {
  return section.level > 0 && namesPhase(section.title);
}

function isContextSection(section: Section): boolean {
  const title = cleanTitle(section.title);
  return CONTEXT_SECTION.test(title) && title.split(/\s+/).length <= 5;
}

/** The document's own title: a lone top heading. Its prose is an introduction. */
function documentTitle(root: Section): Section | null {
  return root.children.length === 1 && root.children[0]!.level === 1 ? root.children[0]! : null;
}

/** Everything a phase heading holds: its own bullets and every subsection (its intro prose is not a task). */
function workUnder(section: Section, skip: ReadonlySet<BodyNode>): WorkItem[] {
  const items: WorkItem[] = [];
  const visit = (at: Section, own: boolean) => {
    if (!own && isContextSection(at)) return;
    items.push(...sectionWork(at, section, skip, !own));
    for (const child of at.children) visit(child, false);
  };
  visit(section, true);
  return items;
}

/** All work outside the roadmap and outside context sections, in document order. */
function collectWork(root: Section, skip: ReadonlySet<BodyNode>, stopAt: (section: Section) => boolean): WorkItem[] {
  const title = documentTitle(root);
  const items: WorkItem[] = [];
  const visit = (section: Section, top: Section | null) => {
    if (section !== root && (stopAt(section) || (section !== title && isContextSection(section)))) return;
    const topHere = top ?? (section === root || section === title ? null : section);
    if (section !== root && section !== title) items.push(...sectionWork(section, topHere, skip));
    for (const child of section.children) visit(child, topHere);
  };
  visit(root, null);
  return items;
}

// ---------------------------------------------------------------------------------------------------------------------
// Placing work in the roadmap's phases, by the words they share

const STOP_WORDS = new Set(
  "the a an and or of to in on for with by at from as is are be been this that these those it its into than then so such each every any all both either via per not no only also more most less can could should would will must may might use used using make made up out over under same other another new first one two three four five before after when while where which who what how there their they them our your you we he she his her has have had do does done but if else about across between during within without once just still yet very much many some few own".split(
    " ",
  ),
);

/** A light stemmer: styles → style, launches → launch, polished → polish, quests → quest. */
function stem(word: string): string {
  if (word.length <= 4) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ss|us|is)$/.test(word)) return word;
  let stemmed = /(?:ches|shes|xes|zes|sses)$/.test(word) ? word.slice(0, -2) : word.endsWith("s") ? word.slice(0, -1) : word;
  if (stemmed.length > 5 && stemmed.endsWith("ing")) stemmed = stemmed.slice(0, -3);
  else if (stemmed.length > 4 && stemmed.endsWith("ed")) stemmed = stemmed.slice(0, -2);
  return stemmed;
}

function wordsOf(text: string): string[] {
  return (text.toLowerCase().normalize("NFKD").match(/[a-z0-9]+/g) ?? []).filter((word) => word.length >= 2 && !STOP_WORDS.has(word)).map(stem);
}

function weigh(into: Map<string, number>, text: string, weight: number) {
  for (const word of wordsOf(text)) into.set(word, (into.get(word) ?? 0) + weight);
}

/**
 * Puts each piece of work in the phase it shares the most distinctive words with. Words every phase uses count for
 * little; a subsection's items lean together; and a catalog row ("Car: Comet") goes where the spec's plan names it.
 */
function placeWork(phases: DraftPhase[], work: WorkItem[]): void {
  if (phases.length === 0 || work.length === 0) return;
  const profiles = phases.map((phase) => {
    const profile = new Map<string, number>();
    weigh(profile, phase.name, 2);
    weigh(profile, phase.summary, 1.5);
    for (const task of [...phase.seeds, ...phase.tasks]) weigh(profile, task.title ?? task.text, 1);
    return profile;
  });
  const spread = new Map<string, number>();
  for (const profile of profiles) for (const word of profile.keys()) spread.set(word, (spread.get(word) ?? 0) + 1);
  const rarity = (word: string) => Math.log((phases.length + 1) / (spread.get(word) ?? phases.length + 1));

  const scores = new Map<WorkItem, number[]>();
  for (const item of work) {
    const words = new Map<string, number>();
    weigh(words, item.matchText, 2);
    weigh(words, item.description.slice(0, 600), 1);
    weigh(words, item.context, 0.75);
    scores.set(
      item,
      profiles.map((profile) => {
        let score = 0;
        for (const [word, weight] of words) if (profile.has(word)) score += weight * Math.min(profile.get(word)!, 2) * rarity(word);
        return score;
      }),
    );
  }
  // Items written together lean together: add the average of their subsection's scores.
  const bySection = new Map<Section, WorkItem[]>();
  for (const item of work) bySection.set(item.section, [...(bySection.get(item.section) ?? []), item]);
  const leaning = new Map<WorkItem, number[]>();
  for (const item of work) {
    const siblings = item.independent ? [item] : bySection.get(item.section)!.filter((sibling) => !sibling.independent);
    const own = scores.get(item)!;
    leaning.set(
      item,
      own.map((score, index) => score + siblings.reduce((sum, sibling) => sum + scores.get(sibling)![index]!, 0) / siblings.length),
    );
  }

  const placed = new Map<WorkItem, number>();
  const unsure: WorkItem[] = [];
  for (const item of work) {
    const total = leaning.get(item)!;
    let best = -1;
    let bestScore = 0;
    total.forEach((score, index) => {
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = index;
      }
    });
    if (best >= 0 && bestScore >= 1) placed.set(item, best);
    else unsure.push(item);
  }
  // Work with nothing to go on joins the phase most of its section went to; failing that, the last phase (later, not now).
  for (const item of unsure) {
    const votes = new Map<number, number>();
    for (const [other, index] of placed) if (other.topSection && other.topSection === item.topSection) votes.set(index, (votes.get(index) ?? 0) + 1);
    const top = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    placed.set(item, top ? top[0] : phases.length - 1);
  }
  // An outlier that only narrowly prefers another phase rejoins the one most of its section (or top section) went to:
  // "Heavy … greater launch potential" is about combat, not the Live launch phase.
  const majority = (group: WorkItem[]): number | null => {
    if (group.length < 3) return null;
    const votes = new Map<number, number>();
    for (const member of group) if (!member.independent) votes.set(placed.get(member)!, (votes.get(placed.get(member)!) ?? 0) + 1);
    if (votes.size === 0) return null;
    const [index, count] = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
    return count * 2 >= group.length ? index : null;
  };
  const byTop = new Map<Section | null, WorkItem[]>();
  for (const item of work) byTop.set(item.topSection, [...(byTop.get(item.topSection) ?? []), item]);
  const sectionMajority = new Map([...bySection].map(([section, group]) => [section, majority(group)]));
  const topMajority = new Map([...byTop].map(([section, group]) => [section, section ? majority(group) : null]));
  for (const item of work) {
    const home = sectionMajority.get(item.section) ?? topMajority.get(item.topSection) ?? null;
    const at = placed.get(item)!;
    if (home === null || home === at) continue;
    const total = leaning.get(item)!;
    if (!item.independent && total[at]! < 3 * Math.max(total[home]!, 0.5)) placed.set(item, home);
  }
  // "Add Comet and Viper" in a phase brings the catalog rows for Comet and Viper with it.
  const firstPlacement = new Map(placed);
  for (const item of work) {
    if (!item.name || item.name.length < 4 || !/^\p{Lu}/u.test(item.name)) continue;
    const pattern = new RegExp(`(^|[^\\p{L}])${item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u");
    // Only work items count as naming it (other catalog rows mention each other all the time).
    let earliest: number | null = null;
    for (const [other, index] of firstPlacement) {
      if (other.name === null && other.section !== item.section && (earliest === null || index < earliest) && pattern.test(`${other.title} ${other.description}`)) earliest = index;
    }
    if (earliest !== null) placed.set(item, earliest);
  }

  for (const [item, index] of [...placed].sort((a, b) => a[0].order - b[0].order)) {
    phases[index]!.tasks.push({ text: item.title, title: item.title, description: item.description, status: item.status, details: [] });
  }
  // A seed the spec details elsewhere in the same phase is covered by that detail.
  phases.forEach((phase) => {
    const detailed = phase.tasks.filter((task) => task.title !== undefined).map((task) => new Set(wordsOf(`${task.title} ${task.description ?? ""}`)));
    phase.seeds = phase.seeds.filter((seed) => {
      const words = [...new Set(wordsOf(seed.text))];
      if (words.length === 0) return false;
      return !detailed.some((set) => words.filter((word) => set.has(word)).length >= Math.ceil(words.length * 0.6));
    });
  });
}

/** Reads a spec into phases and tasks. Never throws; a spec with no structure comes back with no phases. */
export function parseSpec(markdown: string): SpecPlan {
  workOrder = 0;
  const root = readSections(markdown);

  // The roadmap: phase headings, then a table of stages, then bold milestone labels.
  const headingSections = [...walk(root)].filter(isPhaseSection).filter((section) => !pathOf(section).slice(0, -1).some(isPhaseSection));
  const fromTable = tablePhases(root);
  const fromLabels = labelPhases(root);
  const skip = new Set<BodyNode>([...fromLabels.used, ...(fromTable.table ? [fromTable.table] : [])]);

  let phases: DraftPhase[] = [];
  let inside: (section: Section) => boolean = () => false;
  if (headingSections.length >= 2 || (headingSections.length === 1 && fromTable.phases.length < 2 && fromLabels.phases.length < 2)) {
    // Each phase heading owns everything under it.
    phases = headingSections.map((section): DraftPhase => {
      const { name, status } = phaseName(cleanTitle(section.title));
      const own = workUnder(section, skip);
      const tasks = own.map((item): DraftTask => ({ text: item.title, title: item.title, description: item.description, status: item.status, details: [] }));
      return { name, status, tasks, seeds: [], summary: `${name} ${own.map((item) => item.title).join(" ")}`, from: "heading" };
    });
    inside = (section) => headingSections.includes(section);
  } else if (fromTable.phases.length >= 2) {
    phases = fromTable.phases;
  } else if (fromLabels.phases.length >= 1) {
    phases = fromLabels.phases;
  }

  if (phases.length > 0) {
    placeWork(phases, collectWork(root, skip, inside));
    for (const phase of phases) phase.tasks = phase.from === "table" ? [...phase.seeds, ...phase.tasks.filter((task) => task.title !== undefined), ...phase.tasks.filter((task) => task.title === undefined)] : phase.tasks;
    return finishPlan(phases);
  }

  // No roadmap: each top-level section with work in it is a phase.
  const work = collectWork(root, skip, () => false);
  const groups = new Map<Section | null, DraftPhase>();
  for (const item of work) {
    const phase = groups.get(item.topSection) ?? {
      name: item.topSection ? phaseName(cleanTitle(item.topSection.title)).name : "General",
      status: "todo" as DraftStatus,
      tasks: [],
      seeds: [],
      summary: "",
      from: "section" as const,
    };
    groups.set(item.topSection, phase);
    phase.tasks.push({ text: item.title, title: item.title, description: item.description, status: item.status, details: [] });
  }
  return finishPlan([...groups.values()]);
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
      const described = draftTask.title !== undefined ? { title: draftTask.title, description: draftTask.description ?? "" } : describeItem(draftTask.text);
      const title = described.title.slice(0, TITLE_MAX);
      if (!title) continue;
      const taskKey = specKey(title);
      if (usedTaskKeys.has(taskKey)) continue;
      usedTaskKeys.add(taskKey);
      const details = [described.description, ...draftTask.details.map((detail) => `- ${detail}`)].filter(Boolean).join("\n");
      const status: SpecTaskStatus = draft.status === "done" || draftTask.status === "done" ? "done" : draftTask.status === "in_progress" ? "in_progress" : "backlog";
      tasks.push({ key: taskKey, title, description: details.slice(0, 10_000), status });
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
  tasks: {
    title: string;
    specKey: string | null;
    status: SpecTaskStatus;
    /** The phase it's in, by name. */
    phase?: string | null;
    /** Assigned, claimed at some point, or past Ready: someone has worked on it. */
    touched?: boolean;
  }[];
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
  /** Reading again (replaceEarlier): earlier tasks going to another phase. */
  tasksMoved: number;
  /** Reading again: untouched earlier tasks this reading doesn't have. */
  tasksRemoved: number;
  /** Reading again: earlier tasks this reading doesn't have that someone worked on, so they stay. */
  tasksKept: number;
  /** Reading again: earlier phases left empty. */
  phasesRemoved: string[];
}

/** Whether the board has anything from an earlier import, which reading the spec again would replace. */
export function hasEarlierReading(board: BoardForImport): boolean {
  return board.phases.some((phase) => phase.specKey !== null) || board.tasks.some((task) => task.specKey !== null);
}

/**
 * What importing would do. Matches the database's rules (import_project_plan): by key, then by title; statuses only
 * move forward. With replaceEarlier, what an earlier import added moves to this reading's phases, and the untouched
 * part of it that this reading doesn't have goes.
 */
export function previewImport(plan: SpecPlan, board: BoardForImport, options: { replaceEarlier?: boolean } = {}): ImportPreview {
  const lower = (text: string) => text.trim().toLowerCase();
  const byKey = new Map(board.tasks.filter((task) => task.specKey).map((task) => [task.specKey!, task]));
  const byTitle = new Map<string, BoardForImport["tasks"][number]>();
  for (const task of board.tasks) if (!byTitle.has(lower(task.title))) byTitle.set(lower(task.title), task);
  const phaseKeys = new Set(board.phases.flatMap((phase) => (phase.specKey ? [phase.specKey] : [])));
  const preview: ImportPreview = {
    phasesAdded: 0,
    tasksAdded: 0,
    tasksAdvanced: 0,
    tasksUnchanged: 0,
    tasksDone: 0,
    phasesReplaced: [],
    tasksMoved: 0,
    tasksRemoved: 0,
    tasksKept: 0,
    phasesRemoved: [],
  };
  // Only the first import replaces the template's empty phases (as the database does).
  const firstImport = board.phases.every((phase) => phase.specKey === null);
  const replaced = plan.phases.length > 0 && firstImport ? board.phases.filter((phase) => phase.taskCount === 0) : [];
  preview.phasesReplaced = replaced.map((phase) => phase.name);
  const remaining = board.phases.filter((phase) => !replaced.includes(phase));
  const matched = new Set<BoardForImport["tasks"][number]>();
  const planPhases = new Set<BoardForImport["phases"][number]>();
  // Where each board task ends up, by phase name, to see which earlier phases are left empty.
  const endsIn = new Map(board.tasks.map((task) => [task, task.phase ? lower(task.phase) : null]));
  for (const phase of plan.phases) {
    const existingPhase = remaining.find((candidate) => candidate.specKey === phase.key) ?? remaining.find((candidate) => lower(candidate.name) === lower(phase.name));
    if (existingPhase) planPhases.add(existingPhase);
    else if (!phaseKeys.has(phase.key)) preview.phasesAdded += 1;
    const phaseName = lower(existingPhase?.name ?? phase.name);
    for (const task of phase.tasks) {
      if (task.status === "done") preview.tasksDone += 1;
      const existing = byKey.get(task.key) ?? byTitle.get(lower(task.title));
      if (!existing) {
        preview.tasksAdded += 1;
        continue;
      }
      if (matched.has(existing)) {
        preview.tasksUnchanged += 1;
        continue;
      }
      matched.add(existing);
      if (options.replaceEarlier && existing.specKey) {
        if ((existing.phase ? lower(existing.phase) : null) !== phaseName) preview.tasksMoved += 1;
        endsIn.set(existing, phaseName);
      }
      if (STATUS_RANK[task.status] > STATUS_RANK[existing.status]) preview.tasksAdvanced += 1;
      else preview.tasksUnchanged += 1;
    }
  }
  if (options.replaceEarlier) {
    for (const task of board.tasks) {
      if (!task.specKey || matched.has(task)) continue;
      const touched = task.touched ?? (task.status !== "backlog" && task.status !== "ready");
      if (touched) preview.tasksKept += 1;
      else {
        preview.tasksRemoved += 1;
        endsIn.delete(task);
      }
    }
    const occupied = new Set(endsIn.values());
    preview.phasesRemoved = remaining.filter((phase) => phase.specKey !== null && !planPhases.has(phase) && !occupied.has(lower(phase.name))).map((phase) => phase.name);
  }
  return preview;
}

/** Checks and tidies a plan that came from outside (an agent's import_plan call or analysis) before it reaches the database. */
export function normalizePlan(input: { phases: { name: string; tasks: { title: string; description?: string; status?: string }[] }[] }): SpecPlan {
  const drafts: DraftPhase[] = input.phases.map((phase) => ({
    name: phase.name,
    status: "todo",
    from: "section",
    summary: "",
    seeds: [],
    tasks: phase.tasks.map((task) => {
      // An agent's titles are already titles: keep them whole (only tidied and capped), and its descriptions as written.
      const title = capitalize(plainText(task.title).replace(/[.;:]+$/, "")).slice(0, TITLE_MAX);
      return {
        text: title,
        title,
        description: (task.description ?? "").slice(0, 10_000),
        status: task.status === "done" ? "done" : task.status === "in_progress" || task.status === "in_review" ? "in_progress" : "todo",
        details: [],
      };
    }),
  }));
  const plan = finishPlan(drafts);
  // The agent may say exactly which tasks are Ready, Backlog or In review.
  const given = new Map(input.phases.flatMap((phase) => phase.tasks.map((task) => [specKey(capitalize(plainText(task.title).replace(/[.;:]+$/, "")).slice(0, TITLE_MAX)), task])));
  for (const phase of plan.phases) {
    for (const task of phase.tasks) {
      const source = given.get(task.key);
      if (source && (source.status === "ready" || source.status === "backlog" || source.status === "in_review")) task.status = source.status;
    }
  }
  return plan;
}
