import { posix, win32 } from "node:path";

export interface OrxInstallInputs {
  platform: NodeJS.Platform;
  home: string;
  localAppData: string | undefined;
  /** The app's own executable, which runs orx as Node with ELECTRON_RUN_AS_NODE. */
  executable: string;
  /** orx.mjs inside the app's resources. */
  orxScript: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  pathVariable: string | undefined;
}

export interface OrxInstallPlan {
  binDir: string;
  shimPath: string;
  shim: string;
  /** False when binDir is not on PATH yet, so the person (or the app, with consent) has to add it. */
  onPath: boolean;
}

const MARKER = "Installed by the Orchestratr app";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function cmdQuote(value: string): string {
  if (/["%\r\n]/.test(value)) throw new Error("Paths with quotes or % can't be used in a Windows command shim.");
  return `"${value}"`;
}

/** Where the `orx` command goes and what it contains. Pure, so it can be tested on any platform. */
export function planOrxInstall(inputs: OrxInstallInputs): OrxInstallPlan {
  const windows = inputs.platform === "win32";
  const join = windows ? win32.join : posix.join;
  for (const value of [inputs.supabaseUrl, inputs.supabasePublishableKey]) {
    if (!/^[A-Za-z0-9_.:/-]+$/.test(value)) throw new Error("The server URL and key may only use letters, digits and URL punctuation.");
  }
  const binDir = windows ? join(inputs.localAppData ?? join(inputs.home, "AppData", "Local"), "Orchestratr", "bin") : join(inputs.home, ".local", "bin");
  const shimPath = join(binDir, windows ? "orx.cmd" : "orx");
  const shim = windows
    ? [
        "@echo off",
        `rem ${MARKER}. Runs orx with the Node runtime inside the app.`,
        "setlocal",
        "set ELECTRON_RUN_AS_NODE=1",
        `if not defined ORX_SUPABASE_URL set ORX_SUPABASE_URL=${inputs.supabaseUrl}`,
        `if not defined ORX_SUPABASE_PUBLISHABLE_KEY set ORX_SUPABASE_PUBLISHABLE_KEY=${inputs.supabasePublishableKey}`,
        `${cmdQuote(inputs.executable)} ${cmdQuote(inputs.orxScript)} %*`,
        "",
      ].join("\r\n")
    : [
        "#!/bin/sh",
        `# ${MARKER}. Runs orx with the Node runtime inside the app.`,
        `export ORX_SUPABASE_URL="\${ORX_SUPABASE_URL:-${inputs.supabaseUrl}}"`,
        `export ORX_SUPABASE_PUBLISHABLE_KEY="\${ORX_SUPABASE_PUBLISHABLE_KEY:-${inputs.supabasePublishableKey}}"`,
        `ELECTRON_RUN_AS_NODE=1 exec ${shellQuote(inputs.executable)} ${shellQuote(inputs.orxScript)} "$@"`,
        "",
      ].join("\n");
  const entries = (inputs.pathVariable ?? "").split(windows ? ";" : ":").map((entry) => entry.replace(/[\\/]+$/, ""));
  const onPath = entries.some((entry) => (windows ? entry.toLowerCase() === binDir.toLowerCase() : entry === binDir));
  return { binDir, shimPath, shim, onPath };
}

/** Only replace a shim this app wrote; never someone's own `orx`. */
export function isOwnShim(content: string): boolean {
  return content.includes(MARKER);
}

/** The line added to ~/.zprofile (macOS) or ~/.profile (Linux) when the person agrees, so new terminals find orx. */
export const PROFILE_LINE = 'export PATH="$HOME/.local/bin:$PATH" # Added by the Orchestratr app';

export function profileFile(platform: NodeJS.Platform, home: string): string {
  return posix.join(home, platform === "darwin" ? ".zprofile" : ".profile");
}
