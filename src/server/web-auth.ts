import { headers } from "next/headers";
import { auth, configured, origin, profileFor } from "./ph-id.ts";
import { getDb } from "./db/index.ts";

export function sameOrigin(request: Request) {
  return (
    configured() &&
    request.headers.get("origin") === origin() &&
    request.headers.get("content-type")?.split(";")[0].trim() === "application/json"
  );
}
export async function identity() {
  if (!configured()) return;
  try {
    return await profileFor(await headers(), auth(), getDb());
  } catch {
    return;
  }
}
