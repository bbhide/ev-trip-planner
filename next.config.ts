import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page here is per-user and reads the session cookie, so the
  // prerender-first defaults from the starter are switched off.
  serverExternalPackages: ["better-sqlite3"],
  // Lets a check build run beside a live dev server without sharing its
  // output folder: NEXT_DIST_DIR=.next-check npx next build
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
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
