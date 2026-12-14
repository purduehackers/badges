import { z } from "zod";
import { runtime as badgeRuntime } from "@/server/runtime";
import { identity, sameOrigin } from "@/server/web-auth";
import { sharedDesign, handoffAuthor } from "@/server/handoff";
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
  z.object({ kind: z.enum(["advance", "retry"]), id: z.uuid() }),
]);
export async function POST(req: Request) {
  const deny = () =>
    Response.json(
      { error: "Sign in with a Badgers or Organizers account to publish." },
      { status: 403 },
    );
  if (!sameOrigin(req)) return deny();
  const actor = await identity();
  if (!actor?.canPublish) return deny();
  try {
    const body = command.parse(await req.json());
    const { store, service, worker, inventory } = badgeRuntime();
    const id = body.kind === "publish" ? webId(body.event, body.layoutId) : body.id;
    const threadId = "web:" + id;
    const principal = {
      threadId,
      guildId: DISCORD_GUILD_ID,
      person: actor.person,
      canManufacture: actor.organizer,
    };
    let stored = await store.forThread(threadId);
    if (!stored && body.kind === "publish") {
      const event = (await cms.events()).find((e) => e.id === body.event.id);
      if (!event || JSON.stringify(event) !== JSON.stringify(body.event))
        return Response.json(
          { error: "Select a current Hack Night and recheck the date." },
          { status: 409 },
        );
      const author = body.handoff
        ? handoffAuthor(await sharedDesign(store, body.handoff, actor), event, body.input)
        : actor.person;
      const review = await stageWebBatch(body.input, event, body.layoutId, author, store);
      review.manufacturer = actor.person;
      review.stockPlan = await inventory.plan(
        reviewMaterials(review),
        review.layouts[0].sheetSizes,
      );
      review.decisions = confirmations(review, actor.person);
      await store.save({
        review,
        eventId: "web:confirmed:" + id,
        actorId: actor.person.id,
        jobs: [],
      });
      stored = await service.read(threadId);
    }
    if (!stored || (!actor.organizer && stored.review.author.id !== actor.person.id)) return deny();
    if (body.kind === "publish" && reviewStep(stored.review) === "layout") {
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
    const { review } = stored;
    return Response.json({
      id,
      step: reviewStep(review),
      url: review.publication?.shortlink,
      archive: review.publication?.url,
      failed: !!review.failure,
      retry: !!review.failure && !review.contextChanged,
    });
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
