import { z } from "zod";
import type { Entry } from "../gallery/collection";
import catalog from "../gallery/catalog.json";
import { publishedReleases } from "./releases.ts";
import { cms } from "./cms.ts";

const metadata = z.object({
  cms: z.object({ id: z.string().regex(/^\d+$/), slug: z.string() }),
  author: z.object({ username: z.string().min(1) }),
});

// Keep an offline archive and include newly published work between catalog refreshes.
// Only use pinned PNGs from the official repository. Never inline a remote SVG.
export async function newArtwork(
  releases = publishedReleases,
  getEvent = cms.event,
  read: (url: string, options: RequestInit) => Promise<Response> = fetch,
): Promise<Entry[]> {
  try {
    const feed = await releases();
    const known = new Set(catalog.entries.map((e) => e.version));
    const added = feed.releases.filter(
      (item) => item.badge && item.badgeImage && item.metadata && !known.has(item.version),
    );
    const results: Entry[] = [];
    for (let i = 0; i < added.length; i += 4) {
      const group = await Promise.allSettled(
        added.slice(i, i + 4).map(async (item) => {
          const r = await read(item.metadata!, {
            signal: AbortSignal.timeout(6000),
            next: { revalidate: 300 },
          });
          if (!r.ok) throw Error("Missing metadata");
          const meta = metadata.parse(await r.json());
          const event = await getEvent(meta.cms.id);
          if (
            event.version !== item.version ||
            meta.cms.slug !== event.slug ||
            event.id !== meta.cms.id
          )
            throw Error("Event mismatch");
          const assets = [{ name: "badge.svg", image: item.badgeImage!, shaped: false }];
          if (item.stampImage && item.files.some((f) => f.name === "stamp.svg"))
            assets.push({ name: "stamp.svg", image: item.stampImage, shaped: false });
          return {
            revision: feed.revision,
            version: event.version,
            slug: event.slug,
            date: event.date,
            designers: [meta.author.username],
            contributors: [],
            status: "",
            assets,
          };
        }),
      );
      for (const result of group) if (result.status === "fulfilled") results.push(result.value);
    }
    return results;
  } catch {
    return [];
  }
}
