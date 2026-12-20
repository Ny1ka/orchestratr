export type RemoteKind = "RemoteEvent" | "RemoteFunction" | "UnreliableRemoteEvent";

export interface LuauContracts {
  remotes: { name: string; kind: RemoteKind }[];
  exports: string[];
}

export interface ContractChange {
  kind: "remote" | "export";
  path: string;
  name: string;
  change: "added" | "removed" | "changed";
  detail?: string;
}

const REMOTE_KINDS: readonly RemoteKind[] = ["RemoteEvent", "RemoteFunction", "UnreliableRemoteEvent"];
const SHARED_PREFIX = "src/ReplicatedStorage/Shared/";
const IDENTIFIER = "[A-Za-z_][A-Za-z0-9_]*";

function isRemoteKind(value: unknown): value is RemoteKind {
  return typeof value === "string" && (REMOTE_KINDS as readonly string[]).includes(value);
}

/** Modules in Shared are the cross-team interface. Scripts (.server/.client/.local) and tests are not. */
export function isSharedModulePath(path: string): boolean {
  if (!path.startsWith(SHARED_PREFIX) || !/\.(luau|lua)$/.test(path)) return false;
  return !/\.(server|client|local|spec|test)\.(luau|lua)$/.test(path);
}

/**
 * Replaces comments with spaces and string contents with `x`, keeping offsets and line breaks, so later
 * regexes never match inside them. String delimiters stay, so `"RemoteEvent"` is still visible to callers
 * that read literals from the original source at the same offsets.
 */
