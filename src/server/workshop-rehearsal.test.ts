import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("Devver workshop from Discord intake through both ID claims to private publication", async () => {
  const dir = await mkdtemp(join(tmpdir(), "devver-workshop-"));
  try {
    // A separate process isolates identity, network fixtures, directory cache and DB singleton.
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "scripts/fixtures/workshop-rehearsal.ts"],
      {
        env: {
          REHEARSAL_DB: join(dir, "workshop.db"),
          VERCEL_ENV: "preview",
          VERCEL_GIT_COMMIT_REF: "codex/wack-eve-mcp-daemon",
          BADGES_PUBLIC_URL: "https://wack-devver-badges.vercel.app",
          BADGES_CHANNEL_ID: "1463772489380401310",
          BADGES_API_SECRET: crypto.randomUUID(),
          BETTER_AUTH_SECRET: crypto.randomUUID(),
          ID_CLIENT_ID: "fixture",
          ID_CLIENT_SECRET: "fixture",
          PAYLOAD_CMS_API_KEY: "fixture",
          TURSO_AUTH_TOKEN: "fixture",
          TURSO_DATABASE_URL:
            "libsql://badges-preview-vercel-icfg-nw1h703jccec9xexomkc8wl8.aws-us-east-1.turso.io",
        },
        stdout: "pipe",
        stderr: "inherit",
      },
    );
    const report = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(report.trim()).toBe("draft confirmed publishing done downloaded");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
