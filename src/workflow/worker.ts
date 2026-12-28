import { messageOf } from "../server/platform.ts";

import { reviewMaterials } from "./contracts.ts";
import {
  badgeSize,
  contextHash,
  designRoles,
  hasDesigns,
  ready,
  remainingCriteria,
  reviewable,
  staticPassed,
} from "./review.ts";

import type { BadgeMaterial, JobKind, Review, StoredReview } from "./contracts.ts";
import type { createBadgeInventory } from "./inventory.ts";
import { prepareDesign } from "./manufacturing.ts";
import { STAMP_SIZE_IN } from "./policy.ts";
import { materialDescription } from "../lib/materials.ts";
import { pack } from "./packing.ts";
import { expandSheets, resolveSheets } from "./sheets.ts";
import { assertCurrentEvent, CmsEventChanged } from "./service.ts";
import type { Cms } from "./service.ts";
import { StaleReview } from "./store.ts";
import type { BadgeStore } from "./store.ts";
import { inspectSvg, renderSvg } from "./svg.ts";

export interface Publisher {
  archive(review: Review): Promise<NonNullable<Review["pr"] | Review["publication"]>>;
  publish(
    review: Review,
    beforeMerge: () => Promise<void>,
  ): Promise<NonNullable<Review["publication"]>>;
  link(review: Review): Promise<string>;
}
export type DesignRenderer = (
  badgeSvg: string,
  stampSvg: string | undefined,
  material: BadgeMaterial,
) => Promise<{ badge: Uint8Array; stamp?: Uint8Array }>;
type Inventory = Pick<
  ReturnType<typeof createBadgeInventory>,
  "plan" | "defaultBatch" | "reserve" | "consume" | "release"
