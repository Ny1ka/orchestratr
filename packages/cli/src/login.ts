import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, SupabaseCoordinationApi, type ServerConfig } from "./api/supabase";
import type { ProjectConfig } from "./config";
import { orxHome, SessionStore } from "./session";

/** Fixed so it can be listed once in Supabase's redirect allow-list: http://127.0.0.1:47615/callback */
export const LOGIN_CALLBACK_PORT = 47615;
export const LOGIN_CALLBACK_URL = `http://127.0.0.1:${LOGIN_CALLBACK_PORT}/callback`;
const LOGIN_TIMEOUT_MS = 5 * 60_000;

interface SavedServer extends ServerConfig {
  webUrl?: string;
}

function serverFile(): string {
  return join(orxHome(), "server.json");
}

export function saveServer(server: SavedServer): void {
  mkdirSync(orxHome(), { recursive: true, mode: 0o700 });
  writeFileSync(serverFile(), `${JSON.stringify(server, null, 2)}\n`, { mode: 0o600 });
}

/** The server to talk to: the linked project's, then ORX_SUPABASE_URL/ORX_SUPABASE_PUBLISHABLE_KEY, then the one saved by `orx login`. */
export function resolveServer(project: ProjectConfig | null): SavedServer | null {
  if (project) return { supabaseUrl: project.supabaseUrl, publishableKey: project.publishableKey };
  const url = process.env.ORX_SUPABASE_URL;
  const key = process.env.ORX_SUPABASE_PUBLISHABLE_KEY;
  if (url && key) return { supabaseUrl: url, publishableKey: key };
  if (!existsSync(serverFile())) return null;
  try {
    return JSON.parse(readFileSync(serverFile(), "utf8")) as SavedServer;
  } catch {
    return null;
  }
}

export function connect(server: ServerConfig): { client: SupabaseClient; api: SupabaseCoordinationApi; store: SessionStore } {
  const store = new SessionStore(server.supabaseUrl);
  const client = createSupabaseClient(server, store);
  return { client, api: new SupabaseCoordinationApi(client), store };
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

const PAGE = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;background:#0b0b0c;color:#ededed;display:grid;place-items:center;height:100vh;margin:0"><div><h1 style="font-size:18px">${title}</h1><p>${body}</p></div>`;

/**
 * GitHub sign-in through Supabase with PKCE. A one-shot server on 127.0.0.1 receives the code; the session is
 * stored in a private file and is never printed.
 */
export async function browserLogin(client: SupabaseClient, log: (line: string) => void): Promise<string> {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", LOGIN_CALLBACK_URL);
    if (url.pathname !== "/callback") {
      response.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get("code");
    const failure = url.searchParams.get("error_description") ?? url.searchParams.get("error");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (code) {
      response.end(PAGE("Signed in to Orchestratr", "You can close this tab and go back to your terminal."));
      resolveCode(code);
    } else {
      response.end(PAGE("Sign-in failed", "Go back to your terminal and try again."));
      rejectCode(new Error(failure ?? "No authorization code came back."));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "EADDRINUSE" ? new Error(`Port ${LOGIN_CALLBACK_PORT} is busy. Close the other orx login and try again.`) : error),
    );
    server.listen(LOGIN_CALLBACK_PORT, "127.0.0.1", resolve);
  });

  const timeout = setTimeout(() => rejectCode(new Error("Timed out waiting for the browser sign-in.")), LOGIN_TIMEOUT_MS);
  try {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: LOGIN_CALLBACK_URL, skipBrowserRedirect: true },
    });
    if (error || !data.url) throw new Error(error?.message ?? "Could not start the GitHub sign-in.");
    log("Opening your browser to sign in with GitHub. If it doesn't open, visit:");
    log(data.url);
    openBrowser(data.url);
    const code = await codePromise;
    const exchange = await client.auth.exchangeCodeForSession(code);
    if (exchange.error || !exchange.data.user) throw new Error(exchange.error?.message ?? "Sign-in did not complete.");
    const meta = exchange.data.user.user_metadata as { user_name?: string; full_name?: string };
    return meta.user_name ?? meta.full_name ?? exchange.data.user.email ?? "you";
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}
