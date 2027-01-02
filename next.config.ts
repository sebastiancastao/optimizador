import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const base: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
};

export default function config(phase: string): NextConfig {
  // Only Vercel serves route.ts directly. The local proxy and standalone worker serve their own APIs.
  if (process.env.VERCEL === "1") return base;
  const workerConfig = { ...base, pageExtensions: ["tsx"] };
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...workerConfig, output: "export" };

  // In development, scripts/dev.mjs runs the workspace and AI APIs (with .env loaded) on PULSO_API_PORT.
  const apiPort = process.env.PULSO_API_PORT || "8787";
  return {
    ...workerConfig,
    // An analysis can take longer than the 30 seconds Next gives a rewrite, above all with a local model.
    experimental: { proxyTimeout: 300_000 },
    async rewrites() {
      return [
        { source: "/api/workspace", destination: `http://127.0.0.1:${apiPort}/api/workspace` },
        { source: "/api/ai", destination: `http://127.0.0.1:${apiPort}/api/ai` },
      ];
    },
  };
}
