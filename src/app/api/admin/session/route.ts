import { createWorkshopAccess } from "@/server/workshop-access";
import { getDb } from "@/server/db";
import { digestSchema } from "@/workflow/contracts";
import { NextRequest, NextResponse } from "next/server";
import { auth, configured, origin, providerId } from "@/server/ph-id";
import { identity } from "@/server/web-auth";
import { privatePublication } from "@/server/devver";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
function redirect(url: string, cookies: Headers) {
  const result = NextResponse.redirect(url, { headers });
  for (const value of cookies.getSetCookie()) result.headers.append("Set-Cookie", value);
  return result;
}
export async function GET(req: NextRequest) {
  if (!configured()) return Response.json({ configured: false }, { headers });
  const params = req.nextUrl.searchParams;
  if (params.has("logout")) {
    const out = await auth().api.signOut({ headers: req.headers, returnHeaders: true });
    return redirect(origin() + "/admin", out.headers);
  }
  if (params.has("login")) {
    const start = await auth().api.signInSocial({
      headers: req.headers,
      body: { provider: providerId, callbackURL: origin() + "/admin", disableRedirect: true },
      returnHeaders: true,
    });
    if (!start.response.url)
      return Response.json({ error: "Sign-in unavailable." }, { status: 503, headers });
    return redirect(start.response.url, start.headers);
  }
  const actor = await identity();
  const handoff = digestSchema.safeParse(params.get("handoff")).data;
  return Response.json(
    {
      configured: true,
      privatePublication: privatePublication(),
      username: actor?.person.username,
      organizer: actor?.organizer,
      canPublish:
        actor &&
        (actor.organizer ||
          Boolean(
            handoff &&
            (await createWorkshopAccess(getDb()).canPublish(actor.person.id, { handoff })),
          )),
    },
    { headers },
  );
}
