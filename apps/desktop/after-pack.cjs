// electron-builder afterPack hook: puts the staged dashboard (build/dashboard, made by build.mjs) into the packaged
// app's resources, node_modules and all.
const { cpSync, existsSync, rmSync } = require("node:fs");
const { join } = require("node:path");

exports.default = async function afterPack(context) {
  const source = join(__dirname, "build", "dashboard");
  if (!existsSync(join(source, "node_modules", "next"))) throw new Error("after-pack: build/dashboard is missing; run node build.mjs first.");
  const resources =
    context.electronPlatformName === "darwin"
      ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : join(context.appOutDir, "resources");
  const target = join(resources, "dashboard");
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
};
