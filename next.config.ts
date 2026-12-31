import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      {
        source: "/teckna/tack",
        destination: "/teckna-avtal/tack",
        permanent: true,
      },
    ];
  },
  experimental: {
    // Keep production builds stable in constrained CI/container runners.
    // This only affects build-time worker parallelism, not runtime performance.
    cpus: 4,
  },
};

export default function config(phase: string): NextConfig {
  if (phase !== "phase-production-build") return nextConfig;
  return { ...nextConfig, env: { GRIDEX_BUILD_TIMESTAMP: new Date().toISOString() } };
}
