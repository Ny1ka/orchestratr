/** Baked into the app at build time by whoever publishes it. Nothing here is secret: the publishable key is public. */
export interface AppConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  /** Where people download the app, for the invite message and the setup guide. Null when unknown. */
  downloadUrl: string | null;
  /**
   * Where the app looks for updates: the folder holding each release's latest*.yml and installers. For GitHub releases
   * it follows from the download page (…/releases/latest/download). Null when the app can't update itself.
   */
  updateUrl: string | null;
}

/** GitHub serves the newest release's files at …/releases/latest/download/<name>. */
function updateUrlFor(downloadUrl: string | null): string | null {
  return downloadUrl && /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/latest$/.test(downloadUrl) ? `${downloadUrl}/download` : null;
}

/**
 * The dashboard runs inside the app, on this port of 127.0.0.1 only. Fixed, so Supabase's sign-in redirect allow-list
 * can name it once: http://127.0.0.1:47616/**
 */
export const DASHBOARD_PORT = 47616;
export const DASHBOARD_ORIGIN = `http://127.0.0.1:${DASHBOARD_PORT}`;

export const APP_SCHEME = "orchestratr";

function httpsUrl(raw: unknown, name: string, { allowLocal }: { allowLocal: boolean }): string {
  if (typeof raw !== "string" || !raw) throw new Error(`app-config.json is missing ${name}.`);
  const parsed = new URL(raw);
  const local = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(allowLocal && local)) throw new Error(`${name} must be https${allowLocal ? " (or http on localhost)" : ""}.`);
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function parseAppConfig(value: unknown): AppConfig {
  const config = value as Partial<Record<keyof AppConfig, unknown>> | null;
  if (typeof config?.supabasePublishableKey !== "string" || !config.supabasePublishableKey) throw new Error("app-config.json is missing supabasePublishableKey.");
  const downloadUrl = config.downloadUrl ? httpsUrl(config.downloadUrl, "downloadUrl", { allowLocal: false }) : null;
  return {
    supabaseUrl: httpsUrl(config.supabaseUrl, "supabaseUrl", { allowLocal: true }),
    supabasePublishableKey: config.supabasePublishableKey,
    downloadUrl,
    updateUrl: config.updateUrl ? httpsUrl(config.updateUrl, "updateUrl", { allowLocal: true }) : updateUrlFor(downloadUrl),
  };
}

/**
 * Pages the window may show itself: the dashboard only. Everything else, GitHub's sign-in included, opens in the
 * person's browser, where their passkeys and saved logins work.
 */
export function isInAppUrl(target: string): boolean {
  try {
    return new URL(target).origin === DASHBOARD_ORIGIN;
  } catch {
    return false;
  }
}

/** The window's last stop after a browser sign-in, when the app comes back to the front. */
export function isBrowserSignInDone(target: string): boolean {
  try {
    const url = new URL(target);
    return url.origin === DASHBOARD_ORIGIN && url.pathname === "/auth/browser/done";
  } catch {
    return false;
  }
}

/**
 * Links the app hands to the system. Web and mail links, and GitHub Desktop's "open this repository" link (the setup
 * guide's way to get the code without a terminal). Never file:, javascript: or any other custom scheme.
 */
export function isExternalSafe(target: string): boolean {
  try {
    const url = new URL(target);
    if (url.protocol === "x-github-client:") return url.host === "openRepo" && /^\/https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url.pathname);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
}

const GITHUB_RESULTS = new Set(["connected", "requested", "not-configured", "expired", "not-owner", "no-access", "failed"]);
const PROJECT_PAGES = new Set(["setup", "settings"]);

function githubQuery(url: URL): string {
  const result = url.searchParams.get("github");
  return result && GITHUB_RESULTS.has(result) ? `?github=${result}` : "";
}

/**
 * The dashboard page an orchestratr:// link opens, or null for anything else. Only these shapes:
 * orchestratr://join/<invite token>, and the pages GitHub sends people back to after connecting:
 * orchestratr://new, orchestratr://settings, orchestratr://p/<slug>/setup and orchestratr://p/<slug>/settings, each with ?github=<result>.
 */
export function deepLinkPath(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:`) return null;
  // orchestratr://join/<token> parses with host "join"; orchestratr:///join/<token> with an empty host.
  const parts = [url.host, ...url.pathname.split("/")].filter(Boolean);
  if (parts.length === 2 && parts[0] === "join" && /^[A-Za-z0-9_-]{43}$/.test(parts[1]!)) return `/join/${parts[1]}`;
  if (parts.length === 1 && (parts[0] === "new" || parts[0] === "settings")) return `/${parts[0]}${githubQuery(url)}`;
  if (parts.length === 3 && parts[0] === "p" && /^[a-z0-9-]{1,64}$/.test(parts[1]!) && PROJECT_PAGES.has(parts[2]!)) return `/p/${parts[1]}/${parts[2]}${githubQuery(url)}`;
  return null;
}

/** The orchestratr:// link among a process's arguments (Windows and Linux pass it there), if any. */
export function deepLinkFromArgs(args: readonly string[]): string | null {
  return args.find((arg) => arg.startsWith(`${APP_SCHEME}:`)) ?? null;
}