>;
type ClaimedJob = NonNullable<Awaited<ReturnType<BadgeStore["claim"]>>>;
function nextJobs(review: Review, kind: string): JobKind[] {
  if (
    kind === "inspect" &&
    staticPassed(review) &&
    review.event &&
    review.settings &&
    reviewMaterials(review).length
  )
    return ["prepare"];
  if (
    kind === "prepare" &&
    reviewable(review) &&
    remainingCriteria(review).length === 0 &&
    review.targetCount !== undefined
  )
    return ["pack"];
  if (kind === "pack" && !review.manufacturing) return ["prepare"];
  if (kind === "archive") return ["publish"];
  if (kind === "publish") return ["link"];
  return [];
}
export function createWorker(
  store: BadgeStore,
  cms: Cms,
  publisher: Publisher,
  renderer: DesignRenderer,
  inventory?: Inventory,
) {
  async function advance(review: Review, job: ClaimedJob): Promise<Review> {
    switch (job.kind) {
      case "inspect":
        return inspect(review, store);
      case "prepare":
        return prepare(review, store, renderer);
      case "pack":
        return arrange(review, store, cms, inventory);
      case "archive": {
        assertApproval(review);
        await assertCurrentEvent(review, cms);
        if (!(await store.renew(job.id, job.lease))) throw new StaleReview();
        await inventory?.reserve(review);
        const archived = await publisher.archive(review);
        if ("commit" in archived) return { ...review, publication: archived };
        const pr = archived;
        return {
          ...review,
          pr,
          repositoryHead: pr.head,
          approval: {
            ...review.approval,
            context: contextHash(review),
            reviewer: approvalReviewer(review),
            head: pr.head,
          },
        };
      }
      case "publish": {
        assertApproval(review);
        if (!review.publication && (!review.pr || review.approval?.head !== review.pr.head))
          throw new Error("Publication approval does not match this revision.");
        // A verified commit is already public. Later CMS edits cannot undo the stock charge.
        const publication =
          review.publication ??
          (await publisher.publish(review, async () => {
            await assertCurrentEvent(review, cms);
            if (!(await store.renew(job.id, job.lease))) throw new StaleReview();
          }));
        const published = { ...review, publication };
        await inventory?.consume(published);
        return published;
      }
      case "link": {
        if (!review.publication) throw new Error("Save the files before creating their link.");
        return {
          ...review,
          publication: { ...review.publication, shortlink: await publisher.link(review) },
        };
      }
      default:
        throw new Error("Unsupported badge job.");
    }
  }
  async function process(reviewId?: string): Promise<boolean> {
    const job = await store.claim(false, reviewId);
    if (!job) return false;
    const stored = await store.get(job.reviewId);
    // Saving the review and queueing the next job may have succeeded before a crash.
    const eventId = `job:${job.id}`;
    if (!stored || stored.review.generation !== job.generation || (await store.hasEvent(eventId))) {
      await store.finish(job.id, job.lease);
      return true;
    }
    const { review, version } = stored;
    let next: Review | undefined;
    try {
      next = await advance(review, job);
      if (job.kind === "archive" && !(await store.renew(job.id, job.lease))) return true;
      const { failure: _failure, ...clean } = next;
      await store.save({
        review: clean,
        expected: version,
        actorId: "worker",
        eventId,
        jobs: nextJobs(clean, job.kind),
      });
      await store.finish(job.id, job.lease);
    } catch (cause) {
      if (!(await store.renew(job.id, job.lease))) return true;
      const current = await store.get(review.id);
      if (current?.version !== version || cause instanceof StaleReview) {
        await store.finish(job.id, job.lease);
        return true;
      }
      // Archive creates drafts only. A publish timeout may have merged, so hold stock
      // until a retry verifies the commit or the pre-merge check rejects the event.
      if (
        !review.publication &&
        !next?.publication &&
        (job.kind === "archive" || (job.kind === "publish" && cause instanceof CmsEventChanged))
      ) {
        await inventory?.release(review);
      }
      await failJob(store, job, cause, current);
    }
    return true;
  }
  return { process };
}
async function arrange(
  review: Review,
  store: BadgeStore,
  cms: Cms,
  inventory?: Inventory,
): Promise<Review> {
  if (
    !reviewable(review) ||
    remainingCriteria(review).length ||
    !review.badge ||
    !review.settings ||
    !reviewMaterials(review).length
  )
    throw new Error("Confirm the designs before arranging them.");
  await assertCurrentEvent(review, cms);
  const sheetBatch = review.sheetBatch ?? (await inventory?.defaultBatch(reviewMaterials(review)));
  if (!sheetBatch)
    throw new Error(
      "The selected sheets are no longer available. Add stock or choose other sheets.",
    );
  const sheets = expandSheets(resolveSheets(sheetBatch, reviewMaterials(review)));
  await inventory?.plan(reviewMaterials(review), sheets, review);
  const source = (await store.asset(review.badge.hash)).bytes.toString("utf8");
  const { layouts, shortfall } = await pack(
    source,
    inspectSvg(source, "badge").cuts,
    { ...review.settings, badgeSizeIn: badgeSize(review) ?? review.settings.badgeSizeIn },
    store,
    sheets,
    {
      attempt: review.layoutAttempt,
      ...(review.targetCount === undefined ? {} : { target: review.targetCount }),
      cached: review.layouts,
    },
  );
  const selected = shortfall
    ? undefined
    : layouts.find(
        (layout) => review.targetCount !== undefined && layout.count >= review.targetCount,
      );
  const {
    selectedLayout: _selected,
    stockPlan: _stock,
    quantityShortfall: _shortfall,
    ...base
  } = review;
  if (selected && selected.sizeIn !== badgeSize(review)) {
    const { manufacturing: _manufacturing, ...resized } = base;
    return { ...resized, sheetBatch, fittedSizeIn: selected.sizeIn, layouts };
  }
  const stockPlan = selected
    ? await inventory?.plan(reviewMaterials(review), selected.sheetSizes, review)
    : undefined;
  return {
    ...base,
    sheetBatch,
    layouts,
    ...(selected ? { selectedLayout: selected.id } : {}),
    ...(stockPlan ? { stockPlan } : {}),
    ...(shortfall ? { quantityShortfall: shortfall } : {}),
  };
}
async function failJob(store: BadgeStore, job: ClaimedJob, cause: unknown, current: StoredReview) {
  const failure = messageOf(cause).slice(0, 1500);
  await store.finish(job.id, job.lease, failure);
  const { approval, ...withoutApproval } = current.review;
  const failed =
    cause instanceof CmsEventChanged
      ? { ...withoutApproval, contextChanged: true }
      : { ...withoutApproval, approval };
  await store.save({
    review: { ...failed, failure },
    expected: current.version,
    actorId: "worker",
    eventId: `failure:${job.id}:${job.attempts}`,
    jobs: [],
  });
}
function approvalReviewer(review: Review) {
  if (!review.approval) throw new Error("Publication needs approval.");
  return review.approval.reviewer;
}
function assertApproval(review: Review) {
  if (!ready(review) || review.approval?.context !== contextHash(review))
    throw new Error("Publication approval does not match this revision.");
}
async function prepare(
  review: Review,
  store: BadgeStore,
  renderer: DesignRenderer,
): Promise<Review> {
  if (
    !review.badge ||
    !hasDesigns(review) ||
    !review.settings ||
    !reviewMaterials(review).length ||
    !staticPassed(review)
  )
    throw new Error("Check the files before preparing them.");
  const material = reviewMaterials(review)[0];
  if (!material) throw new Error("Choose acrylic before preparing the preview.");
  const badgeSource = (await store.asset(review.badge.hash)).bytes.toString("utf8");
  const sizeIn = badgeSize(review) ?? review.settings.badgeSizeIn;
  const badge = prepareDesign(badgeSource, "badge", sizeIn);
  const stamp =
    !review.stampSkipped && review.stamp
      ? prepareDesign(
          (await store.asset(review.stamp.hash)).bytes.toString("utf8"),
          "stamp",
          STAMP_SIZE_IN,
        )
      : undefined;
  const previews = await renderer(badge.previewSvg, stamp?.previewSvg, material);
  if (stamp && !previews.stamp) throw new Error("The stamp preview is missing.");
  return {
    ...review,
    manufacturing: {
      badge: await store.putAsset(Buffer.from(badge.svg), "image/svg+xml"),
      badgePreview: await store.putAsset(renderSvg(badge.svg), "image/png"),
      badge3d: {
        preview: await store.putAsset(previews.badge, "image/png"),
        material: materialDescription(material),
        ...material,
      },
      badgeWidthIn: badge.widthIn,
      badgeHeightIn: badge.heightIn,
      ...(stamp && previews.stamp
        ? {
            stamp: await store.putAsset(Buffer.from(stamp.svg), "image/svg+xml"),
            stampPreview: await store.putAsset(previews.stamp, "image/png"),
            stampWidthIn: stamp.widthIn,
            stampHeightIn: stamp.heightIn,
          }
        : {}),
    },
  };
}
async function inspect(review: Review, store: BadgeStore): Promise<Review> {
  if (!hasDesigns(review) || !review.rolesConfirmed) throw new Error("Identify the designs first.");
  const designs = await Promise.all(
    designRoles(review).map(async (role) =>
      inspectSvg((await store.asset(review[role]!.hash)).bytes.toString("utf8"), role),
    ),
  );
  const previews = await Promise.all(
    designs.map(({ source }) => store.putAsset(renderSvg(source), "image/png")),
  );
  return {
    ...review,
    checks: designs.flatMap(({ checks }) => checks),
    previews,
  };
}
