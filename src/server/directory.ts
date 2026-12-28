import { z } from "zod";
import { env } from "./env.ts";

const resource = "https://id.purduehackers.com/api/directory";
const token = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().nonnegative().optional(),
});
const discordId = z.string().regex(/^\d{17,20}$/u);
const page = z.object({
  users: z.tuple([
    z.object({
      sub: z.string().min(1),
      discord_id: discordId,
      banned: z.literal(false).nullish(),
    }),
  ]),
  next_cursor: z.null(),
});

let grant: { value: string; until: number } | undefined;
async function accessToken() {
  if (grant && grant.until > Date.now()) return grant.value;
  const { ID_CLIENT_ID, ID_CLIENT_SECRET } = env;
  if (!ID_CLIENT_ID || !ID_CLIENT_SECRET) throw Error("Configure Purdue Hackers ID.");
  const res = await fetch("https://id.purduehackers.com/api/auth/oauth2/token", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
    headers: {
      Authorization:
        "Basic " + Buffer.from(ID_CLIENT_ID + ":" + ID_CLIENT_SECRET).toString("base64"),
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      resource,
      scope: "directory:roles directory:discord",
    }),
  });
  if (!res.ok) throw Error("Directory grant unavailable.");
  const { access_token, expires_in } = token.parse(await res.json());
  grant = { value: access_token, until: Date.now() + Math.max(0, (expires_in ?? 0) - 30) * 1000 };
  return grant.value;
}

/** Only query the Discord ID attested by Wack. Never enumerate the directory or cache links. */
export async function linkedMember(memberId: string, actorId: string) {
  if (!discordId.safeParse(actorId).success || !memberId.startsWith("id:")) return false;
  const url = new URL(resource + "/users");
  url.searchParams.set("discord_id", actorId);
  url.searchParams.set("limit", "2");
  try {
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + (await accessToken()) },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      grant = undefined;
      return false;
    }
    const [user] = page.parse(await res.json()).users;
    return user.discord_id === actorId && "id:" + user.sub === memberId;
  } catch {
    return false;
  }
}
