import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  configured,
  identity,
  callback,
  cookieName,
  cookieOptions,
  origin,
} from "@/server/web-auth";
import { env } from "@/server/env";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  if (!configured()) return Response.json({ configured: false });
  const params = req.nextUrl.searchParams,
    options = cookieOptions();
  const home = () => NextResponse.redirect(origin() + "/admin");
  if (params.has("logout")) {
    const res = home();
    res.cookies.set(cookieName, "", { ...options, maxAge: 0 });
    return res;
  }
  if (params.has("login")) {
    const state = randomBytes(32).toString("hex");
    const query = new URLSearchParams({
      client_id: env.BADGES_DISCORD_CLIENT_ID!,
      redirect_uri: callback(),
      response_type: "code",
      scope: "identify guilds.members.read",
      state,
    });
    const res = NextResponse.redirect("https://discord.com/oauth2/authorize?" + query);
    res.cookies.set("badge-state", state, { ...options, maxAge: 600 });
    return res;
  }
  if (params.has("error")) return home();
  const code = params.get("code");
  if (code) {
    const state = req.cookies.get("badge-state")?.value;
    if (!state || state !== params.get("state"))
      return Response.json(
        { error: "Sign-in expired. Return to admin and sign in again." },
        { status: 400 },
      );
    const token = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: env.BADGES_DISCORD_CLIENT_ID!,
        client_secret: env.BADGES_DISCORD_CLIENT_SECRET!,
        grant_type: "authorization_code",
        code,
        redirect_uri: callback(),
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!token.ok)
      return Response.json({ error: "Discord could not complete sign-in." }, { status: 401 });
    const data = z
      .object({ access_token: z.string().min(1), expires_in: z.number().positive() })
      .parse(await token.json());
    const res = home();
    res.cookies.set("badge-state", "", { ...options, maxAge: 0 });
    res.cookies.set(cookieName, data.access_token, {
      ...options,
      maxAge: Math.min(data.expires_in, 3600),
    });
    return res;
  }
  const actor = await identity();
  return Response.json(
    {
      configured: true,
      username: actor?.person.username,
      organizer: actor?.organizer,
      canPublish: actor?.canPublish,
    },
    { headers: { "Cache-Control": "private,no-store" } },
  );
}
