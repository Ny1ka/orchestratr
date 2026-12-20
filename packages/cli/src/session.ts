import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where orx keeps per-user state (sessions). ORX_HOME overrides it, which tests use. */
export function orxHome(): string {
  return process.env.ORX_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "orchestratr");
}

/** A supabase-js storage adapter backed by one private JSON file per server. Tokens never leave this file. */
export class SessionStore {
  private readonly path: string;

  constructor(supabaseUrl: string) {
    const key = supabaseUrl.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9.-]/g, "_");
    this.path = join(orxHome(), `session-${key}.json`);
  }

  private read(): Record<string, string> {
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

  setItem = (key: string, value: string): void => {
    this.write({ ...this.read(), [key]: value });
  };

  removeItem = (key: string): void => {
    const values = this.read();
    delete values[key];
    this.write(values);
  };

  clear(): void {
    this.write({});
  }
}
