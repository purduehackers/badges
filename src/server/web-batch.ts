import {
  type Person,
  type Review,
  reviewSchema,
  RUBRIC_VERSION,
  type BadgeEvent,
  includesMaterial,
  type BadgeMaterial,
} from "../workflow/contracts.ts";
import { hash, staticPassed } from "../workflow/review.ts";
import { inspectSvg, renderSvg } from "../workflow/svg.ts";
import { prepareDesign } from "../workflow/manufacturing.ts";
import { type BadgeStore } from "../workflow/store.ts";
import { productionSettings, DEFAULT_BADGE_SIZE_IN, STAMP_SIZE_IN } from "../workflow/policy.ts";
import { expandSheets } from "../workflow/sheets.ts";
import { pack } from "../workflow/packing.ts";
import { type packingInput, validPair } from "../lib/designs.ts";
import { stockMaterial } from "../lib/materials.ts";
import { type z } from "zod";
type Batch = z.output<typeof packingInput>;
export async function webLayout(input: Batch, store: Pick<BadgeStore, "putAsset">) {
  if (!validPair(input)) throw Error("Upload a stamp or choose badge only.");
  for (const sheet of input.sheets) {
    const material = stockMaterial(sheet.material.materialId);
    if (!material || material.id === "stamp-rubber") throw Error("Choose acrylic for each sheet.");
  }
  const badge = inspectSvg(input.badge.svg, "badge");
  const stamp = input.stamp ? inspectSvg(input.stamp.svg, "stamp") : undefined;
  const checks = [...badge.checks, ...(stamp?.checks || [])];
  if (checks.some((check) => check.status !== "pass"))
    throw Error("Correct the highlighted artwork before packing.");
  const settings = {
    ...productionSettings(),
    badgeSizeIn: Math.max(input.minSizeIn, Math.min(DEFAULT_BADGE_SIZE_IN, input.maxSizeIn)),
  };
  const result = await pack(badge.source, badge.cuts, settings, store, expandSheets(input.sheets), {
    target: input.target,
    minSizeIn: input.minSizeIn,
    maxSizeIn: input.maxSizeIn,
  });
  const layout = result.layouts[0]!;
  // Include the stamp and all reviewed settings, even when the sheet bytes are identical.
  const id = hash(JSON.stringify({ input, layout: layout.id }));
  return { id, layout, shortfall: result.shortfall, checks, badge, stamp };
}
export function webId(event: BadgeEvent, id: string) {
  return hash(JSON.stringify([event, id]))
    .slice(0, 32)
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, "$1-$2-5$3-8$4-$5");
}
/** Store only the audited result of rerunning the packer, never a layout from the client. */
export async function stageWebBatch(
  input: Batch,
  event: BadgeEvent,
  layoutId: string,
  author: Person,
  store: BadgeStore,
) {
  const result = await webLayout(input, store);
  if (result.id !== layoutId || result.shortfall)
    throw Error("This batch changed. Arrange the sheets again before publishing.");
  const { badge, stamp, layout, checks } = result;
  const id = webId(event, layoutId);
  const svg = (s: string) => store.putAsset(Buffer.from(s), "image/svg+xml");
  const preview = (s: string) => store.putAsset(renderSvg(s), "image/png");
  const asset = { hash: await svg(input.badge.svg), name: input.badge.name };
  const second = input.stamp
    ? { hash: await svg(input.stamp.svg), name: input.stamp.name }
    : undefined;
  const cut = prepareDesign(badge.source, "badge", layout.sizeIn);
  const mirrored = stamp ? prepareDesign(stamp.source, "stamp", STAMP_SIZE_IN) : undefined;
  const materials: BadgeMaterial[] = [];
  for (const sheet of input.sheets)
    if (!includesMaterial(materials, sheet.material)) materials.push(sheet.material);
  const review: Review = {
    id,
    threadId: "web:" + id,
    sourceMessageId: "web:" + id,
    author,
    event,
    manufacturer: author,
    generation: 0,
    rubric: RUBRIC_VERSION,
    settings: productionSettings(),
    materials,
    sheetBatch: input.sheets,
    uploads: second ? [asset, second] : [asset],
    badge: asset,
    ...(second ? { stamp: second } : { stampSkipped: true }),
    rolesConfirmed: true,
    checks,
    previews: [],
    targetCount: input.target,
    layoutAttempt: 0,
    layouts: [layout],
    selectedLayout: layout.id,
    fittedSizeIn: layout.sizeIn,
    decisions: [],
    manufacturing: {
      badge: await svg(cut.svg),
      badgePreview: await preview(cut.svg),
      badgeWidthIn: cut.widthIn,
      badgeHeightIn: cut.heightIn,
      ...(mirrored
        ? {
            stamp: await svg(mirrored.svg),
            stampPreview: await preview(mirrored.svg),
            stampWidthIn: mirrored.widthIn,
            stampHeightIn: mirrored.heightIn,
          }
        : {}),
    },
  };
  if (!staticPassed(review)) throw Error("This artwork does not match the checked files.");
  return reviewSchema.parse(review);
}
