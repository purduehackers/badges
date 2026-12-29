import { expect, test } from "bun:test";
import { requireDevver, privatePublication } from "./devver.ts";

const pilot = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "codex/wack-eve-mcp-daemon",
  BADGES_PUBLIC_URL: "https://wack-devver-badges.vercel.app",
  BADGES_CHANNEL_ID: "1463772489380401310",
  TURSO_DATABASE_URL:
    "libsql://badges-preview-vercel-icfg-nw1h703jccec9xexomkc8wl8.aws-us-east-1.turso.io",
};

test("Devver fails closed on a mixed deployment before connecting to storage", () => {
  expect(privatePublication(pilot)).toBe(true);
  expect(privatePublication({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" })).toBe(
    false,
  );
  for (const key of Object.keys(pilot)) {
    expect(() => privatePublication({ ...pilot, [key]: undefined })).toThrow();
  }
  expect(() =>
    requireDevver({ ...pilot, TURSO_DATABASE_URL: pilot.TURSO_DATABASE_URL + ".other" }),
  ).toThrow();
  expect(() => requireDevver({ ...pilot, VERCEL_ENV: "production" })).toThrow();
  expect(() =>
    privatePublication({ ...pilot, BADGES_PUBLIC_URL: "https://badges.purduehackers.com" }),
  ).toThrow();
  expect(() =>
    privatePublication({ ...pilot, BADGES_CHANNEL_ID: "1418162647005790342" }),
  ).toThrow();
});
