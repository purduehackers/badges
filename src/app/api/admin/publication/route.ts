import { z } from "zod";
import { runtime as badgeRuntime } from "@/server/runtime";
import { identity, sameOrigin } from "@/server/web-auth";
import { sharedDesign, handoffAuthor, publicationReceipt } from "@/server/handoff";
import { stageWebBatch, webId } from "@/server/web-batch";
import { cms } from "@/server/cms";
import { DISCORD_GUILD_ID } from "@/server/platform";
import { digestSchema, eventSchema } from "@/workflow/contracts";
import { packingInput } from "@/lib/designs";
import { reviewMaterials } from "@/workflow/contracts";
import { reviewStep } from "@/workflow/presentation";
import { confirmations } from "@/workflow/service";

export const maxDuration = 120;
const command = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("publish"),
    event: eventSchema,
    layoutId: digestSchema,
    input: packingInput,
    approve: z.literal(true),
    handoff: digestSchema.optional(),
  }),
  z.object({ kind: z.literal("resume"), id: z.uuid(), approve: z.literal(true) }),
  z.object({ kind: z.enum(["advance", "retry"]), id: z.uuid() }),
]);
export async function POST(req: Request) {
  const deny = () =>
    Response.json(
      {
        error:
          "Sign in with Purdue Hackers ID as an organizer or open a fresh production link from Wack.",
      },
      { status: 403 },
    );
  if (!sameOrigin(req)) return deny();
  const actor = await identity();
  if (!actor) return deny();
  try {
    const body = command.parse(await req.json());
    const { store, service, worker, inventory } = badgeRuntime();
    const id = body.kind === "publish" ? webId(body.event, body.layoutId) : body.id;
    if (!actor.organizer) {
      const allowed =
        body.kind === "publish"
          ? body.handoff &&
            (await store.access.canPublish(actor.person.id, { handoff: body.handoff }))
          : await store.access.canPublish(actor.person.id, { batchId: id });
      if (!allowed) return deny();
    }
    const threadId = "web:" + id;
    const principal = {
      threadId,
      guildId: DISCORD_GUILD_ID,
      person: actor.person,
      canManufacture: true,
    };
    let stored = await store.forThread(threadId);
    const shared =
      body.kind === "publish" && body.handoff
        ? await sharedDesign(store, body.handoff, actor)
        : undefined;
    if (body.kind === "publish" && shared) {
      handoffAuthor(shared, body.event, body.input);
      if (stored && shared.draft) {
        const source = await store.get(shared.draft.id);
        if (source?.review.workshop?.batchId !== id) return deny();
      }
    }
    if (!stored && body.kind === "publish") {
      const event = (await cms.events()).find((e) => e.id === body.event.id);
      if (!event || JSON.stringify(event) !== JSON.stringify(body.event))
        return Response.json(
          { error: "Select a current Hack Night and recheck the date." },
          { status: 409 },
        );
      const author = shared?.designer ?? actor.person;
      const review = await stageWebBatch(body.input, event, body.layoutId, author, store);
      review.manufacturer = actor.person;
      review.stockPlan = await inventory.plan(
        reviewMaterials(review),
        review.layouts[0].sheetSizes,
      );
      review.decisions = confirmations(review, author);
      const created = await store.save({
        review,
        source:
          shared?.draft && body.handoff
            ? {
                id: shared.draft.id,
                version: shared.draft.version + 1,
                handoff: body.handoff,
              }
            : undefined,
        eventId: "web:confirmed:" + id,
        actorId: actor.person.id,
        jobs: [],
      });
      if (!created)
        return Response.json(
          { error: "Reload to check the current publication." },
          { status: 409 },
        );
      stored = await service.read(threadId);
    }
    if (!stored || stored.review.id !== id) return deny();
    // A fresh publisher grant may take over the same batch after an interruption.
    if (
      (body.kind === "publish" || body.kind === "resume") &&
      reviewStep(stored.review) === "layout"
    ) {
      stored = await service.action(
        id,
        stored.version,
        principal,
        { kind: "publish" },
        "web:publish:" + id,
      );
    } else if (body.kind === "retry" && stored.review.failure) {
      stored = await service.action(
        id,
        stored.version,
        principal,
        { kind: "retry" },
        "web:retry:" + id + ":" + stored.version,
      );
    } else if (body.kind === "advance" && reviewStep(stored.review) === "publishing") {
      await worker.process(id);
      stored = await service.read(threadId);
    }
    return Response.json(publicationReceipt(stored.review));
  } catch (cause) {
    return Response.json(
      {
        error:
          cause instanceof z.ZodError
            ? "Check the batch details and approval."
            : "Could not publish this batch. Check current stock, event, and layout before retrying.",
      },
      { status: 409 },
    );
  }
}
