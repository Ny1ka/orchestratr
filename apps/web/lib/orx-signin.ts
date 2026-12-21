import "server-only";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { orxSessionFileName } from "@orchestratr/core";
import { supabasePublicEnv } from "@/lib/env";

// Signing in the orx command (what coding agents use) for the person using the desktop app, so nobody runs
// `orx login` in a terminal. It's orx's own GitHub sign-in through Supabase, with PKCE, saved to the same file orx reads;
// the dashboard runs it because it's already on this computer. GitHub approves it at once for someone who just signed in.

/** orx's home folder, exactly as orx works it out (ORX_HOME, then XDG_CONFIG_HOME, then ~/.config). */
export function orxHome(): string {
  return process.env.ORX_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "orchestratr");
}

/** The same storage orx uses: one private JSON file per Supabase project. */
class OrxSessionFile {
  readonly path: string;

  constructor(supabaseUrl: string) {
    this.path = join(orxHome(), orxSessionFileName(supabaseUrl));
  }

  read(): Record<string, string> {
    if (!existsSync(this.path)) return {};
    try {
      return JSON.parse(readFileSync(this.path, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private write(values: Record<string, string>): void {
    mkdirSync(orxHome(), { recursive: true, mode: 0o700 });
    writeFileSync(this.path, JSON.stringify(values), { mode: 0o600 });
    chmodSync(this.path, 0o600);
  }

  getItem = (key: string): string | null => this.read()[key] ?? null;
  setItem = (key: string, value: string): void => this.write({ ...this.read(), [key]: value });
  removeItem = (key: string): void => {
    const values = this.read();
    delete values[key];
    this.write(values);
  };
}

/** Only the desktop app signs orx in: it's the one running on the person's computer. */
export function canSignInOrx(): boolean {
  return process.env.ORX_DESKTOP === "1";
}

function orxClient() {
  const { url, publishableKey } = supabasePublicEnv();
  return createClient(url, publishableKey, {
    auth: { flowType: "pkce", storage: new OrxSessionFile(url), persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Who orx is signed in as on this computer, or null. */
export function orxSignedInAs(): string | null {
  const values = new OrxSessionFile(supabasePublicEnv().url).read();
  for (const [key, value] of Object.entries(values)) {
    if (!key.endsWith("-auth-token")) continue;
    try {
      const id = (JSON.parse(value) as { user?: { id?: unknown } }).user?.id;
      if (typeof id === "string") return id;
    } catch {
      return null;
    }
  }
  return null;
}

/** GitHub's sign-in page for orx; it comes back to /auth/orx on this dashboard. */
export async function orxSignInUrl(origin: string): Promise<string | null> {
  const { data, error } = await orxClient().auth.signInWithOAuth({ provider: "github", options: { redirectTo: `${origin}/auth/orx`, skipBrowserRedirect: true } });
  return error || !data.url ? null : data.url;
}

/** Trades the code for orx's own session and saves it where orx looks. */
export async function finishOrxSignIn(code: string): Promise<boolean> {
  const { error } = await orxClient().auth.exchangeCodeForSession(code);
  return !error;
}
