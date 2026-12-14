/** Compile inert, transparent textures from a reviewed checkout. The browser never executes archive SVGs. */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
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
  designerName: z.string().optional(),
  status: z.enum(["uncut", "preview"]).optional(),
  contributors: z.array(person.extend({ role: z.string() })).default([]),
});
const colors = ["ff998c", "88dbc6", "ffda58", "b9a3ff", "8acfff", "ff9ac5", "bfe77f", "ffac6e"];
const special: Record<string, string> = {
  "7.11": "b8ea80",
  "7.10": "d2c4ff",
  "7.9": "78e4df",
  "7.8": "90bfff",
  "7.7": "ff705f",
  "7.6": "ff947a",
  "7.5": "ffdf82",
  "7.4": "ffa6d1",
  "7.3": "ffcf35",
  "7.2": "e6e5ff",
  "7.1": "b9e788",
  "7.0": "ffe074",
};
const out = "public/collection";
mkdirSync(out, { recursive: true });
function raster(svg: string) {
  const source = new Resvg(svg, { font: { loadSystemFonts: false } });
  const mode = source.width > source.height ? "width" : "height";
  return new Resvg(svg, { font: { loadSystemFonts: false }, fitTo: { mode, value: 640 } }).render();
}
async function texture(path: string, color: string, dest: string, flat: boolean) {
  if (path.endsWith(".png")) {
    await sharp(path).resize(640, 640, { fit: "inside" }).webp({ quality: 92 }).toFile(dest);
    return false;
  }
  const raw = readFileSync(path, "utf8");
  if (/<!ENTITY|<script|<foreignObject|(?:href|src)=["'](?:https?:|file:|\/\/)/i.test(raw))
    throw Error(path);
  const doc = new DOMParser().parseFromString(raw, "image/svg+xml");
  const root = doc.documentElement!;
  const nodes = Array.from(root.getElementsByTagName("*")).filter((n) =>
    /^(path|rect|circle|ellipse|line|polyline|polygon|image|use|text)$/.test(n.localName ?? ""),
  );
  const cuts = new Set(
    nodes.filter((n) =>
      /^(#f00|#ff0000|red|rgb\(255,\s*0,\s*0\))$/i.test(
        n.getAttribute("stroke") ||
          n
            .getAttribute("style")
            ?.match(/(?:^|;)\s*stroke:([^;]+)/)?.[1]
            ?.trim() ||
          "",
      ),
    ),
  );
  const render = () => raster(new XMLSerializer().serializeToString(root));
  const ink = render(),
    { width, height } = ink,
    src = ink.pixels;
  const bytes = Buffer.alloc(width * height * 4);
  let mask: Buffer | undefined;
  if (!flat && cuts.size) {
    for (const n of nodes) {
      if (!cuts.has(n)) {
        n.setAttribute("display", "none");
        continue;
      }
      n.removeAttribute("style");
      n.setAttribute("stroke", "none");
      n.setAttribute("fill", "#fff");
      n.setAttribute("fill-opacity", "1");
      n.setAttribute("fill-rule", "evenodd");
    }
    mask = render().pixels;
  }
  let covered = 0,
    opaque = 0;
  for (let i = 3; i < src.length; i += 4) {
    if (mask && mask[i] > 127) covered++;
    if (src[i] > 127) opaque++;
  }
  const shaped = !!mask && covered > width * height * 0.12;
  const tint = Buffer.from(color, "hex");
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3] / 255,
      shade = (src[i] + src[i + 1] + src[i + 2]) / 765 + (1 - a);
    const x = ((i / 4) % width) / width,
      y = Math.floor(i / 4 / width) / height;
    const light = 0.84 + 0.14 * (1 - y) + 0.14 * Math.pow(Math.cos((x + y * 0.65) * 4 - 1.8), 12);
    for (let c = 0; c < 3; c++)
      bytes[i + c] = Math.min(255, Math.round((16 + shade * (tint[c] - 16)) * light));
    bytes[i + 3] = shaped ? mask![i + 3] : 255;
  }
  if (!opaque) throw Error("Empty source: " + path);
  await sharp(bytes, { raw: { width, height, channels: 4 } })
    .webp({ quality: 91, alphaQuality: 97 })
    .toFile(dest);
  return shaped;
}
const entries = [];
for (const [i, version] of readdirSync(join(base, "badges")).sort().entries()) {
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
  const color = special[version] || colors[i % colors.length];
  for (const [index, name] of names.entries()) {
    const key = version + "-" + index + ".webp";
    const shaped = await texture(
      join(dir, name),
      color,
      join(out, key),
      name.includes("sheet") || name === "stamp.svg",
    );
    assets.push({ name, image: "/collection/" + key, shaped });
  }
  if (!assets.length) throw Error("Missing artwork for " + version);
  entries.push({
    version,
    date,
    slug,
    designers,
    contributors: meta.contributors.filter((c) => c.role !== "designer"),
    status: meta.status || "",
    assets,
  });
}
entries.sort((a, b) => b.date.localeCompare(a.date));
writeFileSync("src/gallery/events.json", JSON.stringify(dates, null, 2) + "\n");
writeFileSync("src/gallery/catalog.json", JSON.stringify({ revision, entries }, null, 2) + "\n");
console.log(entries.length + " events, " + entries.flatMap((e) => e.assets).length + " textures");
