import { z } from "zod";
import { handoffInput, designInput } from "../lib/designs.ts";
import { digestSchema, personSchema, type Person, type BadgeEvent } from "../workflow/contracts.ts";
import type { BadgeStore } from "../workflow/store.ts";
import { inspectSvg } from "../workflow/svg.ts";

const media = "application/vnd.purduehackers.badge-handoff+json";
const packet = handoffInput.extend({ designer: personSchema });
type Storage = Pick<BadgeStore, "putAsset" | "asset">;
export async function shareDesign(store: Storage, value: unknown, designer: Person) {
  const input = handoffInput.parse(value);
  for (const role of ["badge", "stamp"] as const) {
    const file = input.files[role];
    if (file && inspectSvg(file.svg, role).checks.some((item) => item.status !== "pass"))
      throw Error("Check the artwork first.");
  }
  return store.putAsset(Buffer.from(JSON.stringify(packet.parse({ ...input, designer }))), media);
}
export async function sharedDesign(
  store: Storage,
  id: string,
  actor: { person: Person; organizer: boolean },
) {
  const asset = await store.asset(digestSchema.parse(id));
  if (asset.mediaType !== media) throw Error("Not a handoff");
  const data = packet.parse(JSON.parse(asset.bytes.toString()));
  if (!actor.organizer && actor.person.id !== data.designer.id)
    throw Error("Organizer access required.");
  return data;
}
export function handoffAuthor(data: z.output<typeof packet>, event: BadgeEvent, files: unknown) {
  if (
    JSON.stringify(data.event) !== JSON.stringify(event) ||
    JSON.stringify(data.files) !== JSON.stringify(designInput.parse(files))
  )
    throw Error("The shared artwork or event changed.");
  return data.designer;
}
