import { expect, spyOn } from "bun:test";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { z } from "zod";
import * as dbModule from "@/server/db";
import * as reviews from "@/server/db/badge-reviews";
import * as stock from "@/server/db/badge-inventory";
import * as auth from "@/server/web-auth";
import { GET as ready } from "@/app/badges/ready/route";
import { POST as badges } from "@/app/badges/[...path]/route";
import { POST as handoff } from "@/app/api/admin/handoff/route";
import { POST as publish } from "@/app/api/admin/publication/route";
import { GET as archive } from "@/app/api/admin/archive/[batchId]/[commit]/route";
import { GET as catalog, POST as design } from "@/app/api/designs/route";
import { continuePublication, receiptSchema } from "@/components/designs/publication";
import { designCatalogSchema, designInput, designLayoutSchema } from "@/lib/designs";
import { createBadgeClient } from "@/client";
import { draftRef } from "@/server/handoff";
import { digestSchema } from "@/workflow/contracts";
import { hash } from "@/workflow/review";

const file = process.env.REHEARSAL_DB;
if (!file || (await Bun.file(file).exists())) throw Error("Provide a fresh fixture database.");
const client = createClient({ url: "file:" + file });
const db = drizzle(client, { schema: { ...reviews, ...stock } });
spyOn(dbModule, "getDb").mockReturnValue(db);
const origin = process.env.BADGES_PUBLIC_URL!;
const context = {
  threadId: "111111111111111111",
  messageId: "222222222222222222",
  userId: "333333333333333333",
};
const organizerId = "444444444444444444";
const actor = (organizer: boolean) => {
  const username = organizer ? "maker" : "artist";
  return { person: { id: "id:" + username, username }, organizer, canPublish: organizer };
};
const identity = spyOn(auth, "identity").mockResolvedValue(actor(false));
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="1" y="1" width="98" height="48" fill="none" stroke="red" stroke-width="0.01"/><rect x="10" y="10" width="20" height="30" fill="black"/></svg>';
const attachment = `https://cdn.discordapp.com/attachments/${context.threadId}/${context.messageId}/badge.svg`;
const material = { materialId: "opaque-red", thicknessMm: 3.175 };
const event = {
  id: "221",
  slug: "7.9",
  name: "Hack Night 7.9",
  start: "2026-11-13T20:00:00-05:00",
};

// Route only synthetic requests. A missed fixture must never reach the network.
const unexpectedHosts: string[] = [];
globalThis.fetch = Object.assign(async (request: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(request instanceof Request ? request.url : request.toString());
  if (url.origin === origin && url.pathname.startsWith("/badges/"))
    return badges(new Request(url, init));
  if (url.href === attachment && init?.redirect === "error")
    return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
  if (url.origin === "https://cms.purduehackers.com" && !init?.method) {
    if (url.pathname === "/api/events") return Response.json({ docs: [event] });
    if (url.pathname === "/api/events/" + event.id) return Response.json(event);
  }
  if (url.origin === "https://id.purduehackers.com") {
    if (url.pathname === "/api/auth/oauth2/token")
      return Response.json({ access_token: "fixture" });
    const id = url.searchParams.get("discord_id");
    if (url.pathname === "/api/directory/users" && (id === context.userId || id === organizerId))
      return Response.json({
        users: [{ sub: id === organizerId ? "maker" : "artist", discord_id: id }],
        next_cursor: null,
      });
  }
  unexpectedHosts.push(url.host);
  throw Error("Unexpected provider request");
}, globalThis.fetch);

