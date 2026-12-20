import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const release = process.argv.includes("--release");

await build({
  entryPoints: [join(here, "src/main.ts")],
  outfile: join(here, "dist/main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  legalComments: "none",
  logLevel: "warning",
});

// The bundled orx CLI and MCP server. It runs on the app's own Node, so friends don't need Node installed.
const orx = join(here, "../../packages/cli/dist/orx.js");
if (!existsSync(orx)) throw new Error("Build the CLI first: pnpm --filter orchestratr build");
mkdirSync(join(here, "build/orx"), { recursive: true });
copyFileSync(orx, join(here, "build/orx/orx.mjs"));

// Where this copy of the app points. Set by whoever hosts Orchestratr; nothing here is secret.
const localConfig = join(here, "app-config.json");
const fromFile = existsSync(localConfig) ? JSON.parse(readFileSync(localConfig, "utf8")) : {};
const config = {
  dashboardUrl: process.env.ORX_DASHBOARD_URL ?? fromFile.dashboardUrl,
  supabaseUrl: process.env.ORX_SUPABASE_URL ?? fromFile.supabaseUrl,
  supabasePublishableKey: process.env.ORX_SUPABASE_PUBLISHABLE_KEY ?? fromFile.supabasePublishableKey,
};
const missing = Object.entries(config).filter(([, value]) => !value).map(([key]) => key);
if (missing.length > 0) {
  if (release) {
    throw new Error(`Set ORX_DASHBOARD_URL, ORX_SUPABASE_URL and ORX_SUPABASE_PUBLISHABLE_KEY (or apps/desktop/app-config.json) before packaging. Missing: ${missing.join(", ")}`);
  }
  config.dashboardUrl ??= "http://localhost:3000";
  config.supabaseUrl ??= "http://127.0.0.1:54321";
  config.supabasePublishableKey ??= "sb_publishable_local";
  console.warn("desktop: no app config set, using localhost defaults for development.");
}
writeFileSync(join(here, "dist/app-config.json"), `${JSON.stringify(config, null, 2)}\n`);
