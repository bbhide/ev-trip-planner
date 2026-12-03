import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page here is per-user and reads the session cookie, so the
  // prerender-first defaults from the starter are switched off.
  serverExternalPackages: ["better-sqlite3"],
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
