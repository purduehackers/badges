import { z } from "zod";
import { getDb } from "@/server/db";
import { requireDevver } from "@/server/devver";
import { downloadPreview } from "@/server/preview-publisher";
import { identity } from "@/server/web-auth";
import { digestSchema } from "@/workflow/contracts";
import { createBadgeStore } from "@/workflow/store";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ batchId: string; commit: string }> },
) {
  const unavailable = () => new Response("Private archive unavailable.", { status: 404, headers });
  try {
    requireDevver();
    const { batchId, commit } = await context.params;
    if (
      !z.uuid({ version: "v5" }).safeParse(batchId).success ||
      !digestSchema.safeParse(commit).success ||
      new URL(request.url).search
    )
      return unavailable();
    const actor = await identity();
    if (!actor) return unavailable();
    const store = createBadgeStore(getDb());
    if (!actor.organizer && !(await store.access.canPublish(actor.person.id, { batchId })))
      return unavailable();
    const data = await downloadPreview(store, batchId, commit);
    return new Response(data, {
      headers: {
        ...headers,
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="devver-badge-${batchId}.tar.gz"`,
      },
    });
  } catch {
    return unavailable();
  }
}
