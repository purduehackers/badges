import { Resvg } from "@resvg/resvg-js";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import sharp from "sharp";
import { surface } from "../gallery/materials.ts";

// Fixed noise keeps glitter flecks stable across rotations and regenerated catalogs.
function grain(i: number) {
  const a = Math.imul(i ^ (i >>> 16), 0x45d9f3b);
  const b = Math.imul(a ^ (a >>> 16), 0x45d9f3b);
  return ((b ^ (b >>> 16)) >>> 0) / 4294967296;
}
function raster(svg: string) {
  const source = new Resvg(svg, { font: { loadSystemFonts: false } });
  const mode = source.width > source.height ? "width" : "height";
  return new Resvg(svg, { font: { loadSystemFonts: false }, fitTo: { mode, value: 640 } }).render();
}

export async function renderFinish(raw: string, id?: string, flat = false, invert = false) {
  const material = surface(id);
  const { finish } = material;
  if (id && material === surface()) throw Error("Unknown finish " + id);
  if (/<!ENTITY|<script|<foreignObject|(?:href|src)=["'](?:https?:|file:|\/\/)/i.test(raw))
    throw Error("Unsupported SVG content");
  const doc = new DOMParser().parseFromString(raw, "image/svg+xml");
  const root = doc.documentElement!;
  const nodes = Array.from(root.getElementsByTagName("*")).filter((n) =>
    /^(path|rect|circle|ellipse|line|polyline|polygon|image|use|text)$/.test(n.localName ?? ""),
  );

  // Older exports use Illustrator spot reds and clip the entire drawing.
  // Leave paths that define clipping or masks intact when isolating the cuts.
  const paths = nodes.filter((n) => {
    for (let p = n.parentNode; p && p !== root; p = p.parentNode) {
      if (/^(defs|clipPath|mask|pattern)$/.test(p.nodeName)) return false;
    }
    return true;
  });
  const redClass = Array.from(raw.matchAll(/\.([\w-]+)\s*\{\s*stroke:\s*red\s*;/gi), (m) => m[1]);
  const cuts = new Set(
    paths.filter((n) => {
      const stroke =
        n.getAttribute("stroke") ||
        n
          .getAttribute("style")
          ?.match(/(?:^|;)\s*stroke:([^;]+)/)?.[1]
          ?.trim() ||
        "";
      return (
        /^(#f00|#ff0000|#ed1c24|#ed2224|#ed2024|#ec2227|#fd0000|#f52910|#fc2b13|red|rgb\(255,\s*0,\s*0\))$/i.test(
          stroke,
        ) || redClass.includes(n.getAttribute("class") ?? "")
      );
    }),
  );
  if (!flat)
    for (const node of cuts)
      node.setAttribute("style", (node.getAttribute("style") ?? "") + ";stroke:none");
  const render = () => raster(new XMLSerializer().serializeToString(root));
  const ink = render(),
    { width, height } = ink,
    src = ink.pixels;
  const bytes = Buffer.alloc(width * height * 4);
  let mask: Buffer | undefined;
  if (!flat && cuts.size) {
    for (const n of paths) {
      if (!cuts.has(n)) {
        n.setAttribute("display", "none");
        continue;
      }
      n.removeAttribute("style");
      n.removeAttribute("class");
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

  if (!opaque) throw Error("Empty artwork");
  const tint = Buffer.from(material.color.slice(1), "hex");
  const frost = Buffer.from(material.engraving.slice(1), "hex");
  // Pale stock needs additional tonal separation to keep the etch legible at thumbnail size.
  const pale = tint[0] * 0.25 + tint[1] * 0.65 + tint[2] * 0.1 > 170 && frost[1] > 190;
  for (let i = 0; i < src.length; i += 4) {
    const alpha = shaped ? mask![i + 3] : 255;
    if (!alpha) continue;
    const x = ((i / 4) % width) / width,
      y = Math.floor(i / 4 / width) / height;
    const noise = grain(i / 4);
    const dark = Math.max(0, (src[i + 3] - (src[i] + src[i + 1] + src[i + 2]) / 3) / 255);
    const inkAmount = invert ? 1 - dark : dark;
    const diagonal = x + y * 0.57;
    const band = Math.pow(Math.cos(diagonal * 4.5 - 1.7), 12);
    let light = 0.89 + 0.12 * (1 - y),
      shine = 0.075 * band;
    switch (finish) {
      case "mirror":
        light = 0.84 + 0.15 * Math.cos(diagonal * 11) + 0.09 * Math.sin(diagonal * 16);
        shine = 0.38 * band + 0.15 * Math.pow(Math.cos(diagonal * 4.5 - 2.27), 34);
        break;
      case "wood":
        light +=
          0.03 * Math.sin(500 * y + 7 * Math.sin(x * 4 + y * 14)) +
          0.05 * (noise - 0.5) +
          0.04 * Math.cos(y * 33 + x * 3);
        shine = 0;
        break;
      case "metal":
        light += 0.06 * grain(Math.floor(y * height)) + 0.04 * (noise - 0.5);
        shine = 0.25 * band;
        break;
      case "glitter": {
        const speck = grain(Math.floor(x * 214) + Math.floor(y * 214) * 214);
        light += 0.28 * (noise - 0.5);
        shine += speck > 0.94 ? (speck - 0.94) * 12 : noise > 0.96 ? 0.38 : 0.02;
        break;
      }
      case "marble":
      case "pearlescent": {
        const wave = Math.sin(
          17 * x - 20 * y + Math.sin(x * 8 + y * 6) * 1.6 + Math.sin(y * 15) * 0.4,
        );
        light += 0.12 * wave + 0.06 * Math.sin(wave * 6 + x * 16);
        if (finish === "marble") light *= 0.68 + 0.38 * wave;
        else shine += 0.08 * (1 + wave);
        break;
      }
      case "fluorescent":
        light += 0.09;
        break;
      case "transparent":
        light += 0.08 * Math.sin(diagonal * 6);
        shine = 0.18 * band;
        break;
      case "matte":
        light = 1;
        shine = 0;
        break;
    }
    for (let c = 0; c < 3; c++) {
      const base =
        finish === "iridescent" ? 182 + 55 * Math.sin(diagonal * 6 + c * 2.094) : tint[c];
      const body = base * light * (1 - shine) + 255 * shine;
      const etched = pale ? tint[c] * 0.4 : frost[c];
      bytes[i + c] = Math.max(0, Math.min(255, Math.round(body + (etched - body) * inkAmount)));
    }
    bytes[i + 3] = alpha;
  }
  const image = await sharp(bytes, { raw: { width, height, channels: 4 } })
    .webp({ quality: 91, alphaQuality: 97 })
    .toBuffer();
  return { image, shaped };
}
