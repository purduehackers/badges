import { sql } from "drizzle-orm";
import { getDb } from "../../../server/db/index.ts";
import { env } from "../../../server/env.ts";
import { privatePublication } from "../../../server/devver.ts";
import { DISCORD_GUILD_ID } from "../../../server/platform.ts";
import { BADGES_CHANNEL_ID } from "../../../workflow/wire.ts";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const unavailable = () => Response.json({ workshop: false }, { status: 503, headers });

/** Only the web deployment can serve the authenticated workshop linked from Discord. */
export async function GET(request: Request) {
  const url = URL.parse(env.BADGES_PUBLIC_URL ?? "");
  if (
    url?.protocol !== "https:" ||
    url.host !== request.headers.get("host") ||
    url.origin !== env.BADGES_PUBLIC_URL?.replace(/\/$/u, "") ||
    !/^\S{32,}$/u.test(env.BADGES_API_SECRET ?? "") ||
    !/^\d{17,20}$/u.test(DISCORD_GUILD_ID) ||
    !env.ID_CLIENT_ID?.trim() ||
    !env.ID_CLIENT_SECRET?.trim() ||
    (env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32 ||
    !env.PAYLOAD_CMS_API_KEY?.trim() ||
    !env.TURSO_DATABASE_URL?.trim() ||
    (!env.TURSO_DATABASE_URL.startsWith("file:") && !env.TURSO_AUTH_TOKEN?.trim())
  )
    return unavailable();
  try {
    if (privatePublication()) {
      if (typeof Bun === "undefined" || typeof Bun.Archive !== "function") return unavailable();
    } else if (
      !env.GITHUB_APP_ID?.trim() ||
      !env.GITHUB_APP_INSTALLATION_ID?.trim() ||
      !env.GITHUB_APP_PRIVATE_KEY?.trim() ||
      !env.PHACK_TOKEN?.trim()
    )
      return unavailable();
    // Validate all migrations without loading artwork, messages or inventory.
    await getDb().all(sql`SELECT 1 FROM badge_assets, badge_events, badge_inbox,
      badge_jobs, badge_reviews, badge_stock, badge_stock_changes,
      badge_stock_publications, badge_workshop_access, badge_auth_user, badge_auth_session, badge_auth_account, badge_auth_verification LIMIT 0`);
  } catch {
    return unavailable();
  }
  return Response.json(
    { version: 2, workshop: true, guildId: DISCORD_GUILD_ID, channelId: BADGES_CHANNEL_ID },
    { headers },
  );
}
