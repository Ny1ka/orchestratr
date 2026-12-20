import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AppConfig, DASHBOARD_ORIGIN, DASHBOARD_PORT } from "./app-config";

export interface DashboardPaths {
  /** Folder holding the bundled dashboard (apps/web/server.js inside it) and host.cjs. */
  root: string;
  /** Where the server's output goes, for troubleshooting. */
  logFile: string;
  /** This app's version. A dashboard on the port is reused only when it's the same version. */
  version: string;
}

const READY_TIMEOUT_MS = 30_000;
/** The parts of the app's environment the server needs (temp and home folders, Windows basics). Nothing like NODE_OPTIONS. */
const PASSED_ENV = ["PATH", "HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "SystemRoot", "LANG"];
const POLL_MS = 150;

const OLD_COPY_WAIT_MS = 15_000;

/**
 * What answers on the dashboard port: null for nothing (or another program), otherwise an Orchestratr dashboard and its
 * version (null for copies from before 0.1.2, which don't say).
 */
async function runningDashboard(): Promise<{ version: string | null } | null> {
  try {
    const response = await fetch(`${DASHBOARD_ORIGIN}/health`, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    if (response.ok) {
      const body = (await response.json().catch(() => null)) as { app?: unknown; version?: unknown } | null;
      if (body?.app === "orchestratr") return { version: typeof body.version === "string" ? body.version : null };
    }
  } catch {
    return null;
  }
  return (await dashboardAnswers()) ? { version: null } : null;
}

/** True when an Orchestratr dashboard (not some other program) is answering on the dashboard port. */
async function dashboardAnswers(): Promise<boolean> {
  try {
    const response = await fetch(`${DASHBOARD_ORIGIN}/login`, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes("Orchestratr");
  } catch {
    return false;
  }
}

async function portTaken(): Promise<boolean> {
  try {
    await fetch(`${DASHBOARD_ORIGIN}/`, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts the dashboard bundled in the app on 127.0.0.1 and resolves once it answers. Runs on the app's own Node
 * (ELECTRON_RUN_AS_NODE), so nothing else needs installing. Returns a function that stops it.
 */
export async function startDashboard(config: AppConfig, paths: DashboardPaths): Promise<() => void> {
  const running = await runningDashboard();
  if (running && running.version === paths.version) return () => undefined;
  if (running) {
    // Most likely the copy this one just updated from, still shutting down. Give it a moment.
    const deadline = Date.now() + OLD_COPY_WAIT_MS;
    while (Date.now() < deadline && (await portTaken())) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (await portTaken()) throw new Error("Another copy of Orchestratr is still running. Quit it, then open Orchestratr again.");
  } else if (await portTaken()) {
    throw new Error(`Another program is using port ${DASHBOARD_PORT} on this computer. Quit it, then open Orchestratr again.`);
  }

  const server = join(paths.root, "apps", "web", "server.js");
  const host = join(paths.root, "host.cjs");
  if (!existsSync(server) || !existsSync(host)) throw new Error("This copy of Orchestratr is missing its dashboard. Download it again.");

  const log = createWriteStream(paths.logFile, { flags: "w" });
  const child: ChildProcess = spawn(process.execPath, [host], {
    cwd: dirname(server),
    env: {
      ...Object.fromEntries(PASSED_ENV.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      PORT: String(DASHBOARD_PORT),
      HOSTNAME: "127.0.0.1",
      ORX_DASHBOARD_SERVER: server,
      // Sign-in goes through the person's browser, where their passkey and saved GitHub login work.
      ORX_DESKTOP: "1",
      ORX_APP_VERSION: paths.version,
      NEXT_PUBLIC_SUPABASE_URL: config.supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.supabasePublishableKey,
      NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL: config.downloadUrl ?? "",
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);

  let exited: string | null = null;
  child.once("exit", (code, signal) => {
    exited = `exited (${signal ?? code})`;
  });
  child.once("error", (error) => {
    exited = error.message;
  });

  const stop = () => {
    child.stdin?.end();
    if (child.exitCode === null) child.kill();
  };

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) break;
    if (await dashboardAnswers()) return stop;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  stop();
  throw new Error(`The dashboard didn't start${exited ? `: it ${exited}` : " in time"}. Details are in ${paths.logFile}.`);
}
