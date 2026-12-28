import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createBadgeClient } from "../client.ts";

const channelId = "1418162647005790342";
const guildId = "772576325897945119";
const context = {
  userId: "1418162647005790343",
  threadId: "1418162647005790344",
  messageId: "1418162647005790345",
};
const status = z.object({
  userId: z.literal(context.userId),
  threadId: z.literal(context.threadId),
  sourceMessageId: z.string(),
  reviewId: z.uuid(),
  version: z.int().nonnegative(),
  step: z.literal("draft"),
  workshopUrl: z.never().optional(),
  isDesigner: z.literal(true),
});

test("workshop readiness, authorized intake and source-based recovery over HTTP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "workshop-http-"));
  const path = join(dir, "test.db");
  const db = new Database(path);
  const secret = crypto.randomUUID();
  const server = Bun.spawn(
    [process.execPath, "--no-env-file", "scripts/fixtures/workshop-server.ts"],
    {
      env: {
        BADGES_CHANNEL_ID: channelId,
        DISCORD_GUILD_ID: guildId,
        BADGES_API_SECRET: secret,
        ID_CLIENT_ID: "test",
        BETTER_AUTH_SECRET: crypto.randomUUID(),
        ID_CLIENT_SECRET: "test",
        PAYLOAD_CMS_API_KEY: "test",
        GITHUB_APP_ID: "1",
        GITHUB_APP_INSTALLATION_ID: "2",
        GITHUB_APP_PRIVATE_KEY: "test",
        PHACK_TOKEN: "test",
        TURSO_DATABASE_URL: "file:" + path,
      },
      stderr: "inherit",
      stdout: "pipe",
    },
  );
  try {
    const line = await server.stdout.getReader().read();
    const { origin, size } = z
      .object({ origin: z.url(), size: z.int() })
      .parse(JSON.parse(new TextDecoder().decode(line.value)));
    const ready = () => fetch(origin + "/badges/ready");
    expect((await ready()).status).toBe(503);
    for (const file of [...new Bun.Glob("*.sql").scanSync("migrations")].sort())
      db.exec(await Bun.file("migrations/" + file).text());
    const response = await ready();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ version: 2, channelId, guildId, workshop: true });
    const send = (path: string, body: unknown, bearer = secret) =>
      fetch(origin + "/badges/" + path, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      });
    expect((await send("status", context, "wrong")).status).toBe(401);
    expect((await send("status", context)).status).toBe(404);
    const payload = {
      kind: "workshop",
      messageId: context.messageId,
      content: "",
      principal: { userId: context.userId, username: "designer", canManufacture: false },
      channel: { id: channelId },
      thread: { id: context.threadId, parentId: channelId },
      attachments: ["badge.svg", "stamp.svg"].map((filename) => ({
        filename,
        size,
        url:
          "https://cdn.discordapp.com/attachments/" +
          context.threadId +
          "/" +
          context.messageId +
          "/" +
          filename,
      })),
    };
    for (const rejected of [
      { ...payload, principal: { ...payload.principal, canManufacture: true } },
      { ...payload, thread: { ...payload.thread, parentId: context.threadId } },
      {
        ...payload,
        attachments: [{ ...payload.attachments[0], url: "https://example.org/other.svg" }],
      },
      { ...payload, attachments: [{ ...payload.attachments[0], size: 2 * 1024 * 1024 + 1 }] },
    ])
      expect((await send("submit", rejected)).status).toBe(409);
    // Discard the first success as if Wack lost its acknowledgment.
    expect((await send("submit", payload)).status).toBe(200);
    const api = createBadgeClient(origin, secret);
    const latest = async () => status.parse(await api.post("status", context));
    const draft = await latest();
    expect(draft.sourceMessageId).toBe(context.messageId);
    const proof = {
      reviewId: draft.reviewId,
      version: draft.version,
      actorId: context.userId,
      userId: context.userId,
      threadId: context.threadId,
      sourceMessageId: context.messageId,
      canPublish: false,
    };
    expect((await send("access", proof, "invalid")).status).toBe(401);
    expect((await send("access", { ...proof, reviewId: crypto.randomUUID() })).status).toBe(404);
    expect((await send("access", { ...proof, actorId: context.messageId })).status).toBe(409);
    expect((await send("access", { ...proof, canPublish: true })).status).toBe(409);
    const grant = await send("access", proof);
    expect(grant.headers.get("cache-control")).toContain("no-store");
    const access = await api.post("access", proof);
    const url = new URL(access.workshopUrl);
    expect(url.origin + url.pathname).toBe("https://" + new URL(origin).host + "/admin");
    expect(url.hash).toMatch(/^#claim=[A-Za-z0-9_-]{43}$/u);
    expect(await api.post("submit", payload)).toEqual({ handled: true });
    expect(await latest()).toEqual(draft);
    expect((await send("status", { ...context, userId: "1418162647005790399" })).status).toBe(409);
    expect(
      (await send("submit", { ...payload, attachments: payload.attachments.slice(0, 1) })).status,
    ).toBe(409);
    const revision = {
      ...payload,
      messageId: "1418162647005790346",
      attachments: payload.attachments.slice(0, 1),
    };
    await api.post("submit", revision);
    expect((await send("access", proof)).status).toBe(409);
    const revised = await latest();
    expect(revised.sourceMessageId).toBe(revision.messageId);
    expect(revised.reviewId).toBe(draft.reviewId);
    expect(revised.version).toBeGreaterThan(draft.version);
    expect(db.query("SELECT COUNT(*) AS n FROM badge_reviews").get()).toEqual({ n: 1 });
    expect(db.query("SELECT COUNT(*) AS n FROM badge_jobs").get()).toEqual({ n: 0 });
  } finally {
    server.kill();
    await server.exited;
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
