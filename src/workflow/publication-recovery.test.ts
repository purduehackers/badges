import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import * as reviews from "../server/db/badge-reviews.ts";
import * as stock from "../server/db/badge-inventory.ts";
import { stageWebBatch, webLayout } from "../server/web-batch.ts";
import { packingInput } from "../lib/designs.ts";
import { createBadgeInventory } from "./inventory.ts";
import { contextHash } from "./review.ts";
import { confirmations } from "./service.ts";
import { createBadgeStore } from "./store.ts";
import { createWorker, type Publisher } from "./worker.ts";

const event = {
  id: "221",
  slug: "7.9",
  name: "Hack Night 7.9",
  version: "7.9",
  date: "2026-11-13",
};
const material = { materialId: "opaque-red", thicknessMm: 3.175 };
const person = { id: "111", username: "maker" };
const receipt = { commit: "a".repeat(40), url: "https://example.org/badge" };
const draft = { number: 1, head: "b".repeat(40), url: "https://example.org/pr" };
const input = packingInput.parse({
  badge: {
    name: "badge.svg",
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="1" y="1" width="98" height="48" fill="none" stroke="red" stroke-width="0.01"/><rect x="10" y="10" width="20" height="30" fill="black"/></svg>',
  },
  stampSkipped: true,
  sheets: [{ widthIn: 4, heightIn: 4, material, quantity: 1 }],
  confirmed: true,
  minSizeIn: 1.8,
  maxSizeIn: 2.5,
  target: 2,
});

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "badge-recovery-"));
  const client = createClient({ url: `file:${dir}/test.db` });
  const migrations = join(import.meta.dir, "../../migrations");
  for (const name of [...new Bun.Glob("*.sql").scanSync(migrations)].sort())
    await client.executeMultiple(await Bun.file(join(migrations, name)).text());
  const db = drizzle(client, { schema: { ...reviews, ...stock } });
  const store = createBadgeStore(db);
  const inventory = createBadgeInventory(db);
  await db.insert(stock.badgeStock).values({
    ...material,
    widthIn: 4,
    heightIn: 4,
    id: "a".repeat(24),
    quantity: 1,
    updatedAt: Date.now(),
  });
  const layout = await webLayout(input, store);
  const review = await stageWebBatch(input, event, layout.id, person, store);
  review.stockPlan = await inventory.plan([material], review.layouts[0].sheetSizes);
  review.decisions = confirmations(review, person);
  review.approval = { context: contextHash(review), reviewer: person };
  await store.save({ review, actorId: person.id, eventId: "publish", jobs: ["archive"] });
  let current = event;
  const cms = { events: async () => [current], event: async () => current };
  const publisher: Publisher = {
    archive: async () => draft,
    publish: async (_, beforeMerge) => {
      await beforeMerge();
      return receipt;
    },
    link: async () => "https://example.org/link",
  };
  const worker = createWorker(
    store,
    cms,
    publisher,
    async () => {
      throw Error("Unexpected render");
    },
    inventory,
  );
  return {
    async [Symbol.asyncDispose]() {
      client.close();
      await rm(dir, { recursive: true, force: true });
    },
    db,
    store,
    publisher,
    review: async () => (await store.get(review.id))?.review,
    stock: async () => (await inventory.overview()).items[0],
    retry: () => store.retry(review.id, review.generation),
    run: () => worker.process(review.id),
    changeEvent() {
      current = { ...event, date: "2026-11-14" };
    },
  };
}

test("a failed draft releases its stock and a retry reserves it again", async () => {
  await using f = await fixture();
  f.publisher.archive = async () => {
    throw Error("could not create draft");
  };
  await f.run();
  expect((await f.review())?.failure).toBe("could not create draft");
  expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 0 });
  f.publisher.archive = async () => draft;
  await f.retry();
  await f.run();
  expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 1 });
  await f.run();
  expect(await f.stock()).toMatchObject({ quantity: 0, reserved: 0 });
});

test("a pre-merge CMS rejection releases held sheets and invalidates approval", async () => {
  await using f = await fixture();
  await f.run();
  f.changeEvent();
  await f.run();
  expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 0 });
  expect((await f.review())?.approval).toBeUndefined();
  expect((await f.review())?.contextChanged).toBe(true);
});

test("a saved publication receipt still charges stock after the CMS event changes", async () => {
  await using f = await fixture();
  f.publisher.archive = async () => receipt;
  await f.run();
  f.changeEvent();
  await f.run();
  expect((await f.review())?.failure).toBeUndefined();
  expect(await f.stock()).toMatchObject({ quantity: 0, reserved: 0 });
});

test("an interrupted merge keeps stock held until retry verifies the commit", async () => {
  await using f = await fixture();
  await f.run();
  f.publisher.publish = async (_, beforeMerge) => {
    await beforeMerge();
    throw Error("lost merge response");
  };
  await f.run();
  expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 1 });
  f.changeEvent();
  f.publisher.publish = async () => receipt;
  await f.retry();
  await f.run();
  expect(await f.stock()).toMatchObject({ quantity: 0, reserved: 0 });
  expect(await f.db.select().from(stock.badgeStockChanges)).toHaveLength(1);
});

for (const outcome of ["success", "failure"]) {
  test(`a late archive ${outcome} cannot change the new worker's reservation or review`, async () => {
    await using f = await fixture();
    f.publisher.archive = async () => {
      await f.db
        .update(reviews.badgeJobs)
        .set({ leaseUntil: 0 })
        .where(eq(reviews.badgeJobs.kind, "archive"));
      expect(await f.store.claim()).toBeDefined();
      if (outcome === "failure") throw Error("late request");
      return draft;
    };
    await f.run();
    const review = await f.review();
    expect(review?.failure).toBeUndefined();
    expect(review?.pr).toBeUndefined();
    expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 1 });
  });
}

test("reclaiming a saved archive never reruns it or releases its stock", async () => {
  await using f = await fixture();
  await f.run();
  await f.db
    .update(reviews.badgeJobs)
    .set({ state: "pending", availableAt: 0 })
    .where(eq(reviews.badgeJobs.kind, "archive"));
  f.publisher.archive = async () => {
    throw Error("unexpected replay");
  };
  await f.run();
  expect((await f.review())?.failure).toBeUndefined();
  expect(await f.stock()).toMatchObject({ quantity: 1, reserved: 1 });
});
