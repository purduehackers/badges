import { cookies } from "next/headers";
import { z } from "zod";
import { DISCORD_GUILD_ID } from "./platform.ts";
import { env } from "./env.ts";
export const configured = () =>
  Boolean(
    env.BADGES_DISCORD_CLIENT_ID && env.BADGES_DISCORD_CLIENT_SECRET && env.BADGES_PUBLIC_URL,
  );
export const origin = () => new URL(env.BADGES_PUBLIC_URL!).origin;
export const callback = () => origin() + "/api/admin/session";
export const cookieOptions = () => ({
  httpOnly: true,
  secure: origin().startsWith("https:"),
  sameSite: "lax" as const,
  path: "/api/admin",
});
export const cookieName = "badges-discord";
export function sameOrigin(request: Request) {
  return (
    configured() &&
    request.headers.get("origin") === origin() &&
    request.headers.get("content-type")?.startsWith("application/json")
  );
}
const membership = z.object({
  roles: z.array(z.string()),
  user: z.object({ id: z.string().regex(/^\d{17,20}$/), username: z.string().min(1) }),
});
export async function identity() {
  if (!configured()) return;
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return;
  const r = await fetch(
    "https://discord.com/api/v10/users/@me/guilds/" + DISCORD_GUILD_ID + "/member",
    {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!r.ok) return;
  const { roles, user } = membership.parse(await r.json());
  const organizer = roles.includes("1012751663322382438");
  return {
    person: user,
    organizer,
    canPublish: organizer || roles.includes("1417971030428877011"),
  };
}
