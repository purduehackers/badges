import type { NextConfig } from "next";
import { rendererSources } from "./scripts/build-renderer.ts";

// File tracing selects the Node WebSocket adapter. Bun resolves the web
// entry point from the same package even with the HTTP transport.
const tursoFiles = ["./node_modules/@libsql/isomorphic-ws/**/*", "./node_modules/ws/**/*"];

export default async function nextConfig(): Promise<NextConfig> {
  return {
    typedRoutes: true,
    reactCompiler: true,
    webpack(config, { isServer }) {
      // Vercel uses remote Turso. Do not require a platform-specific SQLite
      // binding in a function bundle. Local development still supports file:.
      if (isServer && process.env.VERCEL) {
        config.resolve.alias["./badge-driver.ts$"] = "./badge-driver.vercel.ts";
      }
      return config;
    },
    compiler: { defineServer: await rendererSources() },
    serverExternalPackages: ["@sparticuz/chromium", "@resvg/resvg-js", "puppeteer-core"],
    outputFileTracingIncludes: {
      "/api/designs": [...tursoFiles, "./src/server/fonts/*"],
      "/api/admin/inventory": tursoFiles,
      "/api/admin/handoff": tursoFiles,
      "/api/admin/publication": [...tursoFiles, "./src/server/fonts/*"],
      "/badges/*": [
        ...tursoFiles,
        "./node_modules/@sparticuz/chromium/bin/**/*",
        "./src/server/fonts/*",
      ],
    },
  };
}
