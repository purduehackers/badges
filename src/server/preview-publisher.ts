import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { digestSchema, type Review } from "../workflow/contracts.ts";
import { contextHash, designRoles, hash, ready } from "../workflow/review.ts";
import { sheetFileNames } from "../workflow/sheets.ts";
import type { BadgeStore } from "../workflow/store.ts";
import type { Publisher } from "../workflow/worker.ts";
import { requireDevver } from "./devver.ts";
import { publicationFiles } from "./publisher.ts";

const origin = "https://wack-devver-badges.vercel.app";
const media = "application/vnd.purduehackers.devver-archive+json";
const batchIdSchema = z.uuid({ version: "v5" });
const filename = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,189}$/u);
const manifest = z.strictObject({
  batchId: batchIdSchema,
  generation: z.int().nonnegative(),
  context: digestSchema,
  files: z
    .array(z.tuple([filename, digestSchema]))
    .min(1)
    .max(28),
});

function url(id: string, commit: string) {
  return `${origin}/api/admin/archive/${id}/${commit}`;
}

function approved(review: Review) {
  if (
    !batchIdSchema.safeParse(review.id).success ||
    review.threadId !== "web:" + review.id ||
    review.sourceMessageId !== review.threadId ||
    review.pr ||
    review.repositoryHead ||
    review.approval?.head ||
    !ready(review) ||
    review.approval?.context !== contextHash(review)
  )
    throw Error("Expected an approved workshop batch for this revision.");
  return { batchId: review.id, generation: review.generation, context: review.approval.context };
}

async function verifiedFiles(store: BadgeStore, review: Review, commit: string) {
  const expected = approved(review);
  const asset = await store.asset(digestSchema.parse(commit));
  if (asset.mediaType !== media || hash(asset.bytes) !== commit)
    throw Error("Invalid archive receipt.");
  const { files, ...receipt } = manifest.parse(JSON.parse(asset.bytes.toString("utf8")));
  if (!isDeepStrictEqual(receipt, expected))
    throw Error("The archive belongs to another revision.");
  const result = new Map<string, Buffer>();
  for (const [name, digest] of files) {
    const { bytes } = await store.asset(digest);
    if (result.has(name) || hash(bytes) !== digest)
      throw Error("Archive file verification failed.");
    result.set(name, bytes);
  }

  // Source and cutting-sheet bytes must match the original approval, even if an asset row changed.
  const layout = review.layouts.find((entry) => entry.id === review.selectedLayout);
  if (!layout) throw Error("Missing cutting layout.");
  const check = (name: string, digest?: string) => {
    const bytes = result.get(name);
    if (!bytes || hash(bytes) !== digest) throw Error("Archive differs from the reviewed files.");
  };
  for (const role of designRoles(review)) {
    check(role + "-source.svg", review[role]?.hash);
    check(role + ".svg", review.manufacturing?.[role]);
    check(role + ".png", review.manufacturing?.[`${role}Preview`]);
  }
  for (const [index, name] of sheetFileNames(layout.sheetSizes).entries())
    check(name, layout.sheets[index]);
  return result;
}

/** Devver saves the approved exports in its own content-addressed store. No GitHub or phack writes. */
export function createPreviewPublisher(store: BadgeStore): Publisher {
  return {
    async archive(review) {
      requireDevver();
      const receipt = approved(review);
      if (review.publication || !isDeepStrictEqual((await store.get(review.id))?.review, review))
        throw Error("Reload the current workshop batch.");
      const artifacts = await publicationFiles(review, store);
      const files: [string, string][] = [];
      for (const name of [...artifacts.keys()].sort()) {
        const bytes = artifacts.get(name)!;
        const digest = hash(bytes);
        // SVG and PNG files are already in the workshop store. Only save generated assets.
        if (!name.endsWith(".svg") && !name.endsWith(".png")) {
          const saved = await store.putAsset(bytes, "application/octet-stream");
          if (saved !== digest) throw Error("The saved file differs from the export.");
        }
        files.push([name, digest]);
      }
      const bytes = Buffer.from(JSON.stringify(manifest.parse({ ...receipt, files })));
      const commit = await store.putAsset(bytes, media);
      if (commit !== hash(bytes)) throw Error("The archive receipt changed.");
      await verifiedFiles(store, review, commit);
      return { commit, url: url(review.id, commit) };
    },
    async publish() {
      throw Error("Devver cannot merge a GitHub publication.");
    },
    async link(review) {
      requireDevver();
      const publication = review.publication;
      if (
        !publication ||
        publication.url !== url(review.id, publication.commit) ||
        (publication.shortlink && publication.shortlink !== publication.url) ||
        !isDeepStrictEqual((await store.get(review.id))?.review, review)
      )
        throw Error("Missing private archive receipt.");
      await verifiedFiles(store, review, publication.commit);
      return publication.url;
    },
  };
}

export async function downloadPreview(store: BadgeStore, batchId: string, commit: string) {
  requireDevver();
  const review = (await store.get(batchId))?.review;
  const receipt = review?.publication;
  if (
    !review ||
    review.id !== batchId ||
    review.failure ||
    receipt?.commit !== commit ||
    receipt.url !== url(batchId, commit) ||
    receipt.shortlink !== receipt.url
  )
    throw Error("This archive has not been published.");
  const files = await verifiedFiles(store, review, commit);
  return new Bun.Archive(Object.fromEntries(files), { compress: "gzip" }).bytes();
}