export function maskLuau(source: string): string {
  const out: string[] = [];
  let index = 0;
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  const longBracket = /(--)?\[(=*)\[/y;
  while (index < source.length) {
    longBracket.lastIndex = index;
    const bracket = longBracket.exec(source);
    if (bracket) {
      const close = `]${bracket[2]}]`;
      const end = source.indexOf(close, index + bracket[0].length);
      const stop = end === -1 ? source.length : end + close.length;
      const chunk = source.slice(index, stop);
      out.push(bracket[1] ? blank(chunk) : `${chunk.slice(0, bracket[0].length)}${blank(chunk.slice(bracket[0].length))}`);
      index = stop;
      continue;
    }
    if (source.startsWith("--", index)) {
      const end = source.indexOf("\n", index);
      const stop = end === -1 ? source.length : end;
      out.push(blank(source.slice(index, stop)));
      index = stop;
      continue;
    }
    const char = source[index]!;
    if (char === '"' || char === "'" || char === "`") {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char && source[cursor] !== "\n") cursor += source[cursor] === "\\" ? 2 : 1;
      cursor = Math.min(cursor, source.length);
      out.push(char, source.slice(index + 1, cursor).replace(/[^\n]/g, "x"), source[cursor] === char ? char : "");
      index = source[cursor] === char ? cursor + 1 : cursor;
      continue;
    }
    out.push(char);
    index += 1;
  }
  return out.join("");
}

function stringAt(source: string, masked: string, start: number): string | null {
  const quote = masked[start];
  if (quote !== '"' && quote !== "'") return null;
  const end = masked.indexOf(quote, start + 1);
  return end === -1 ? null : source.slice(start + 1, end);
}

function remotesFromModelJson(path: string, source: string): LuauContracts["remotes"] {
  try {
    const value = JSON.parse(source) as Record<string, unknown> | null;
    const kind = value?.className ?? value?.ClassName;
    if (!isRemoteKind(kind)) return [];
    const name = path.split("/").pop()!.replace(/\.model\.json$/, "");
    return name ? [{ name, kind }] : [];
  } catch {
    return [];
  }
}

function remotesFromLuau(source: string, masked: string): LuauContracts["remotes"] {
  const remotes: LuauContracts["remotes"] = [];
  const creation = new RegExp(`local\\s+(${IDENTIFIER})\\s*(?::\\s*${IDENTIFIER}\\s*)?=\\s*Instance\\.new\\s*\\(\\s*(["'])`, "g");
  for (const match of masked.matchAll(creation)) {
    const quoteAt = match.index + match[0].length - 1;
    const kind = stringAt(source, masked, quoteAt);
    if (!isRemoteKind(kind)) continue;
    const variable = match[1]!;
    const naming = new RegExp(`(?:^|[^A-Za-z0-9_.])${variable}\\.Name\\s*=\\s*(["'])`, "g");
    for (const nameMatch of masked.slice(quoteAt).matchAll(naming)) {
      const name = stringAt(source, masked, quoteAt + nameMatch.index + nameMatch[0].length - 1);
      if (name) remotes.push({ name, kind });
    }
  }
  return remotes;
}

/** Lua blocks: `if`, `while ... do`, `for ... do`, `do`, `function` close with `end`; `repeat` with `until`. */
const BLOCK_OPENERS = new Set(["function", "if", "do", "repeat"]);
const BLOCK_CLOSERS = new Set(["end", "until"]);

/** Top-level keys of the table literal that opens at `open` (the `{`). */
function tableKeys(source: string, masked: string, open: number): string[] {
  const keys: string[] = [];
  let depth = 0;
  let entryStart = open + 1;
  const word = /[A-Za-z_][A-Za-z0-9_]*/y;
  for (let index = open; index < masked.length; index += 1) {
    const char = masked[index]!;
    if (/[A-Za-z_]/.test(char) && (index === 0 || !/[A-Za-z0-9_]/.test(masked[index - 1]!))) {
      word.lastIndex = index;
      const keyword = word.exec(masked)![0];
      if (BLOCK_OPENERS.has(keyword)) depth += 1;
      else if (BLOCK_CLOSERS.has(keyword)) depth -= 1;
      index += keyword.length - 1;
      continue;
    }
    if (char === "{" || char === "(" || char === "[") depth += 1;
    else if (char === "}" || char === ")" || char === "]") {
      depth -= 1;
      if (depth === 0) {
        collectKey(masked.slice(entryStart, index), entryStart);
        break;
      }
    } else if ((char === "," || char === ";") && depth === 1) {
      collectKey(masked.slice(entryStart, index), entryStart);
      entryStart = index + 1;
    }
  }
  return keys;

  function collectKey(entry: string, offset: number) {
    const identifier = new RegExp(`^\\s*(${IDENTIFIER})\\s*=(?!=)`).exec(entry);
    if (identifier) {
      keys.push(identifier[1]!);
      return;
    }
    const bracketed = /^\s*\[\s*(["'])/.exec(entry);
    if (bracketed) {
      const key = stringAt(source, masked, offset + bracketed[0].length - 1);
      if (key && new RegExp(`^${IDENTIFIER}$`).test(key)) keys.push(key);
    }
  }
}

/** Lines that start at column 0 are top level; a module's interface is written there. */
function topLevel(masked: string, pattern: RegExp): RegExpExecArray[] {
  return [...masked.matchAll(pattern)].filter((match) => match.index === 0 || masked[match.index - 1] === "\n");
}

function exportsFromModule(source: string, masked: string): string[] {
  const names: string[] = [];
  for (const match of topLevel(masked, new RegExp(`export\\s+type\\s+(${IDENTIFIER})`, "g"))) names.push(`type ${match[1]}`);

  const returns = topLevel(masked, new RegExp(`return\\b\\s*`, "g"));
  const last = returns.at(-1);
  if (!last) return names;
  const after = masked.slice(last.index + last[0].length);
  if (after.startsWith("{")) return [...names, ...tableKeys(source, masked, last.index + last[0].length)];
  const returned = new RegExp(`^(${IDENTIFIER})\\s*$`).exec(after.split("\n")[0]!.trim());
  if (!returned) return names;
  const module = returned[1]!;

  const declaration = topLevel(masked, new RegExp(`local\\s+${module}\\s*(?::[^=\\n]+)?=\\s*\\{`, "g"))[0];
  if (declaration) names.push(...tableKeys(source, masked, declaration.index + declaration[0].length - 1));
  for (const match of topLevel(masked, new RegExp(`function\\s+${module}[.:](${IDENTIFIER})\\s*\\(`, "g"))) names.push(match[1]!);
  for (const match of topLevel(masked, new RegExp(`${module}\\.(${IDENTIFIER})\\s*=(?!=)`, "g"))) names.push(match[1]!);
  return names;
}

export function extractContracts(path: string, source: string): LuauContracts {
  const remotes = new Map<string, RemoteKind>();
  let exports: string[] = [];
  if (path.endsWith(".model.json")) {
    for (const remote of remotesFromModelJson(path, source)) remotes.set(remote.name, remote.kind);
  } else if (/\.(luau|lua)$/.test(path)) {
    const masked = maskLuau(source);
    for (const remote of remotesFromLuau(source, masked)) remotes.set(remote.name, remote.kind);
    if (isSharedModulePath(path)) exports = exportsFromModule(source, masked).filter((name) => !name.replace(/^type /, "").startsWith("_"));
  }
  return {
    remotes: [...remotes].map(([name, kind]) => ({ name, kind })).sort((a, b) => a.name.localeCompare(b.name)),
    exports: [...new Set(exports)].sort((a, b) => a.localeCompare(b)),
  };
}

export function diffContracts(path: string, before: string | null, after: string | null): ContractChange[] {
  const previous = extractContracts(path, before ?? "");
  const next = extractContracts(path, after ?? "");
  const changes: ContractChange[] = [];

  const oldRemotes = new Map(previous.remotes.map((remote) => [remote.name, remote.kind]));
  const newRemotes = new Map(next.remotes.map((remote) => [remote.name, remote.kind]));
  for (const name of [...new Set([...oldRemotes.keys(), ...newRemotes.keys()])].sort((a, b) => a.localeCompare(b))) {
    const was = oldRemotes.get(name);
    const now = newRemotes.get(name);
    if (was && !now) changes.push({ kind: "remote", path, name, change: "removed" });
    else if (!was && now) changes.push({ kind: "remote", path, name, change: "added" });
    else if (was && now && was !== now) changes.push({ kind: "remote", path, name, change: "changed", detail: `${was} → ${now}` });
  }

  const oldExports = new Set(previous.exports);
  const newExports = new Set(next.exports);
  for (const name of [...new Set([...oldExports, ...newExports])].sort((a, b) => a.localeCompare(b))) {
    if (oldExports.has(name) && !newExports.has(name)) changes.push({ kind: "export", path, name, change: "removed" });
    else if (!oldExports.has(name) && newExports.has(name)) changes.push({ kind: "export", path, name, change: "added" });
  }
  return changes;
}

function sign(change: ContractChange): string {
  if (change.change === "added") return `+${change.name}`;
  if (change.change === "removed") return `−${change.name}`;
  return `${change.name} (${change.detail})`;
}

function moduleLabel(path: string): string {
  return path.replace(/^src\/ReplicatedStorage\//, "").replace(/\.(luau|lua)$/, "");
}

/** One line for teammates' agents: `Remotes: +DefuseStarted, −BombPlanted; Shared/Combat exports: +applyDamage`. */
export function summarizeContractChanges(changes: readonly ContractChange[]): string {
  const parts: string[] = [];
  const remotes = changes.filter((change) => change.kind === "remote");
  if (remotes.length > 0) parts.push(`Remotes: ${remotes.map(sign).join(", ")}`);
  const byModule = new Map<string, ContractChange[]>();
  for (const change of changes.filter((entry) => entry.kind === "export")) {
    const list = byModule.get(change.path) ?? [];
    list.push(change);
    byModule.set(change.path, list);
  }
  for (const [path, list] of byModule) parts.push(`${moduleLabel(path)} exports: ${list.map(sign).join(", ")}`);
  return parts.join("; ");
}
