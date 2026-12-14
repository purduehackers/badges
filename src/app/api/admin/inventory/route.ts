import { purchaseSchema } from "@/lib/receipt";
import { InventoryError, createBadgeInventory } from "@/workflow/inventory";
import { inventoryActionSchema } from "@/workflow/inventory-contracts";
import { identity, sameOrigin } from "@/server/web-auth";
import { getDb } from "@/server/db";
import { DISCORD_GUILD_ID } from "@/server/platform";
import { z } from "zod";
const denied = () => Response.json({ error: "Organizer sign-in required." }, { status: 403 });
export async function POST(req: Request) {
  if (!sameOrigin(req)) return denied();
  const actor = await identity();
  if (!actor?.organizer) return denied();
  try {
    const body = await req.json();
    if (body?.kind === "overview")
      return Response.json(await createBadgeInventory(getDb()).overview());
    if (body?.kind === "receipt") {
      const result = await createBadgeInventory(getDb()).receive(
        purchaseSchema.parse(body.purchase),
        actor.person,
      );
      return Response.json(result);
    }
    const { action, interactionId } = z
      .object({ action: inventoryActionSchema, interactionId: z.string().regex(/^\d{17,20}$/) })
      .parse(body);
    return Response.json(
      await createBadgeInventory(getDb()).execute({
        action,
        actor: actor.person,
        canManufacture: true,
        interactionId,
        guildId: DISCORD_GUILD_ID,
      }),
    );
  } catch (cause) {
    return Response.json(
      {
        error:
          cause instanceof InventoryError
            ? cause.message
            : "Check the sheet, quantity, and available stock.",
      },
      { status: 400 },
    );
  }
}
