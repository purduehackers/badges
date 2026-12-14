import type { NextConfig } from "next";
import { rendererSources } from "./scripts/build-renderer.ts";

export default async function nextConfig(): Promise<NextConfig> {
  return {
    typedRoutes: true,
    reactCompiler: true,
    webpack(config, { isServer }) {
      // Vercel uses remote Turso. Do not require a platform-specific SQLite
      // binding in a function bundle. Local development still supports file:.
      if (isServer && process.env.VERCEL) {
        config.resolve.alias["@libsql/client$"] = "@libsql/client/http";
        config.resolve.alias["drizzle-orm/libsql$"] = "drizzle-orm/libsql/http";
      }
      return config;
    },
    compiler: { defineServer: await rendererSources() },
    serverExternalPackages: ["@sparticuz/chromium", "@resvg/resvg-js", "puppeteer-core"],
    outputFileTracingIncludes: {
      "/api/designs": ["./src/server/fonts/*"],
      "/api/admin/publication": ["./src/server/fonts/*"],
      "/badges/*": ["./node_modules/@sparticuz/chromium/bin/**/*", "./src/server/fonts/*"],
    },
  };
}
