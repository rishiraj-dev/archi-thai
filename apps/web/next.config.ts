import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@gmach/zoning-engine"],
};

export default nextConfig;
