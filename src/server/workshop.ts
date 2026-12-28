import { z } from "zod";
import { BADGES_CHANNEL_ID } from "../workflow/wire.ts";
import { messagePayloadSchema, type BadgeRequest, type MessagePayload } from "../workflow/api.ts";
import type { BadgeStore } from "../workflow/store.ts";
import type { StoredReview } from "../workflow/contracts.ts";
import { env } from "./env.ts";

const snowflake = z.string().regex(/^\d{17,20}$/u);
export const MAX_SVG_BYTES = 2 * 1024 * 1024;
const submission = messagePayloadSchema.extend({
  kind: z.literal("workshop"),
  messageId: snowflake,
  principal: messagePayloadSchema.shape.principal.extend({
    userId: snowflake,
    username: z.string().trim().min(1).max(64),
    canManufacture: z.literal(false),
  }),
  channel: z.object({ id: z.literal(BADGES_CHANNEL_ID) }),
  thread: z.object({ id: snowflake, parentId: z.literal(BADGES_CHANNEL_ID) }),
  attachments: z
    .array(
      z.object({
        filename: z
          .string()
          .min(5)
          .max(256)
          .regex(/^[^/\\]+\.svg$/iu),
        size: z.int().positive().max(MAX_SVG_BYTES),
        url: z.url().refine((text) => {
          const url = new URL(text);
          return (
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            ["cdn.discordapp.com", "media.discordapp.net"].includes(url.hostname) &&
            /^\/(?:ephemeral-)?attachments\/\d{17,20}\/\d{17,20}\/[^/]+$/u.test(url.pathname)
          );
        }),
      }),
    )
    .min(1)
    .max(2),
});

function workshopOrigin() {
  if (!env.BADGES_PUBLIC_URL) throw Error("Configure the badge workshop URL first.");
  return new URL(env.BADGES_PUBLIC_URL).origin;
}

/** Only an exact duplicate interaction may resume an interrupted intake. */
export async function stageWorkshop(store: BadgeStore, payload: MessagePayload) {
  workshopOrigin();
  const input = submission.safeParse(payload);
  if (!input.success)
    throw Error("Use /badge in a badge thread with one or two SVG files up to 2 MiB each.");
  const { messageId, thread } = input.data;
  const serialized = JSON.stringify(input.data);
  await store.stage(messageId, thread.id, serialized);
  if ((await store.inbox(messageId, thread.id)) !== serialized)
    throw Error("This submission belongs to another review.");
}

/** Report the current source so Wack can retire a superseded status card. */
export async function workshopStatus(store: BadgeStore, stored: StoredReview, userId: string) {
  const { review, version } = stored;
  const { workshop } = review;
  if (!workshop || review.author.id !== userId) throw Error("This is another designer's draft.");
  const batch = workshop.batchId ? await store.get(workshop.batchId) : undefined;
  if (workshop.batchId && (!batch || batch.review.author.id !== userId))
    throw Error("Workshop publication unavailable.");
  const published = batch?.review.publication?.shortlink;
  const step = published
    ? "done"
    : batch?.review.failure
      ? "error"
      : batch
        ? "publishing"
        : workshop.handoff
          ? "confirmed"
          : "draft";
  return {
    tools: [],
    next: "Open the badge workshop.",
    step,
    published,
    version: version + (batch?.version ?? 0),
    reviewId: review.id,
    sourceMessageId: review.sourceMessageId,
    threadId: review.threadId,
    userId,
    isDesigner: true,
  };
}

export async function workshopLink(
  store: BadgeStore,
  stored: StoredReview,
  proof: BadgeRequest<"access">,
) {
  const current = await workshopStatus(store, stored, proof.userId);
  if (
    proof.reviewId !== current.reviewId ||
    proof.threadId !== current.threadId ||
    proof.sourceMessageId !== current.sourceMessageId ||
    proof.version !== current.version ||
    current.step === "done" ||
    (current.step === "draft"
      ? proof.actorId !== current.userId || proof.canPublish
      : !proof.canPublish)
  )
    throw Error("Use the current review button with an authorized account.");
  const token = await store.access.issue(
    current.reviewId,
    proof.actorId,
    current.version,
    stored.review.workshop?.handoff,
  );
  return { workshopUrl: workshopOrigin() + "/admin#claim=" + token };
}
