import { chmodSync } from "node:fs";
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/worker.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __orxRequire } from 'node:module';\nconst require = __orxRequire(import.meta.url);" },
  legalComments: "none",
  logLevel: "warning",
});
chmodSync("dist/worker.js", 0o755);
