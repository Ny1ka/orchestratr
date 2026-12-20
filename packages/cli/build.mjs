import { chmodSync, readFileSync } from "node:fs";
import { build } from "esbuild";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/orx.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __orxRequire } from 'node:module';\nconst require = __orxRequire(import.meta.url);" },
  define: { __ORX_VERSION__: JSON.stringify(version) },
  legalComments: "none",
  logLevel: "warning",
});

chmodSync("dist/orx.js", 0o755);
