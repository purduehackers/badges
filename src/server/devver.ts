const branch = "codex/wack-eve-mcp-daemon";
const channel = "1463772489380401310";
const origin = "https://wack-devver-badges.vercel.app";
const database = "badges-preview-vercel-icfg-nw1h703jccec9xexomkc8wl8.aws-us-east-1.turso.io";

type Environment = Readonly<Record<string, string | undefined>>;

export function requireDevver(env: Environment = process.env) {
  const url = URL.parse(env.TURSO_DATABASE_URL ?? "");
  if (
    env.VERCEL_ENV !== "preview" ||
    env.VERCEL_GIT_COMMIT_REF !== branch ||
    env.BADGES_PUBLIC_URL !== origin ||
    env.BADGES_CHANNEL_ID !== channel ||
    !url ||
    !["libsql:", "https:"].includes(url.protocol) ||
    url.host !== database ||
    url.username ||
    url.password
  )
    throw Error("Devver needs its own preview branch, workshop, channel and database.");
}

export function privatePublication(env: Environment = process.env) {
  if (
    env.VERCEL_ENV === "preview" ||
    env.VERCEL_GIT_COMMIT_REF === branch ||
    env.BADGES_PUBLIC_URL === origin ||
    env.BADGES_CHANNEL_ID === channel ||
    URL.parse(env.TURSO_DATABASE_URL ?? "")?.hostname === database
  ) {
    requireDevver(env);
    return true;
  }
  return false;
}
