import { z } from "zod";
import { digestSchema } from "@/workflow/contracts";
import { handoffInput } from "@/lib/designs";
import { shareDesign, sharedDesign } from "@/server/handoff";
import { identity, sameOrigin } from "@/server/web-auth";
import { createBadgeStore } from "@/workflow/store";
import { getDb } from "@/server/db";
import { cms } from "@/server/cms";

const request = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), input: handoffInput }),
  z.object({ kind: z.literal("open"), id: digestSchema }),
]);
const denied = () =>
  Response.json(
    { error: "Sign in as the original designer or an organizer and reopen the link." },
    { status: 403 },
  );
export async function POST(req: Request) {
  if (!sameOrigin(req)) return denied();
  const actor = await identity();
  if (!actor?.canPublish) return denied();
  try {
    const body = request.parse(await req.json());
    const store = createBadgeStore(getDb());
    if (body.kind === "open")
      return Response.json(await sharedDesign(store, body.id, actor), {
        headers: { "Cache-Control": "private, no-store" },
      });
    const event = (await cms.events()).find((e) => e.id === body.input.event.id);
    if (!event || JSON.stringify(event) !== JSON.stringify(body.input.event))
      throw Error("Check event");
    return Response.json({ id: await shareDesign(store, body.input, actor.person) });
  } catch {
    return Response.json(
      { error: "Check the event, artwork and access to this handoff." },
      { status: 409 },
    );
  }
}
