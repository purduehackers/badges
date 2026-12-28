/** Compile inert, transparent textures from a reviewed checkout. The browser never executes archive SVGs. */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderFinish } from "../src/server/finish.ts";
import { applicable } from "../src/gallery/materials.ts";
import { matches } from "../src/server/material-metadata.ts";
import sharp from "sharp";
import { z } from "zod";
import events from "../src/gallery/events.json";
import { cms } from "../src/server/cms.ts";

const base = resolve(process.argv[2] || "../badge-designs");
const git = (...args: string[]) =>
  execFileSync("git", ["-C", base, ...args], { encoding: "utf8" }).trim();
if (git("status", "--porcelain"))
  throw Error("Commit archive changes before generating the collection.");
const revision = git("rev-parse", "HEAD");
const dates: Record<string, { slug: string; start: string }> = { ...events };
const person = z.object({ username: z.string().nullable() });
const metadata = z.object({
  cms: z.object({ id: z.string(), slug: z.string() }),
  author: person,
  materials: matches,
  invertedEngraving: z.boolean().optional(),
  designerName: z.string().optional(),
  status: z.enum(["uncut", "preview"]).optional(),
  contributors: z.array(person.extend({ role: z.string() })).default([]),
});
const out = "public/collection";
mkdirSync(out, { recursive: true });
const entries = [];
for (const version of readdirSync(join(base, "badges")).sort()) {
  if (version === "0.0") continue;
  const dir = join(base, "badges", version);
  const meta = metadata.parse(JSON.parse(readFileSync(join(dir, "metadata.json"), "utf8")));
  const { id, slug } = meta.cms;
  if (!dates[id]) {
    const e = await cms.event(id);
    if (!e) throw Error("Missing event " + id);
    dates[id] = { slug: e.slug, start: e.date + "T16:00:00Z" };
  }
  if (dates[id].slug !== slug) throw Error("CMS mismatch " + slug);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Indiana/Indianapolis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(dates[id].start));
  const designers = [
    meta.designerName && meta.author.username
      ? meta.designerName + " (@" + meta.author.username + ")"
      : meta.author.username || meta.designerName,
    ...meta.contributors.filter((c) => c.role === "designer").map((c) => c.username),
  ].filter((name): name is string => !!name);
  const names = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((n) =>
      /^(variants\/[^/]+|badge|stamp|badge-back|cutting-sheet|unclassified)\.svg$/.test(n),
    )
    .sort();
  if (meta.status === "preview") names.push("badge-preview.png");
  const rank = (n: string) =>
    n === "badge.svg" ? 0 : n === "stamp.svg" ? 4 : n.includes("sheet") ? 2 : 1;
  names.sort((a, b) => rank(a) - rank(b));
  const assets = [];
  for (const [index, name] of names.entries()) {
    const path = join(dir, name);
    const finishes = applicable(meta.materials, name);
    const images: string[] = [];
    let shaped = false;
    for (let j = 0; j < Math.max(1, finishes.length); j++) {
      const key = version + "-" + index + (j ? "-" + j : "") + ".webp";
      const dest = join(out, key);
      if (name.endsWith(".png")) {
        await sharp(path).resize(640, 640, { fit: "inside" }).webp({ quality: 92 }).toFile(dest);
      } else {
        const stamp = name === "stamp.svg";
        const texture = await renderFinish(
          readFileSync(path, "utf8"),
          stamp ? "paper" : finishes[j]?.id,
          stamp || name.includes("sheet"),
          name === "badge.svg" && meta.invertedEngraving,
        );
        shaped = texture.shaped;
        writeFileSync(dest, texture.image);
      }
      images.push("/collection/" + key);
    }
    assets.push({ name, image: images[0], alternates: images.slice(1), shaped });
  }
  if (!assets.length) throw Error("Missing artwork for " + version);
  entries.push({
    version,
    date,
    slug,
    designers,
    materials: meta.materials,
    contributors: meta.contributors.filter((c) => c.role !== "designer"),
    status: meta.status || "",
    assets,
  });
}
entries.sort((a, b) => b.date.localeCompare(a.date));
writeFileSync("src/gallery/events.json", JSON.stringify(dates, null, 2) + "\n");
writeFileSync("src/gallery/catalog.json", JSON.stringify({ revision, entries }, null, 2) + "\n");
await Bun.$`bunx --no-install oxfmt --write src/gallery/events.json src/gallery/catalog.json`;
console.log(
  entries.length +
    " events, " +
    entries.flatMap((e) => e.assets.flatMap((a) => [a.image, ...a.alternates])).length +
    " textures",
);
