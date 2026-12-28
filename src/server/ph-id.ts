import { betterAuth } from "better-auth";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { env } from "./env.ts";
import { getDb, type Db } from "./db/index.ts";
import * as schema from "./db/badge-auth.ts";

const issuer = "https://id.purduehackers.com/api/auth";
export const providerId = "purduehackers";
export const origin = () => new URL(env.BADGES_PUBLIC_URL!).origin;
export function configured() {
  const url = URL.parse(env.BADGES_PUBLIC_URL ?? "");
  if (!url || url.origin !== env.BADGES_PUBLIC_URL?.replace(/\/$/u, "")) return false;
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
    return false;
  return Boolean(
    env.ID_CLIENT_ID?.trim() &&
    env.ID_CLIENT_SECRET?.trim() &&
    env.BADGES_PUBLIC_URL &&
    env.TURSO_DATABASE_URL &&
    (env.BETTER_AUTH_SECRET?.trim().length ?? 0) >= 32,
  );
}

export function createAuth(db: Db) {
  if (!configured()) throw Error("Configure Purdue Hackers ID for the badge workshop.");
  return betterAuth({
    appName: "Badge workshop",
    // Auth failures may include OAuth state and provider responses. Keep them out of logs.
    logger: {
      level: "error",
      log: () => console.error("Purdue Hackers ID authentication failed."),
    },
    baseURL: origin(),
    secret: env.BETTER_AUTH_SECRET!,
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    onAPIError: { errorURL: origin() + "/admin?authError=1" },
    session: { expiresIn: 3600, disableSessionRefresh: true },
    plugins: [
      genericOAuth({
        config: [
          {
            providerId,
            name: "Purdue Hackers ID",
            discoveryUrl: issuer + "/.well-known/openid-configuration",
            clientId: env.ID_CLIENT_ID!,
            clientSecret: env.ID_CLIENT_SECRET!,
            tokenEndpointAuth: { method: "client_secret_basic" },
            scopes: ["openid", "profile", "roles", "email"],
            pkce: true,
            requireIdTokenVerification: true,
            disableProviderLogout: true,
          },
        ],
      }),
    ],
  });
}
let instance: ReturnType<typeof createAuth> | undefined;
export const auth = () => (instance ??= createAuth(getDb()));

const profile = z.object({
  sub: z.string().min(1).max(120),
  preferred_username: z.string().trim().min(1).max(64),
  roles: z.array(z.string()).default([]),
  banned: z.literal(false).nullish(),
});

/** Recheck ID membership for every privileged action. Never infer roles from a local profile. */
export async function profileFor(headers: Headers, app: ReturnType<typeof createAuth>, db: Db) {
  const session = await app.api.getSession({ headers });
  if (!session) return;
  const { account } = schema;
  const identities = await db
    .select({ sub: account.accountId, id: account.id })
    .from(account)
    .where(and(eq(account.userId, session.user.id), eq(account.providerId, providerId)))
    .limit(2);
  if (identities.length !== 1) return;
  const { accessToken } = await app.api.getAccessToken({
    headers,
    body: { accountId: identities[0].id },
  });
  const result = await fetch(issuer + "/oauth2/userinfo", {
    headers: { Authorization: "Bearer " + accessToken },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!result.ok) return;
  const member = profile.parse(await result.json());
  if (member.sub !== identities[0].sub) return;
  const organizer = member.roles.includes("organizer");
  return {
    person: { id: "id:" + member.sub, username: member.preferred_username },
    organizer,
    canPublish: organizer,
  };
}
