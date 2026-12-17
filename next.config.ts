import type { NextConfig } from "next";

// cacheComponents stays off: every page reads the session and live money data per request,
// and Cache Components forbids the `runtime` export the PDF routes use (decision log 2026-12-17).
const nextConfig: NextConfig = {
  // `next dev` would otherwise write an AGENTS.md; this repo keeps agent rules in CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
