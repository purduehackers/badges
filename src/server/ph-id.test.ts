import { expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { account } from "./db/badge-auth.ts";
import * as reviews from "./db/badge-reviews.ts";
import * as stock from "./db/badge-inventory.ts";
import { createAuth, profileFor } from "./ph-id.ts";

const issuer = "https://id.purduehackers.com/api/auth";
const origin = "https://badges.example.test";
const callback = origin + "/api/auth/callback/purduehackers";
const clientId = "badges-test";
const clientSecret = crypto.randomUUID();
const member = {
  sub: "id-test-member",
  name: "Workshop member",
  preferred_username: "designer",
  email: "test@example.test",
  email_verified: true,
};

async function syntheticProvider() {
  const pair = await generateKeyPair("EdDSA");
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "EdDSA" };
  const state = {
    nonce: "",
    challenge: "",
    mode: "valid",
    exchanges: 0,
    sub: member.sub,
    roles: ["organizer"] as string[] | undefined,
  };
  const handle = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    expect(req.headers.has("origin")).toBe(false);
    expect(req.headers.has("cookie")).toBe(false);
    if (req.url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/oauth2/authorize",
        token_endpoint: issuer + "/oauth2/token",
        userinfo_endpoint: issuer + "/oauth2/userinfo",
        jwks_uri: issuer + "/jwks",
        id_token_signing_alg_values_supported: ["EdDSA"],
      });
    if (req.url === issuer + "/jwks") return Response.json({ keys: [jwk] });
    if (req.url === issuer + "/oauth2/userinfo") {
      expect(req.headers.get("authorization")).toBe("Bearer fixture-access");
      if (state.mode === "expired") return new Response(null, { status: 401 });
      return Response.json({
        ...member,
        sub: state.sub,
        roles: state.roles,
        banned: state.mode === "banned",
      });
    }
    if (req.url !== issuer + "/oauth2/token") throw Error("Unexpected network request");
    state.exchanges++;
    const body = new URLSearchParams(await req.text());
    expect(req.method).toBe("POST");
    expect(req.headers.get("authorization")).toBe("Basic " + btoa(clientId + ":" + clientSecret));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("redirect_uri")).toBe(callback);
    const verifier = body.get("code_verifier");
    if (!verifier) throw Error("Missing PKCE verifier");
    expect(new Bun.CryptoHasher("sha256").update(verifier).digest("base64url")).toBe(
      state.challenge,
    );
    const key =
      state.mode === "signature" ? (await generateKeyPair("EdDSA")).privateKey : pair.privateKey;
    const idToken = await new SignJWT({
      ...member,
      nonce: state.mode === "nonce" ? "wrong" : state.nonce,
    })
      .setProtectedHeader({ alg: "EdDSA", kid: "test" })
      .setIssuer(state.mode === "issuer" ? "https://other.example.test" : issuer)
      .setAudience(state.mode === "audience" ? "wrong" : clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key);
    return Response.json({
      token_type: "Bearer",
      access_token: "fixture-access",
      expires_in: 900,
      id_token: idToken,
    });
  };
  return { state, handle };
}

test("Better Auth binds Purdue Hackers ID, rechecks roles and rejects invalid OIDC responses", async () => {
  const dir = await mkdtemp(join(tmpdir(), "badge-id-"));
  const settings = {
    BADGES_PUBLIC_URL: origin,
    ID_CLIENT_ID: clientId,
    ID_CLIENT_SECRET: clientSecret,
    BETTER_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    TURSO_DATABASE_URL: "file:" + join(dir, "test.db"),
  };
  const previous = Object.keys(settings).map((k) => [k, process.env[k]] as const);
  const original = globalThis.fetch;
  const client = createClient({ url: settings.TURSO_DATABASE_URL });
  try {
    Object.assign(process.env, settings);
    const { state, handle } = await syntheticProvider();
    globalThis.fetch = Object.assign(handle, original);
    await client.executeMultiple(await Bun.file("migrations/0005_badge_auth.sql").text());
    const db = drizzle(client, { schema: { ...reviews, ...stock } });
    const app = createAuth(db);
    async function login(mode: string) {
      state.mode = mode;
      const start = await app.api.signInSocial({
        body: { provider: "purduehackers", callbackURL: origin + "/admin", disableRedirect: true },
        asResponse: true,
      });
      const url = new URL((await start.json()).url);
      expect(url.origin + url.pathname).toBe(issuer + "/oauth2/authorize");
      const q = url.searchParams;
      expect(q.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile", "roles"]);
      expect(q.get("redirect_uri")).toBe(callback);
      expect(q.get("code_challenge_method")).toBe("S256");
      state.challenge = q.get("code_challenge")!;
      state.nonce = q.get("nonce")!;
      expect(state.nonce?.length).toBeGreaterThanOrEqual(32);
      const cookie = start.headers.getSetCookie().find((h) => h.includes(".state="));
      if (!cookie) throw Error("Missing OAuth state cookie");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("Secure");
      const target = new URL(callback);
      target.searchParams.set("state", mode === "state" ? "wrong" : q.get("state")!);
      target.searchParams.set("code", crypto.randomUUID());
      const request = new Request(target, { headers: { cookie: cookie.split(";")[0] } });
      return { request, response: await app.handler(request) };
    }
    function denied(response: Response) {
      expect(response.headers.get("location")).toStartWith(origin + "/admin?authError=1");
      expect(response.headers.getSetCookie().some((c) => c.includes(".session_token="))).toBe(
        false,
      );
    }
    denied((await login("state")).response);
    expect(state.exchanges).toBe(0);
    for (const mode of ["signature", "issuer", "audience", "nonce"])
      denied((await login(mode)).response);
    expect(await db.select().from(account)).toHaveLength(0);
    const { request, response } = await login("valid");
    expect(response.headers.get("location")).toBe(origin + "/admin");
    const cookie = response.headers.getSetCookie().find((c) => c.includes(".session_token="));
    if (!cookie) throw Error("Missing session cookie");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("fixture-access");
    denied(await app.handler(request));
    expect(state.exchanges).toBe(5);
    const [saved] = await db.select().from(account);
    expect(saved.accountId).toBe(member.sub);
    expect(saved.providerId).toBe("purduehackers");
    expect(saved.accessToken).toBeTruthy();
    expect(saved.accessToken).not.toBe("fixture-access");
    const headers = new Headers({ cookie: cookie.split(";")[0] });
    const current = () => profileFor(headers, app, db);
    expect(await profileFor(new Headers(), app, db)).toBeUndefined();
    const person = { id: "id:" + member.sub, username: member.preferred_username };
    expect(await current()).toEqual({ person, organizer: true, canPublish: true });
    state.roles = undefined;
    expect(await current()).toEqual({ person, organizer: false, canPublish: false });
    state.roles = ["organizer"];
    state.sub = "another-user";
    expect(await current()).toBeUndefined();
    state.sub = member.sub;
    state.mode = "expired";
    expect(await current()).toBeUndefined();
    state.mode = "banned";
    await expect(current()).rejects.toThrow();
    state.mode = "valid";
    await app.api.signOut({ headers });
    expect(await current()).toBeUndefined();
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
