import { z } from "zod";
import { digestSchema } from "@/workflow/contracts";
import { handoffInput } from "@/lib/designs";
import { draftRef, openDraft, shareDesign, sharedDesign } from "@/server/handoff";
import { identity, sameOrigin } from "@/server/web-auth";
import { createBadgeStore } from "@/workflow/store";
import { getDb } from "@/server/db";
import { cms } from "@/server/cms";

const request = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("claim"), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) }),
  z.object({ kind: z.literal("save"), input: handoffInput, draft: draftRef.optional() }),
  draftRef.extend({ kind: z.literal("draft") }),
  z.object({ kind: z.literal("open"), id: digestSchema }),
]);
const denied = () =>
  Response.json(
    { error: "Sign in with Purdue Hackers ID and reopen this link with an authorized account." },
    { status: 403 },
  );
export async function POST(req: Request) {
  if (!sameOrigin(req)) return denied();
  const actor = await identity();
  if (!actor) return denied();
  try {
    const body = request.parse(await req.json());
    const store = createBadgeStore(getDb());
    if (body.kind === "claim")
      return Response.json(await store.access.redeem(body.token, actor.person.id), {
        headers: { "Cache-Control": "private, no-store" },
      });
    if (body.kind === "draft")
      return Response.json(await openDraft(store, body, actor.person), {
        headers: { "Cache-Control": "private, no-store" },
      });
    if (body.kind === "open")
      return Response.json(await sharedDesign(store, body.id, actor), {
        headers: { "Cache-Control": "private, no-store" },
      });
    if (!body.draft && !actor.canPublish) return denied();
    const event = (await cms.events()).find((e) => e.id === body.input.event.id);
    if (!event || JSON.stringify(event) !== JSON.stringify(body.input.event))
      throw Error("Check event");
    return Response.json({ id: await shareDesign(store, body.input, actor.person, body.draft) });
  } catch {
    return Response.json(
      { error: "Check the event, artwork and access to this handoff." },
      { status: 409 },
    );
  }
}
