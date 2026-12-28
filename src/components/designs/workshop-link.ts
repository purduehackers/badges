import { z } from "zod";

export const workshopTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("draft"), id: z.uuid(), version: z.int().nonnegative() }),
  z.object({ kind: z.literal("open"), id: z.string().regex(/^[a-f0-9]{64}$/) }),
]);

export type WorkshopLink = z.output<typeof workshopTarget> | { kind: "claim"; expires: number };

export function workshopLink(hash: string) {
  const handoff = hash.match(/^#handoff=([a-f0-9]{64})$/);
  if (handoff) return { kind: "open" as const, id: handoff[1] };
  const draft = hash.match(/^#draft=([a-f0-9-]{36}):(0|[1-9]\d{0,15})$/);
  if (!draft) return;
  return workshopTarget.safeParse({ kind: "draft", id: draft[1], version: Number(draft[2]) }).data;
}

const claimPattern = /^#claim=([A-Za-z0-9_-]{43})$/;
const lifetime = 5 * 60_000;
let claim: { token: string; expires: number } | undefined;
type WorkshopBrowser = {
  location: Pick<Location, "hash" | "pathname">;
  history: Pick<History, "replaceState" | "state">;
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

/** Strip the private token before displaying any artwork. Only the ID redirect needs a stored copy. */
export function receiveWorkshopLink({
  location,
  history,
  sessionStorage,
}: WorkshopBrowser = window): WorkshopLink | undefined {
  const hash = location.hash;
  if (hash.startsWith("#claim")) history.replaceState(history.state, "", location.pathname);
  const saved = sessionStorage.getItem("badge-handoff");
  sessionStorage.removeItem("badge-handoff");
  if (hash) {
    const token = claimPattern.exec(hash)?.[1];
    claim = token ? { token, expires: Date.now() + lifetime } : undefined;
    if (!claim) return workshopLink(hash);
  } else if (saved) {
    claim = undefined;
    const publicLink = workshopLink(saved);
    if (publicLink) {
      history.replaceState(history.state, "", location.pathname + saved);
      return publicLink;
    }
    const stored = saved.match(/^(\d{13}):([A-Za-z0-9_-]{43})$/);
    claim = stored ? { expires: Number(stored[1]), token: stored[2] } : undefined;
  }
  if (claim && claim.expires > Date.now() && claim.expires <= Date.now() + lifetime)
    return { kind: "claim", expires: claim.expires };
  claim = undefined;
}

export function preserveWorkshopLink({ location, sessionStorage }: WorkshopBrowser = window) {
  if (claim && claim.expires > Date.now() && location.pathname === "/admin")
    sessionStorage.setItem("badge-handoff", claim.expires + ":" + claim.token);
  else if (workshopLink(location.hash)) sessionStorage.setItem("badge-handoff", location.hash);
}

/** A token authorizes a single redemption. Never retry it after an uncertain response. */
export function takeWorkshopClaim({ sessionStorage }: WorkshopBrowser = window) {
  const current = claim;
  claim = undefined;
  sessionStorage.removeItem("badge-handoff");
  if (current && current.expires > Date.now()) return current.token;
}
