import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "../web");
const release = process.argv.includes("--release");
const skipDashboard = process.argv.includes("--skip-dashboard");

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

// Which Supabase project this copy of the app uses, and where people download it. Public values, set by whoever publishes it.
const localConfig = join(here, "app-config.json");
const fromFile = existsSync(localConfig) ? JSON.parse(readFileSync(localConfig, "utf8")) : {};
const config = {
  supabaseUrl: process.env.ORX_SUPABASE_URL || fromFile.supabaseUrl,
  supabasePublishableKey: process.env.ORX_SUPABASE_PUBLISHABLE_KEY || fromFile.supabasePublishableKey,
  downloadUrl: process.env.ORX_DOWNLOAD_URL || fromFile.downloadUrl || null,
  // Where the app checks for updates. Unset, GitHub release download pages work it out themselves.
  updateUrl: process.env.ORX_UPDATE_URL || fromFile.updateUrl || null,
};
const missing = ["supabaseUrl", "supabasePublishableKey"].filter((key) => !config[key]);
if (missing.length > 0) {
  if (release) {
    throw new Error(`Set ORX_SUPABASE_URL and ORX_SUPABASE_PUBLISHABLE_KEY (or apps/desktop/app-config.json) before packaging. Missing: ${missing.join(", ")}`);
  }
  config.supabaseUrl ||= "http://127.0.0.1:54321";
  config.supabasePublishableKey ||= "sb_publishable_local";
  console.warn("desktop: no app config set, using a local Supabase for development.");
}
writeFileSync(join(here, "dist/app-config.json"), `${JSON.stringify(config, null, 2)}\n`);

if (!skipDashboard) stageDashboard();

/**
 * Builds the dashboard (apps/web) as a self-contained Next.js server and copies it to build/dashboard, which the
 * app ships and runs on 127.0.0.1. pnpm's standalone output links each package to its dependencies; installers
 * and Windows handle links badly, so the packages are copied into one plain node_modules instead.
 */
function stageDashboard() {
  execFileSync(process.execPath, [join(web, "node_modules/next/dist/bin/next"), "build"], {
    cwd: web,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: config.supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.supabasePublishableKey,
      NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL: config.downloadUrl ?? "",
    },
  });

  const standalone = join(web, ".next/standalone");
  const out = join(here, "build/dashboard");
  rmSync(out, { recursive: true, force: true });

  // The server and its compiled pages, without the linked node_modules beside them.
  cpSync(join(standalone, "apps/web"), join(out, "apps/web"), {
    recursive: true,
    filter: (source) => !relative(join(standalone, "apps/web"), source).split(/[\\/]/).includes("node_modules"),
  });
  cpSync(join(web, ".next/static"), join(out, "apps/web/.next/static"), { recursive: true });
  cpSync(join(web, "public"), join(out, "apps/web/public"), { recursive: true });

  // Every package pnpm put in the standalone store, flattened. sharp (next/image) isn't used and is per-chip, so it stays out.
  const store = join(standalone, "node_modules/.pnpm");
  const placed = new Map();
  for (const entry of readdirSync(store)) {
    if (entry === "node_modules") continue;
    const modules = join(store, entry, "node_modules");
    if (!existsSync(modules)) continue;
    for (const name of readdirSync(modules)) {
      const names = name.startsWith("@") ? readdirSync(join(modules, name)).map((inner) => `${name}/${inner}`) : [name];
      for (const pkg of names) {
        const source = join(modules, pkg);
        if (lstatSync(source).isSymbolicLink()) continue;
        if (pkg === "sharp" || pkg.startsWith("@img/")) continue;
        const version = versionOf(entry, pkg);
        const earlier = placed.get(pkg);
        if (earlier) {
          // One copy per package fits here. Within a major version semver promises compatibility, so the newest serves
          // everyone; different majors can't share.
          if (major(earlier) !== major(version)) {
            throw new Error(`desktop: ${pkg} ${earlier} and ${version} are both in the dashboard; this flat copy can't hold both.`);
          }
          if (compareVersions(version, earlier) <= 0) continue;
          rmSync(join(out, "node_modules", pkg), { recursive: true, force: true });
        }
        placed.set(pkg, version);
        cpSync(source, join(out, "node_modules", pkg), { recursive: true });
      }
    }
  }
  copyFileSync(join(here, "src/dashboard-host.cjs"), join(out, "host.cjs"));

  const links = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) links.push(relative(out, path));
      else if (stat.isDirectory()) walk(path);
    }
  };
  walk(out);
  if (links.length > 0) throw new Error(`desktop: the dashboard copy still has links: ${links.slice(0, 5).join(", ")}`);
  console.log(`desktop: dashboard staged with ${placed.size} packages.`);
}

/** The version in a pnpm store folder name: semver@7.8.6, @scope+name@1.2.3_peer, name@1.0.0(peer@2). */
function versionOf(entry, pkg) {
  return entry.slice(pkg.replace("/", "+").length + 1).split(/[_(]/)[0];
}

function major(version) {
  return Number.parseInt(version, 10);
}

function compareVersions(a, b) {
  const left = a.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}
