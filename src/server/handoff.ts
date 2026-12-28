import { z } from "zod";
import { handoffInput, designInput } from "../lib/designs.ts";
import {
  digestSchema,
  personSchema,
  type Person,
  type BadgeEvent,
  type Asset,
  type Review,
} from "../workflow/contracts.ts";
import { StaleReview, type BadgeStore } from "../workflow/store.ts";
import { inspectSvg } from "../workflow/svg.ts";
import { reviewStep } from "../workflow/presentation.ts";
import { hash } from "../workflow/review.ts";

const media = "application/vnd.purduehackers.badge-handoff+json";
export const draftRef = z.object({ id: z.uuid(), version: z.int().nonnegative() });
type Draft = z.output<typeof draftRef>;
const packet = handoffInput.extend({ designer: personSchema, draft: draftRef.optional() });
type Storage = Pick<BadgeStore, "putAsset" | "asset" | "get" | "save" | "access">;

async function sourceFor(store: Storage, draft: Draft, person: Person) {
  const stored = await store.get(draft.id);
  if (!stored?.review.workshop || !(await store.access.ownsDraft(draft, person.id)))
    throw Error("Only the designer can open this draft.");
  return stored;
}

/** Only the ID account bound by the private author link can read unconfirmed SVGs. */
export async function openDraft(store: Storage, draft: Draft, person: Person) {
  const { review, version } = await sourceFor(store, draft, person);
  if (version !== draft.version || review.workshop?.handoff || !review.badge)
    throw new StaleReview();
  const load = async (file: Asset) => {
    const asset = await store.asset(file.hash);
    if (asset.mediaType !== "image/svg+xml") throw Error("Missing SVG.");
    return { name: file.name, svg: asset.bytes.toString("utf8") };
  };
  return {
    designer: review.author,
    files: {
      badge: await load(review.badge),
      stamp: review.stamp ? await load(review.stamp) : undefined,
    },
  };
}

export async function shareDesign(store: Storage, value: unknown, designer: Person, draft?: Draft) {
  const input = handoffInput.parse(value);
  const stored = draft ? await sourceFor(store, draft, designer) : undefined;
  for (const role of ["badge", "stamp"] as const) {
    const file = input.files[role];
    const submitted = stored?.review[role];
    if (stored && (submitted?.name !== file?.name || submitted?.hash !== (file && hash(file.svg))))
      throw Error("Artwork changed. Submit the new SVGs with /badge.");
    if (file && inspectSvg(file.svg, role).checks.some((item) => item.status !== "pass"))
      throw Error("Check the artwork first.");
  }
  const bytes = Buffer.from(
    JSON.stringify(packet.parse({ ...input, designer: stored?.review.author ?? designer, draft })),
  );
  if (stored && draft && stored.version !== draft.version) {
    const existing = stored.review.workshop?.handoff;
    if (existing && existing === hash(bytes)) return existing;
    throw new StaleReview();
  }
  if (stored?.review.workshop?.handoff) throw new StaleReview();
  const id = await store.putAsset(bytes, media);
  if (stored && draft) {
    const saved = await store.save({
      review: { ...stored.review, workshop: { handoff: id } },
      expected: draft.version,
      eventId: "workshop:confirm:" + draft.id + ":" + draft.version,
      actorId: designer.id,
      jobs: [],
    });
    if (!saved && (await store.get(draft.id))?.review.workshop?.handoff !== id)
      throw new StaleReview();
  }
  return id;
}

export async function sharedDesign(
  store: Storage,
  id: string,
  actor: { person: Person; organizer: boolean },
) {
  const asset = await store.asset(digestSchema.parse(id));
  if (asset.mediaType !== media) throw Error("Not a handoff");
  const data = packet.parse(JSON.parse(asset.bytes.toString()));
  if (data.draft) {
    const source = await store.get(data.draft.id);
    if (source?.review.workshop?.handoff !== id || source.review.author.id !== data.designer.id)
      throw new StaleReview();
    if (
      !actor.organizer &&
      !(await store.access.ownsDraft(data.draft, actor.person.id)) &&
      !(await store.access.canPublish(actor.person.id, { handoff: id }))
    )
      throw Error("Private handoff.");
    const batchId = source.review.workshop.batchId;
    if (batchId) {
      const batch = await store.get(batchId);
      if (
        !batch ||
        batch.review.threadId !== "web:" + batchId ||
        batch.review.author.id !== data.designer.id
      )
        throw new StaleReview();
      return { ...data, publication: publicationReceipt(batch.review) };
    }
  } else if (!actor.organizer && actor.person.id !== data.designer.id) {
    throw Error("Organizer access required.");
  }
  return data;
}
export function handoffAuthor(data: z.output<typeof packet>, event: BadgeEvent, files: unknown) {
  if (
    JSON.stringify(data.event) !== JSON.stringify(event) ||
    JSON.stringify(data.files) !== JSON.stringify(designInput.parse(files)) ||
    (data.draft &&
      JSON.stringify(data.sheets) !==
        JSON.stringify(z.object({ sheets: handoffInput.shape.sheets }).parse(files).sheets))
  )
    throw Error("The shared artwork, event or sheets changed.");
  return data.designer;
}

export function publicationReceipt(review: Review) {
  const layout = review.layouts.find((item) => item.id === review.selectedLayout);
  return {
    id: review.id,
    step: reviewStep(review),
    count: layout?.count,
    sizeIn: layout?.sizeIn,
    url: review.publication?.shortlink,
    archive: review.publication?.url,
    failed: !!review.failure,
    retry: !!review.failure && !review.contextChanged,
  };
}
