import { newArtwork } from "./new-artwork.ts";
import { test, expect } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as reviews from "./db/badge-reviews.ts";
import * as stock from "./db/badge-inventory.ts";
import { createBadgeStore } from "../workflow/store.ts";
import { createBadgeInventory } from "../workflow/inventory.ts";
import { confirmations, createBadgeService } from "../workflow/service.ts";
import { createWorker } from "../workflow/worker.ts";
import { reviewStep } from "../workflow/presentation.ts";
import { publicationFiles } from "./publisher.ts";
import { DISCORD_GUILD_ID } from "./platform.ts";
import { webLayout, stageWebBatch } from "./web-batch.ts";
import { packingInput } from "../lib/designs.ts";
import { POST as handoff } from "../app/api/admin/handoff/route.ts";
import { shareDesign, sharedDesign, handoffAuthor } from "./handoff.ts";
import { POST as publish } from "../app/api/admin/publication/route.ts";
import { POST as inventoryWrite } from "../app/api/admin/inventory/route.ts";
import { POST as check } from "../app/api/designs/route.ts";
import catalog from "../gallery/catalog.json";
import { existsSync } from "node:fs";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="1" y="1" width="98" height="48" fill="none" stroke="red" stroke-width="0.01"/><rect x="10" y="10" width="20" height="30" fill="black"/></svg>';
const badge = { name: "badge.svg", svg };
test("the collection has unique events, usable textures and no test batches", () => {
  expect(new Set(catalog.entries.map((e) => e.slug)).size).toBe(catalog.entries.length);
  for (const entry of catalog.entries) {
    expect(entry.version).not.toBe("0.0");
    expect(entry.assets.length).toBeGreaterThan(0);
    for (const a of entry.assets) expect(existsSync("public" + a.image)).toBe(true);
  }
});
test("anonymous requests cannot publish or change inventory", async () => {
  for (const handler of [publish, inventoryWrite, handoff])
    expect((await handler(new Request("http://localhost/", { method: "POST" }))).status).toBe(403);
});
test("badge-only uploads require explicit consent", async () => {
  for (const [body, status] of [
    [{ badge }, 400],
    [{ badge, stampSkipped: true }, 200],
    [{ badge, stamp: badge, stampSkipped: true }, 400],
  ] as const) {
    const result = await check(
      new Request("http://localhost/", { method: "POST", body: JSON.stringify(body) }),
    );
    expect(result.status).toBe(status);
  }
});
for (const stamp of [true, false])
  test(
    "web publication · " +
      (stamp ? "paired" : "badge only") +
      " · retry after link failure consumes once",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "web-badge-"));
      const client = createClient({ url: "file:" + dir + "/test.db" });
      try {
        for (const name of [...new Bun.Glob("*.sql").scanSync("migrations")].sort())
          await client.executeMultiple(await Bun.file("migrations/" + name).text());
        const db = drizzle(client, { schema: { ...reviews, ...stock } });
        const inventory = createBadgeInventory(db),
          store = createBadgeStore(db);
        const event = {
          id: "221",
          slug: "7.9",
          name: "Hack Night 7.9",
          version: "7.9",
          date: "2026-11-13",
        };
        const cms = { events: async () => [event], event: async () => event };
        const person = { id: "111", username: "artist" };
        const material = { materialId: "opaque-red", thicknessMm: 3.175 };
        const sheet = { ...material, widthIn: 4, heightIn: 4 };
        await db
          .insert(stock.badgeStock)
          .values({ ...sheet, id: "a".repeat(24), updatedAt: Date.now(), quantity: 2 });
        const input = packingInput.parse({
          badge,
          ...(stamp ? { stamp: { name: "stamp.svg", svg } } : { stampSkipped: true }),
          sheets: [{ widthIn: 4, heightIn: 4, material, quantity: 1 }],
          confirmed: true,
          minSizeIn: 1.8,
          maxSizeIn: 2.5,
          target: 2,
        });
        const packetId = await shareDesign(
          store,
          { files: input, event, sheets: input.sheets, confirmed: true },
          person,
        );
        const other = { id: "222", username: "maker" };
        await expect(
          sharedDesign(store, packetId, { person: other, organizer: false }),
        ).rejects.toThrow("Organizer");
        const packet = await sharedDesign(store, packetId, { person: other, organizer: true });
        expect(handoffAuthor(packet, event, input)).toEqual(person);
        expect(() => handoffAuthor(packet, { ...event, date: "2026-01-01" }, input)).toThrow(
          "changed",
        );
        expect(() =>
          handoffAuthor(packet, event, { ...input, badge: { ...badge, svg: svg + " " } }),
        ).toThrow("changed");
        const { id } = await webLayout(input, store);
        await expect(
          stageWebBatch({ ...input, target: 1 }, event, id, person, store),
        ).rejects.toThrow("changed");
        const review = await stageWebBatch(input, event, id, person, store);
        review.stockPlan = await inventory.plan([material], review.layouts[0].sheetSizes);
        expect(reviewStep(review)).toBe("qa");
        review.decisions = confirmations(review, person);
        const actor = {
          threadId: review.threadId,
          guildId: DISCORD_GUILD_ID,
          person,
          canManufacture: true,
        };
        await store.save({ review, eventId: "approval", actorId: person.id, jobs: [] });
        const service = createBadgeService(store, cms, inventory);
        let archived = 0,
          linked = 0;
        const worker = createWorker(
          store,
          cms,
          {
            archive: async (batch) => {
              const files = await publicationFiles(batch, store);
              expect(files.has("stamp.svg")).toBe(stamp);
              expect(
                JSON.parse(new TextDecoder().decode(files.get("metadata.json"))).materials,
              ).toEqual([
                {
                  id: material.materialId,
                  thicknessMm: material.thicknessMm,
                  source: "cutting-sheet",
                },
              ]);
              expect(files.has("finish-0.webp")).toBe(true);
              expect(files.has("finish-1.webp")).toBe(false);
              archived++;
              return { commit: "b".repeat(40), url: "https://example.org/batch" };
            },
            publish: async () => {
              throw Error("Already saved");
            },
            link: async () => {
              if (!linked++) throw Error("temporary");
              return "https://example.org/link";
            },
          },
          async () => {
            throw Error("Unexpected render");
          },
          inventory,
        );
        await expect(
          service.action(
            review.id,
            0,
            { ...actor, canManufacture: false },
            { kind: "publish" },
            "denied",
          ),
        ).rejects.toThrow("Badger");
        await service.action(review.id, 0, actor, { kind: "publish" }, "publish");
        await expect(
          service.action(review.id, 0, actor, { kind: "publish" }, "again"),
        ).rejects.toThrow();
        expect(await worker.process("different")).toBe(false);
        for (let i = 0; i < 3; i++) expect(await worker.process(review.id)).toBe(true);
        const failed = await service.read(review.threadId);
        expect(failed.review.failure).toBe("temporary");
        await expect(
          service.action(
            review.id,
            failed.version,
            { ...actor, canManufacture: false },
            { kind: "retry" },
            "denied",
          ),
        ).rejects.toThrow("Badger");
        await service.action(review.id, failed.version, actor, { kind: "retry" }, "retry");
        await worker.process(review.id);
        expect(reviewStep((await service.read(review.threadId)).review)).toBe("done");
        expect(archived).toBe(1);
        expect(linked).toBe(2);
        expect(await store.claim(true)).toBeUndefined();
        expect((await db.select().from(stock.badgeStock))[0].quantity).toBe(1);
      } finally {
        client.close();
        await rm(dir, { recursive: true, force: true });
      }
    },
    30000,
  );

