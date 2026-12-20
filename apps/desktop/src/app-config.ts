/** Baked into the app at build time by whoever hosts Orchestratr. Nothing here is secret: the publishable key is public. */
export interface AppConfig {
  dashboardUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
}

export function parseAppConfig(value: unknown): AppConfig {
  const config = value as Partial<AppConfig> | null;
  const url = (raw: unknown, name: string): string => {
    if (typeof raw !== "string") throw new Error(`app-config.json is missing ${name}.`);
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))) {
      throw new Error(`${name} must be https (or http on localhost).`);
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  };
  if (typeof config?.supabasePublishableKey !== "string" || !config.supabasePublishableKey) throw new Error("app-config.json is missing supabasePublishableKey.");
  return {
    dashboardUrl: url(config.dashboardUrl, "dashboardUrl"),
    supabaseUrl: url(config.supabaseUrl, "supabaseUrl"),
    supabasePublishableKey: config.supabasePublishableKey,
  };
}

/**
 * Pages the window may show itself: the dashboard, and the sign-in hops through Supabase and GitHub.
 * Anything else opens in the person's browser.
 */
export function isInAppUrl(target: string, config: AppConfig): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const allowed = new Set([new URL(config.dashboardUrl).origin, new URL(config.supabaseUrl).origin, "https://github.com"]);
  return allowed.has(url.origin);
}

/** Links the app hands to the system browser. Never file:, javascript: or custom schemes. */
export function isExternalSafe(target: string): boolean {
  try {
    const { protocol } = new URL(target);
    return protocol === "https:" || protocol === "http:" || protocol === "mailto:";
  } catch {
    return false;
  }
}
