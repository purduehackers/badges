import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { GET } from "../app/api/admin/archive/[batchId]/[commit]/route.ts";
import { packingInput } from "../lib/designs.ts";
import { createBadgeInventory } from "../workflow/inventory.ts";
import { contextHash, hash } from "../workflow/review.ts";
import { confirmations } from "../workflow/service.ts";
import { createBadgeStore } from "../workflow/store.ts";
import { createWorker } from "../workflow/worker.ts";
import * as dbModule from "./db/index.ts";
import * as reviews from "./db/badge-reviews.ts";
import * as stock from "./db/badge-inventory.ts";
import * as devver from "./devver.ts";
import * as auth from "./web-auth.ts";
import { createPreviewPublisher } from "./preview-publisher.ts";
import { publicationFiles } from "./publisher.ts";
import { stageWebBatch, webLayout } from "./web-batch.ts";

const pilot = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "codex/wack-eve-mcp-daemon",
  BADGES_PUBLIC_URL: "https://wack-devver-badges.vercel.app",
  BADGES_CHANNEL_ID: "1463772489380401310",
  TURSO_DATABASE_URL:
    "libsql://badges-preview-vercel-icfg-nw1h703jccec9xexomkc8wl8.aws-us-east-1.turso.io",
};
const person = { id: "id:maker", username: "maker" };
const event = {
  id: "221",
  slug: "7.9",
  name: "Hack Night 7.9",
  version: "7.9",
  date: "2026-11-13",
};
const material = { materialId: "opaque-red", thicknessMm: 3.175 };
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="1" y="1" width="98" height="48" fill="none" stroke="red" stroke-width="0.01"/><rect x="10" y="10" width="20" height="30" fill="black"/></svg>';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "devver-archive-"));
  const client = createClient({ url: "file:" + join(dir, "workshop.db") });
  const migrations = join(import.meta.dir, "../../migrations");
  for (const name of [...new Bun.Glob("*.sql").scanSync(migrations)].sort())
    await client.executeMultiple(await Bun.file(join(migrations, name)).text());
  const db = drizzle(client, { schema: { ...reviews, ...stock } });
  const store = createBadgeStore(db);
  const inventory = createBadgeInventory(db);
  await db.insert(stock.badgeStock).values({
    id: "a".repeat(24),
    ...material,
    widthIn: 4,
    heightIn: 4,
    updatedAt: Date.now(),
    quantity: 1,
  });
  const input = packingInput.parse({
    badge: { name: "badge.svg", svg },
    stampSkipped: true,
    confirmed: true,
    sheets: [{ widthIn: 4, heightIn: 4, quantity: 1, material }],
    target: 2,
    minSizeIn: 1.8,
    maxSizeIn: 2.5,
  });
  const layout = await webLayout(input, store);
  const batch = await stageWebBatch(input, event, layout.id, person, store);
  batch.stockPlan = await inventory.plan([material], batch.layouts[0].sheetSizes);
  batch.decisions = confirmations(batch, person);
  batch.approval = { context: contextHash(batch), reviewer: person };
  await store.save({ review: batch, actorId: person.id, eventId: "approve", jobs: ["archive"] });
  const review = async () => (await store.get(batch.id))!.review;
  const verify = devver.requireDevver;
  const env = { ...pilot };
  const guard = spyOn(devver, "requireDevver").mockImplementation(() => verify(env));
  const getDb = spyOn(dbModule, "getDb").mockReturnValue(db);
  const identity = spyOn(auth, "identity").mockResolvedValue({
    person,
    organizer: true,
    canPublish: true,
  });
  const publisher = createPreviewPublisher(store);
  const worker = createWorker(
    store,
    { events: async () => [event], event: async () => event },
    publisher,
    async () => {
      throw Error("Unexpected render");
    },
    inventory,
  );
  return {
    async [Symbol.asyncDispose]() {
      identity.mockRestore();
      getDb.mockRestore();
      guard.mockRestore();
      client.close();
      await rm(dir, { recursive: true, force: true });
    },
    review,
    env,
    publisher,
    store,
    identity,
    db,
    inventory,
    run: () => worker.process(batch.id),
    read(commit: string, batchId = batch.id) {
      return GET(new Request(`${pilot.BADGES_PUBLIC_URL}/api/admin/archive/${batchId}/${commit}`), {
        params: Promise.resolve({ batchId, commit }),
      });
    },
  };
}

