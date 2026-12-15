import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted"&&
    process.env.DEPOTFLOW_PRIVATE_PILOT_BUILD==="I_VERIFY_DISPOSABLE_STANDALONE"?{output:"standalone" as const}:{}),
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
};

export default nextConfig;
