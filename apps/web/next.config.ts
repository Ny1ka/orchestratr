import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const here = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  transpilePackages: ["@orchestratr/core", "@orchestratr/ui"],
  poweredByHeader: false,
  // The desktop app runs the dashboard itself: a self-contained server it starts on 127.0.0.1.
  output: "standalone",
  outputFileTracingRoot: join(here, "../.."),
};

export default nextConfig;
