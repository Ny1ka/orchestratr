import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@orchestratr/core", "@orchestratr/ui"],
  poweredByHeader: false,
};

export default nextConfig;