test("add only matching new releases from the archive and fall back when offline", async () => {
  const item = {
    badge: "badge.svg",
    badgeImage: "badge.png",
    finishImages: undefined,
    stampImage: "stamp.png",
    metadata: "metadata.json",
    files: [{ name: "stamp.svg", url: "stamp.svg" }],
  };
  const releases = async () => ({
    revision: "abc",
    releases: ["7.10", "8.1", "8.2"].map((version) => ({ ...item, version })),
  });
  const event = async () => ({
    id: "230",
    version: "8.1",
    slug: "8.1",
    date: "2027-02-05",
    name: "Hack Night 8.1",
  });
  const read = async () =>
    Response.json({ cms: { id: "230", slug: "8.1" }, author: { username: "artist" } });
  const extra = await newArtwork(releases, event, read);
  const updated = await newArtwork(
    async () => ({
      ...(await releases()),
      releases: [{ ...item, version: "8.1", finishImages: { 0: "teal.webp", 1: "amber.webp" } }],
    }),
    event,
    async () =>
      Response.json({
        cms: { id: "230", slug: "8.1" },
        author: { username: "maker" },
        materials: [
          { id: "transparent-teal", source: "cutting-sheet" },
          { id: "transparent-amber", source: "cutting-sheet" },
        ],
      }),
  );
  expect(updated[0].assets[0].image).toEqual("teal.webp");
  expect(updated[0].assets[0].alternates).toEqual(["amber.webp"]);
  expect(updated[0].assets[1].alternates).toEqual([]);
  expect(extra[0].materials).toEqual([]);
  expect(extra.map((e) => e.version)).toEqual(["8.1"]);
  expect(extra[0].assets.map((a) => a.name)).toEqual(["badge.svg", "stamp.svg"]);
  expect(
    await newArtwork(async () => {
      throw Error("Offline");
    }),
  ).toEqual([]);
});
