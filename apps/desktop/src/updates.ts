import { load } from "js-yaml";

/**
 * The pieces of updating that don't need Electron. The app reads the latest*.yml file electron-builder writes beside
 * each release's installers. Windows and Linux hand it to electron-updater; on macOS, where electron-updater needs a
 * code-signed app, Orchestratr swaps the app itself (see MAC_SWAP_SCRIPT).
 */

export interface UpdateFile {
  /** A file name in the same release. */
  url: string;
  /** Base64 SHA-512 of the file. */
  sha512: string;
  size: number | null;
}

export interface UpdateInfo {
  version: string;
  files: UpdateFile[];
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function parseUpdateInfo(text: string): UpdateInfo {
  const raw = load(text) as { version?: unknown; files?: unknown } | null;
  const version = typeof raw?.version === "string" ? raw.version : null;
  if (!version || !VERSION.test(version)) throw new Error("The update feed has no usable version.");
  if (!Array.isArray(raw?.files) || raw.files.length === 0) throw new Error("The update feed lists no files.");
  const files = raw.files.map((entry: unknown) => {
    const file = entry as { url?: unknown; sha512?: unknown; size?: unknown } | null;
    if (typeof file?.url !== "string" || !file.url) throw new Error("The update feed has a file without a name.");
    if (typeof file.sha512 !== "string" || !file.sha512) throw new Error(`The update feed has no sha512 for ${file.url}.`);
    return { url: file.url, sha512: file.sha512, size: typeof file.size === "number" ? file.size : null };
  });
  return { version, files };
}

/** The Mac update's zip (the dmg is for people installing by hand). */
export function macZipOf(info: UpdateInfo): UpdateFile {
  const zip = info.files.find((file) => file.url.endsWith(".zip"));
  if (!zip) throw new Error("The update has no Mac zip.");
  return zip;
}

/** Where to download a file of the release: always a plain file name under the feed, never another address. */
export function fileUrl(feed: string, file: UpdateFile): string {
  if (!FILE_NAME.test(file.url)) throw new Error(`The update feed names "${file.url}", which isn't a plain file name.`);
  return `${feed.replace(/\/+$/, "")}/${file.url}`;
}

function parts(version: string): { numbers: number[]; pre: string | null } {
  const [main = "", pre] = version.split(/-(.*)/s);
  return { numbers: main.split(".").map((part) => Number.parseInt(part, 10) || 0), pre: pre || null };
}

/** Negative when a is older than b. A prerelease (0.2.0-beta.1) is older than its release (0.2.0). */
export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  return left.pre.localeCompare(right.pre, "en", { numeric: true });
}

export function isNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

/** The .app folder a Mac executable runs from: /Applications/Orchestratr.app for …/Orchestratr.app/Contents/MacOS/Orchestratr. */
export function macBundleOf(executable: string): string | null {
  const match = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable);
  return match ? match[1]! : null;
}

/**
 * Why the app can't replace itself where it is, if it can't: macOS runs apps opened straight from Downloads from a
 * read-only copy ("App Translocation"), and the disk image is read-only too.
 */
export function macUpdateBlocker(bundle: string): "translocated" | "disk-image" | null {
  if (bundle.includes("/AppTranslocation/")) return "translocated";
  if (bundle.startsWith("/Volumes/")) return "disk-image";
  return null;
}

/**
 * Run detached with /bin/sh after the new app is downloaded, checked and unpacked:
 *   $1 the running app's process id, $2 the installed .app, $3 the new .app, $4 the command that opens an app,
 *   $5 the download folder to remove afterwards, $6 a file to write "failed" to if the swap didn't happen.
 * Waits (up to 30 seconds) for the app to quit, puts the new copy in place of the old one (putting the old one back if
 * that fails, for example when macOS's App Management protection says no), clears the download quarantine flag on the
 * checked copy, and opens whichever copy is in place. The reopened app reads the failure file and explains.
 */
export const MAC_SWAP_SCRIPT = `
pid="$1"; app="$2"; new="$3"; opener="$4"; work="$5"; status="$6"
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 300 ]; then exit 1; fi
  sleep 0.1
done
old="$app.old-$$"
if mv "$app" "$old"; then
  if mv "$new" "$app"; then
    rm -rf "$old"
  else
    mv "$old" "$app"
    echo failed > "$status"
  fi
else
  echo failed > "$status"
fi
xattr -dr com.apple.quarantine "$app" 2>/dev/null
rm -rf "$work"
"$opener" "$app"
`;