const routes = { designs: design, "admin/handoff": handoff, "admin/publication": publish };
async function post(path: keyof typeof routes, body: unknown, status = 200) {
  const response = await routes[path](
    new Request(origin + "/api/" + path, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  expect(response.status).toBe(status);
  return response.json();
}

try {
  for (const name of [...new Bun.Glob("*.sql").scanSync("migrations")].sort())
    await client.executeMultiple(await Bun.file("migrations/" + name).text());
  await db.insert(stock.badgeStock).values({
    ...material,
    id: "a".repeat(24),
    widthIn: 4,
    heightIn: 4,
    quantity: 1,
    updatedAt: Date.now(),
  });
  const readyResponse = await ready(
    new Request(origin + "/badges/ready", { headers: { host: new URL(origin).host } }),
  );
  expect(readyResponse.status).toBe(200);
  const channelId = process.env.BADGES_CHANNEL_ID!;
  const api = createBadgeClient(origin, process.env.BADGES_API_SECRET!);
  const submission = {
    kind: "workshop",
    messageId: context.messageId,
    content: "",
    principal: { userId: context.userId, username: "artist", canManufacture: false },
    channel: { id: channelId },
    thread: { id: context.threadId, parentId: channelId },
    attachments: [{ filename: "badge.svg", size: svg.length, url: attachment }],
  };
  expect(await api.post("submit", submission)).toEqual({ handled: true });
  const steps: string[] = [];
  async function current(step: string) {
    const status = await api.post("status", context);
    expect(status).toMatchObject({
      step,
      isDesigner: true,
      userId: context.userId,
      threadId: context.threadId,
      sourceMessageId: context.messageId,
    });
    steps.push(step);
    return status;
  }
  async function claim(maker: boolean) {
    const status = await current(maker ? "confirmed" : "draft");
    const { workshopUrl } = await api.post("access", {
      reviewId: z.uuid().parse(status.reviewId),
      version: z.int().parse(status.version),
      actorId: maker ? organizerId : context.userId,
      userId: context.userId,
      canPublish: maker,
      threadId: context.threadId,
      sourceMessageId: context.messageId,
    });
    const url = new URL(workshopUrl);
    expect(url.origin + url.pathname).toBe(origin + "/admin");
    const body = { kind: "claim", token: url.hash.slice("#claim=".length) };
    if (maker) await post("admin/handoff", body, 409);
    identity.mockResolvedValue(actor(maker));
    const result = await post("admin/handoff", body);
    await post("admin/handoff", body, 409);
    return result;
  }

  const draft = draftRef.parse(await claim(false));
  const { files: original } = z
    .object({ files: designInput })
    .parse(await post("admin/handoff", { kind: "draft", ...draft }));
  expect(original.badge.svg).toBe(svg);
  const files = { ...original, stampSkipped: true };
  const sheets = [{ widthIn: 4, heightIn: 4, material, quantity: 1 }];
  const choices = designCatalogSchema.parse(await (await catalog()).json());
  expect(choices.notices).toEqual([]);
  const confirmation = { files, sheets, event: choices.events[0], confirmed: true };
  const { id } = z
    .object({ id: digestSchema })
    .parse(await post("admin/handoff", { kind: "save", draft, input: confirmation }));
  const open = await claim(true);
  expect(open).toEqual({ kind: "open", id });
  expect(await post("admin/handoff", open)).toMatchObject(confirmation);
  const input = { ...files, sheets, confirmed: true, minSizeIn: 1.8, maxSizeIn: 2.5, target: 2 };
  const layout = designLayoutSchema.parse(await post("designs", input));
  const command = {
    kind: "publish",
    input,
    event: confirmation.event,
    layoutId: layout.id,
    approve: true,
    handoff: id,
  };
  identity.mockResolvedValueOnce(actor(false));
  await post("admin/publication", command, 403);
  let receipt = receiptSchema.parse(await post("admin/publication", command));
  await current("publishing");
  for (let i = 0; i < 4 && receipt.step !== "done"; i++)
    receipt = receiptSchema.parse(
      await post("admin/publication", continuePublication(receipt, true)),
    );
  expect(receipt.step).toBe("done");
  expect(receipt.url).toBe(receipt.archive);
  expect((await current("done")).published).toBe(receipt.url);
  expect(await post("admin/publication", command)).toEqual(receipt);
  expect(await db.select().from(stock.badgeStockChanges)).toHaveLength(1);

  const commit = digestSchema.parse(receipt.url?.split("/").at(-1));
  expect(receipt.url).toBe(`${origin}/api/admin/archive/${receipt.id}/${commit}`);
  const params = Promise.resolve({ batchId: receipt.id, commit });
  const download = () => archive(new Request(receipt.url!), { params });
  const response = await download();
  expect(response.status).toBe(200);
  const entries = await new Bun.Archive(await response.arrayBuffer()).files();
  expect(await entries.get("badge-source.svg")?.text()).toBe(svg);
  for (const sheet of layout.files) expect(await entries.get(sheet.name)?.text()).toBe(sheet.svg);
  const [asset] = await db
    .select()
    .from(reviews.badgeAssets)
    .where(eq(reviews.badgeAssets.hash, commit));
  const bytes = Buffer.from(asset.data, "base64");
  expect(hash(bytes)).toBe(commit);
  const manifest = z
    .object({ files: z.array(z.tuple([z.string(), digestSchema])) })
    .parse(JSON.parse(bytes.toString()));
  expect(entries.size).toBe(manifest.files.length);
  for (const [name, digest] of manifest.files)
    expect(hash(await entries.get(name)!.bytes())).toBe(digest);
  identity.mockResolvedValue(actor(false));
  expect((await download()).status).toBe(404);
  expect(unexpectedHosts).toEqual([]);
  console.log([...steps, "downloaded"].join(" "));
} finally {
  client.close();
}