test("Devver publishes an authenticated archive with each reviewed file and one stock receipt", async () => {
  await using f = await fixture();
  const review = await f.review();
  const files = await publicationFiles(review, f.store);
  const expected = await f.publisher.archive(review);
  if (!("commit" in expected)) throw Error("Devver returned a GitHub PR.");
  expect(await f.publisher.archive(review)).toEqual(expected);
  await f.run();
  const archived = (await f.review()).publication;
  expect(archived).toEqual(expected);
  const commit = archived!.commit;
  expect(commit).toMatch(/^[a-f0-9]{64}$/u);
  expect((await f.read(commit)).status).toBe(404);
  await f.run();
  await f.run();
  const done = await f.review();
  const url = `${pilot.BADGES_PUBLIC_URL}/api/admin/archive/${review.id}/${commit}`;
  expect(done.publication).toEqual({ commit, url, shortlink: url });
  expect((await f.inventory.overview()).changes).toHaveLength(1);
  expect(await f.publisher.link(done)).toBe(url);
  const response = await f.read(commit);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-disposition")).toContain("attachment");
  const contents = await new Bun.Archive(await response.arrayBuffer()).files();
  expect(contents.size).toBe(files.size);
  for (const [name, bytes] of files)
    expect(hash(await contents.get(name)!.bytes())).toBe(hash(bytes));
  expect((await f.read(commit, crypto.randomUUID())).status).toBe(404);
  expect((await f.read("0".repeat(64))).status).toBe(404);
  f.identity.mockResolvedValueOnce(undefined);
  expect((await f.read(commit)).status).toBe(404);
  f.identity.mockResolvedValueOnce({ person, organizer: false, canPublish: false });
  expect((await f.read(commit)).status).toBe(404);
  f.env.VERCEL_ENV = "production";
  expect((await f.read(commit)).status).toBe(404);
  await expect(f.publisher.link(done)).rejects.toThrow("Devver");
});

test("Devver rejects stale, unapproved, foreign and production-bound publication jobs", async () => {
  await using f = await fixture();
  const review = await f.review();
  for (const changed of [
    { ...review, generation: 1 },
    { ...review, approval: undefined },
    { ...review, targetCount: 1 },
    { ...review, threadId: "foreign" },
    { ...review, repositoryHead: "abc" },
  ])
    await expect(f.publisher.archive(changed)).rejects.toThrow();
  await expect(f.publisher.publish(review, async () => {})).rejects.toThrow("GitHub");
  const publication = { commit: "a".repeat(64), url: "https://phack.rs/badge-7-9" };
  await expect(f.publisher.link({ ...review, publication })).rejects.toThrow("private archive");
  f.env.BADGES_PUBLIC_URL = "https://badges.purduehackers.com";
  await expect(f.publisher.archive(review)).rejects.toThrow("Devver");
});

test("missing or corrupt archived bytes prevent link confirmation and download", async () => {
  await using f = await fixture();
  for (let i = 0; i < 3; i++) await f.run();
  const review = await f.review();
  const commit = review.publication!.commit;
  await f.db
    .update(reviews.badgeAssets)
    .set({ data: "AAAA" })
    .where(eq(reviews.badgeAssets.hash, review.badge!.hash));
  await expect(f.publisher.link(review)).rejects.toThrow("verification failed");
  expect((await f.read(commit)).status).toBe(404);
  await f.db.delete(reviews.badgeAssets).where(eq(reviews.badgeAssets.hash, commit));
  await expect(f.publisher.link(review)).rejects.toThrow("unavailable");
  expect((await f.read(commit)).status).toBe(404);
});
