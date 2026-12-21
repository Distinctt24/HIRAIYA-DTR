import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@hiraiya/core"],
  poweredByHeader: false,
};

export default nextConfig;
