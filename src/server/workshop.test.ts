import { expect, spyOn, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { POST as inventory } from "../app/api/admin/inventory/route.ts";
import * as auth from "./web-auth.ts";
import { RUBRIC_VERSION, type Review } from "../workflow/contracts.ts";
import { createBadgeStore } from "../workflow/store.ts";
import { assertControl } from "../workflow/service.ts";
import * as reviews from "./db/badge-reviews.ts";
import * as stock from "./db/badge-inventory.ts";
import { handoffAuthor, openDraft, sharedDesign, shareDesign } from "./handoff.ts";
import { DISCORD_GUILD_ID } from "./platform.ts";
import type { BadgeRequest } from "../workflow/api.ts";
import { workshopLink, workshopStatus } from "./workshop.ts";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="1" y="1" width="98" height="48" fill="none" stroke="red" stroke-width="0.01"/><rect x="10" y="10" width="20" height="30" fill="black"/></svg>';
const designer = { id: "1418162647005790344", username: "artist" };
const owner = { id: "id:owner", username: "artist" };
const maker = { id: "id:maker", username: "maker" };
const publisher = { actorId: "1418162647005790345", canPublish: true };
const event = {
  id: "221",
  slug: "7.9",
  name: "Hack Night 7.9",
  version: "7.9",
  date: "2026-11-13",
};
const sheets = [
  {
    widthIn: 4,
    heightIn: 4,
    quantity: 1,
    material: { materialId: "opaque-red", thicknessMm: 3.175 },
  },
];

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "workshop-test-"));
  const url = "file:" + join(dir, "test.db");
  const client = createClient({ url });
  const migrations = join(import.meta.dir, "../../migrations");
  for (const name of [...new Bun.Glob("*.sql").scanSync(migrations)].sort()) {
    await client.executeMultiple(await Bun.file(join(migrations, name)).text());
  }
  const db = drizzle(client, { schema: { ...reviews, ...stock } });
  const store = createBadgeStore(db);
  const file = {
    name: "badge.svg",
    hash: await store.putAsset(Buffer.from(svg), "image/svg+xml"),
  };
  const review: Review = {
    id: crypto.randomUUID(),
    threadId: "1418162647005790346",
    sourceMessageId: "1418162647005790347",
    author: designer,
    generation: 0,
    rubric: RUBRIC_VERSION,
    workshop: {},
    uploads: [file],
    rolesConfirmed: true,
    badge: file,
    checks: [],
    previews: [],
    layouts: [],
    layoutAttempt: 0,
    decisions: [],
  };
  await store.save({ review, actorId: designer.id, eventId: "intake", jobs: [] });
  const draft = { id: review.id, version: 0 };
  const settings = {
    BADGES_PUBLIC_URL: "https://example.test",
    TURSO_DATABASE_URL: url,
    BETTER_AUTH_SECRET: crypto.randomUUID(),
    ID_CLIENT_ID: "badges-test",
    ID_CLIENT_SECRET: crypto.randomUUID(),
  };
  const previous = Object.keys(settings).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, settings);
  const directory = new Map([
    [designer.id, "owner"],
    [publisher.actorId, "maker"],
  ]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(async (request: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(request instanceof Request ? request.url : request.toString());
    const method = options?.method ?? (request instanceof Request ? request.method : "GET");
    expect(url.origin).toBe("https://id.purduehackers.com");
    if (url.pathname === "/api/auth/oauth2/token" && method === "POST")
      return Response.json({ access_token: "test", expires_in: 0 });
    if (url.pathname !== "/api/directory/users" || method !== "GET")
      throw Error("Unexpected request");
    expect(url.searchParams.get("limit")).toBe("2");
    const discord_id = url.searchParams.get("discord_id");
    const sub = discord_id && directory.get(discord_id);
    const users = sub ? [{ sub, roles: [], banned: false, discord_id }] : [];
    return Response.json({ users, next_cursor: null });
  }, originalFetch);

  const now = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(now);
  const read = async () => {
    const stored = await store.get(review.id);
    if (!stored) throw Error("Missing draft");
    const status = await workshopStatus(store, stored, designer.id);
    expect(status).not.toHaveProperty("workshopUrl");
    return { stored, status };
  };
  const issue = async (proof: Partial<BadgeRequest<"access">> = {}) => {
    const {
      stored,
      status: { reviewId, version, threadId, sourceMessageId, userId },
    } = await read();
    const { workshopUrl } = await workshopLink(store, stored, {
      reviewId,
      version,
      threadId,
      sourceMessageId,
      userId,
      actorId: designer.id,
      canPublish: false,
      ...proof,
    });
    const url = new URL(workshopUrl);
    expect(url.origin + url.pathname + url.search).toBe(settings.BADGES_PUBLIC_URL + "/admin");
    expect(url.hash).toMatch(/^#claim=[A-Za-z0-9_-]{43}$/u);
    return url.hash.slice("#claim=".length);
  };
  return {
    store,
    review,
    draft,
    read: async () => (await read()).status,
    issue,
    directory,
    advance: (minutes: number) => clock.mockReturnValue(now + minutes * 60_000),
    async [Symbol.asyncDispose]() {
      clock.mockRestore();
      globalThis.fetch = originalFetch;
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      client.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("the private draft link requires the current Discord button and matching Purdue Hackers ID", async () => {
  await using f = await fixture();
  const { review, draft, store, issue } = f;
  expect(await f.read()).toMatchObject({ step: "draft", version: 0 });
  expect(() =>
    assertControl(
      review,
      {
        person: maker,
        canManufacture: true,
        guildId: DISCORD_GUILD_ID,
        threadId: review.threadId,
      },
      { kind: "event", id: event.id },
    ),
  ).toThrow("workshop");
  for (const proof of [
    { reviewId: crypto.randomUUID() },
    { userId: publisher.actorId },
    { threadId: publisher.actorId },
    { sourceMessageId: publisher.actorId },
    { version: 1 },
    { actorId: publisher.actorId },
    { canPublish: true },
  ])
    await expect(issue(proof)).rejects.toThrow();

  const token = await issue();
  await expect(openDraft(store, draft, owner)).rejects.toThrow("designer");
  await expect(store.access.redeem(token, maker.id)).rejects.toThrow();
  expect(await store.access.redeem(token, owner.id)).toEqual({ kind: "draft", ...draft });
  await expect(store.access.redeem(token, owner.id)).rejects.toThrow();
  await expect(openDraft(store, draft, maker)).rejects.toThrow("designer");
  await expect(openDraft(store, { ...draft, version: 1 }, owner)).rejects.toThrow();
  expect((await openDraft(store, draft, owner)).files.badge.svg).toBe(svg);
  f.directory.delete(designer.id);
  await expect(openDraft(store, draft, owner)).rejects.toThrow();
  f.directory.set(designer.id, "maker");
  await expect(store.access.redeem(await issue(), maker.id)).rejects.toThrow();
});

test("replaced or five-minute-old links fail, and concurrent claims have one winner", async () => {
  await using f = await fixture();
  const { redeem } = f.store.access;
  const replaced = await f.issue();
  const expiring = await f.issue();
  await expect(redeem(replaced, owner.id)).rejects.toThrow();
  f.advance(5);
  await expect(redeem(expiring, owner.id)).rejects.toThrow();
  const fresh = await f.issue();
  const claims = await Promise.allSettled([redeem(fresh, owner.id), redeem(fresh, owner.id)]);
  expect(claims.filter((result) => result.status === "fulfilled")).toEqual([
    { status: "fulfilled", value: { kind: "draft", ...f.draft } },
  ]);
  await expect(redeem(fresh, owner.id)).rejects.toThrow();
});

test("a replacement upload invalidates pending claims and prior access to the new revision", async () => {
  await using f = await fixture();
  const { store, review, issue, draft } = f;
  await store.access.redeem(await issue(), owner.id);
  const stale = await issue();
  await store.save({
    review: { ...review, sourceMessageId: "1418162647005790348" },
    expected: 0,
    actorId: designer.id,
    eventId: "edit",
    jobs: [],
  });
  await expect(store.access.redeem(stale, owner.id)).rejects.toThrow();
  await expect(issue({ version: 0 })).rejects.toThrow();
  const revised = { ...draft, version: 1 };
  await expect(openDraft(store, revised, owner)).rejects.toThrow();
  expect(await store.access.redeem(await issue(), owner.id)).toEqual({ kind: "draft", ...revised });
});

type Workshop = Awaited<ReturnType<typeof fixture>>;
async function designerInput(f: Workshop) {
  const { store, draft, issue } = f;
  await store.access.redeem(await issue(), owner.id);
  const opened = await openDraft(store, draft, owner);
  return {
    files: { badge: opened.files.badge, stampSkipped: true },
    sheets,
    event,
    confirmed: true,
  };
}

async function confirmDesign(f: Workshop) {
  return shareDesign(f.store, await designerInput(f), owner, f.draft);
}

test("only the linked designer confirms the original artwork and materials", async () => {
  await using f = await fixture();
  const { store, draft, issue } = f;
  const input = await designerInput(f);
  const { files } = input;
  await expect(shareDesign(store, input, maker, draft)).rejects.toThrow("designer");
  await expect(
    shareDesign(
      store,
      { ...input, files: { ...files, badge: { ...files.badge, svg: svg + " " } } },
      owner,
      draft,
    ),
  ).rejects.toThrow("changed");
  await expect(shareDesign(store, { ...input, confirmed: false }, owner, draft)).rejects.toThrow();
  const handoff = await shareDesign(store, input, owner, draft);
  expect(await shareDesign(store, input, owner, draft)).toBe(handoff);
  expect(await f.read()).toMatchObject({ step: "confirmed", version: 1 });
  await expect(openDraft(store, draft, owner)).rejects.toThrow();
  await expect(issue()).rejects.toThrow();
  await expect(issue({ ...publisher, canPublish: false })).rejects.toThrow();
  const packet = await sharedDesign(store, handoff, { person: owner, organizer: false });
  expect(handoffAuthor(packet, event, { ...files, sheets })).toEqual(designer);
  expect(() =>
    handoffAuthor(packet, event, { ...files, sheets: [{ ...sheets[0], quantity: 2 }] }),
  ).toThrow("changed");
});

test("a maker grant only covers the confirmed handoff while its Discord account remains linked", async () => {
  await using f = await fixture();
  const { store, issue } = f;
  const handoff = await confirmDesign(f);
  const actor = { person: maker, organizer: false };
  await expect(sharedDesign(store, handoff, actor)).rejects.toThrow();
  const token = await issue(publisher);
  await expect(store.access.redeem(token, owner.id)).rejects.toThrow();
  expect(await store.access.redeem(token, maker.id)).toEqual({ kind: "open", id: handoff });
  await expect(store.access.redeem(token, maker.id)).rejects.toThrow();
  expect((await sharedDesign(store, handoff, actor)).designer).toEqual(designer);
  expect(await store.access.canPublish(owner.id, { handoff })).toBe(false);
  expect(await store.access.canPublish(maker.id, { handoff: "a".repeat(64) })).toBe(false);
  expect(await store.access.canPublish(maker.id, { batchId: crypto.randomUUID() })).toBe(false);
  f.directory.delete(publisher.actorId);
  await expect(sharedDesign(store, handoff, actor)).rejects.toThrow();
  await expect(store.access.redeem(await issue(publisher), maker.id)).rejects.toThrow();
});

test("a workshop publisher cannot use the organizer inventory API", async () => {
  await using f = await fixture();
  const { store, issue } = f;
  const handoff = await confirmDesign(f);
  await store.access.redeem(await issue(publisher), maker.id);
  expect(await store.access.canPublish(maker.id, { handoff })).toBe(true);

  const actor = { person: maker, organizer: false, canPublish: false };
  const identity = spyOn(auth, "identity").mockResolvedValue(actor);
  try {
    const response = await inventory(
      new Request("https://example.test/api/admin/inventory", {
        method: "POST",
        headers: { origin: "https://example.test", "content-type": "application/json" },
        body: JSON.stringify({ kind: "overview" }),
      }),
    );
    expect(identity).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(403);
  } finally {
    identity.mockRestore();
  }
});

test("a fresh maker grant resumes the same batch after expiry, and publication closes access links", async () => {
  await using f = await fixture();
  const { store, issue, review, read } = f;
  const handoff = await confirmDesign(f);
  const batch = (id: string) => ({
    ...review,
    id,
    workshop: undefined,
    threadId: "web:" + id,
    manufacturer: maker,
  });
  const publish = (id: string, version: number) =>
    store.save({
      review: batch(id),
      actorId: maker.id,
      eventId: "publish:" + id,
      jobs: [],
      source: { id: review.id, version, handoff },
    });
  const batchId = crypto.randomUUID();
  await store.access.redeem(await issue(publisher), maker.id);
  const stale = await issue(publisher);
  await expect(publish(batchId, 0)).rejects.toThrow();
  expect(await store.get(batchId)).toBeUndefined();
  await publish(batchId, 1);
  expect(await read()).toMatchObject({ step: "publishing", version: 2 });
  await expect(store.access.redeem(stale, maker.id)).rejects.toThrow();
  await expect(publish(crypto.randomUUID(), 2)).rejects.toThrow();
  f.advance(14);
  expect(await store.access.canPublish(maker.id, { batchId })).toBe(true);
  expect(await store.access.canPublish(maker.id, { handoff })).toBe(true);
  expect(await store.access.canPublish(owner.id, { batchId })).toBe(false);
  f.advance(15);
  expect(await store.access.canPublish(maker.id, { batchId })).toBe(false);
  expect(await store.access.canPublish(maker.id, { handoff })).toBe(false);
  await expect(sharedDesign(store, handoff, { person: maker, organizer: false })).rejects.toThrow();
  await store.save({
    review: { ...batch(batchId), failure: "Interrupted" },
    expected: 0,
    actorId: "worker",
    eventId: "failed",
    jobs: [],
  });
  expect(await read()).toMatchObject({ step: "error", version: 3 });
  await expect(issue({ ...publisher, version: 2 })).rejects.toThrow();
  expect(await store.access.redeem(await issue(publisher), maker.id)).toEqual({
    kind: "open",
    id: handoff,
  });
  expect((await store.get(review.id))?.review.workshop?.batchId).toBe(batchId);
  expect(await store.access.canPublish(maker.id, { batchId })).toBe(true);
  const pending = await issue(publisher);
  const shortlink = "https://example.test/badge";
  await store.save({
    review: {
      ...batch(batchId),
      publication: { commit: "a".repeat(40), url: "https://example.test/archive", shortlink },
    },
    expected: 1,
    actorId: "worker",
    eventId: "ready",
    jobs: [],
  });
  expect(await read()).toMatchObject({ step: "done", published: shortlink, version: 4 });
  await expect(issue(publisher)).rejects.toThrow();
  await expect(store.access.redeem(pending, maker.id)).rejects.toThrow();
  expect(await store.claim(true)).toBeUndefined();
});
