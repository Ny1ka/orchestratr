/** Minimal glob support for file-area leases: `**` spans directories, `*` and `?` stay within one segment. */

function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
}

const regexCache = new Map<string, RegExp>();

export function globToRegExp(glob: string): RegExp {
  const cached = regexCache.get(glob);
  if (cached) return cached;
  const source = normalize(glob);
  let pattern = "";
  let index = 0;
  while (index < source.length) {
    if (source.startsWith("**/", index)) {
      pattern += "(?:.*/)?";
      index += 3;
    } else if (source.startsWith("/**", index) && index + 3 === source.length) {
      pattern += "(?:/.*)?";
      index += 3;
    } else if (source.startsWith("**", index)) {
      pattern += ".*";
      index += 2;
    } else {
      const char = source[index]!;
      pattern += char === "*" ? "[^/]*" : char === "?" ? "[^/]" : char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      index += 1;
    }
  }
  const regex = new RegExp(`^${pattern}$`);
  regexCache.set(glob, regex);
  return regex;
}

export function matchesGlob(path: string, glob: string): boolean {
  return globToRegExp(glob).test(normalize(path));
}

export function matchesAnyGlob(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => matchesGlob(path, glob));
}

/** The directory-safe literal part of a glob before its first wildcard. */
export function globLiteralPrefix(glob: string): string {
  const source = normalize(glob);
  const wildcard = source.search(/[*?[]/);
  return wildcard === -1 ? source : source.slice(0, wildcard);
}

/**
 * Whether two globs could match a common path. Conservative: when both have wildcards it compares their literal
 * prefixes, so `src/**\/*.luau` and `src/**\/*.json` count as overlapping. Overlap is a soft warning, so erring
 * toward "overlap" is the safe side.
 */
export function globsOverlap(a: string, b: string): boolean {
  const left = normalize(a);
  const right = normalize(b);
  const leftHasWildcard = /[*?[]/.test(left);
  const rightHasWildcard = /[*?[]/.test(right);
  if (!leftHasWildcard && !rightHasWildcard) return left === right;
  if (!leftHasWildcard) return matchesGlob(left, right);
  if (!rightHasWildcard) return matchesGlob(right, left);
  const leftPrefix = globLiteralPrefix(left);
  const rightPrefix = globLiteralPrefix(right);
  return leftPrefix.startsWith(rightPrefix) || rightPrefix.startsWith(leftPrefix);
}

export function globSetsOverlap(a: readonly string[], b: readonly string[]): string[] {
  const shared = new Set<string>();
  for (const left of a) {
    for (const right of b) {
      if (globsOverlap(left, right)) shared.add(globLiteralPrefix(left).length >= globLiteralPrefix(right).length ? left : right);
    }
  }
  return [...shared];
}

/** A readable name for the overlapping place, e.g. `src/ReplicatedStorage/Shared/Combat/**` becomes `Shared/Combat`. */
export function describeArea(glob: string): string {
  const prefix = globLiteralPrefix(glob).replace(/\/+$/, "");
  const segments = prefix.split("/").filter(Boolean);
  if (segments[0] === "src") segments.shift();
  if (segments[0] === "ReplicatedStorage" && segments.length > 1) segments.shift();
  return segments.slice(-2).join("/") || glob;
}
