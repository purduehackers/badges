import { z } from "zod";
import { STOCK_MATERIALS } from "./materials.ts";
import { stockSpecSchema } from "../workflow/inventory-contracts.ts";

export const receivedItem = stockSpecSchema.extend({ quantity: z.int().min(1).max(10000) });
export type Received = z.infer<typeof receivedItem>;
export const purchaseSchema = z.strictObject({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  items: z.array(receivedItem).min(1).max(60),
  reference: z
    .string()
    .max(72)
    .regex(/^[A-Z0-9._-]*$/),
});
export type Purchase = z.infer<typeof purchaseSchema>;
export type Reading = { raw: string; item: Received; uncertain: boolean };
const words = (s: string) =>
  " " +
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim() +
  " ";
function material(raw: string) {
  const s = words(raw.replace(/grey/gi, "gray").replace(/iridescent radiant/gi, "radiant"));
  if (s.includes(" rubber ") && s.includes(" stamp ")) return "stamp-rubber";
  const matches = STOCK_MATERIALS.filter(
    (m) => m.id !== "stamp-rubber" && s.includes(words(m.name)),
  );
  const specific = matches.filter(
    (m) =>
      !matches.some(
        (other) =>
          other !== m && words(other.name).includes(words(m.name)) && other.name !== m.name,
      ),
  );
  const types = ["opaque", "transparent", "translucent", "pearlescent"].filter((t) =>
    s.includes(" " + t + " "),
  );
  if (types.length > 1) return "";
  const candidates = types.length ? specific.filter((m) => m.type === types[0]) : specific;
  return candidates.length === 1 ? candidates[0].id : "";
}
const num = (s: string) => Number(s || "0");
const rounded = (n: number) => Number(n.toFixed(3));
function parseItem(raw: string): Reading {
  const line = raw
    .toLowerCase()
    .replaceAll("⅛", "1/8")
    .replaceAll("¼", "1/4")
    .replaceAll("⅜", "3/8")
    .replaceAll("½", "1/2")
    .replace(/[”″“]/g, '"')
    .replace(/\s+by\s+|×/g, "x")
    .replace(/(\d)\s*\/\s*(\d)/g, "$1/$2");
  const measure =
    /(\d+(?:\.\d+)?)\s*("|inches|inch|in\b|mm|cm)?\s*x\s*(\d+(?:\.\d+)?)\s*("|inches|inch|in\b|mm|cm)?/i;
  const size = measure.exec(line);
  const rest = line.replace(measure, " ");
  const scale = (u?: string) => (u === "mm" ? 1 / 25.4 : u === "cm" ? 1 / 2.54 : 1);
  const w = rounded(num(size?.[1] || "") * scale(size?.[2] || size?.[4]));
  const h = rounded(num(size?.[3] || "") * scale(size?.[4] || size?.[2]));
  const t = rest.match(/(?:^|[^\d.])(\d*\.?\d+)(?:\/(\d+))?\s*(mm|cm|["]|inches|inch|in\b)/i);
  const thickness = t
    ? rounded((Number(t[1]) / Number(t[2] || 1)) * (t[3] === "mm" ? 1 : t[3] === "cm" ? 10 : 25.4))
    : 0;
  // A bare number at the start may be an invoice line number. Suggest
  // that value in review, but require a quantity marker for automatic entry.
  const counts = [
    ...rest.matchAll(
      /\b(?:qty|quantity|count)\b\s*[.:=#]?\s*(\d+)\b(?!\.\d)|(?:^|\s)(\d+)\s*(?:sheets?\b|pcs\b|units?\b|x(?:\s|$))|(?:^|\s)x\s*(\d+)\s*(?:\$|$)/g,
    ),
  ];
  const qty = counts[0]?.slice(1).find(Boolean) ?? rest.match(/^\s*(\d+)\s+(?=[a-z])/i)?.[1];
  const item = {
    materialId: material(raw),
    widthIn: w,
    heightIn: h,
    thicknessMm: thickness,
    quantity: num(qty || ""),
  };
  return {
    raw,
    item,
    uncertain:
      !receivedItem.safeParse(item).success ||
      !size ||
      counts.length !== 1 ||
      (!size[2] && !size[4] && (w > 48 || h > 48)) ||
      /(?:quantity|qty|count)\b\s*[.:=#]?\s*-/i.test(line) ||
      (line.match(/\b(?:qty|quantity|count)\b/g)?.length ?? 0) > 1 ||
      !!rest.match(measure) ||
      /\b(pack|bundle|case|return|refund|discount|credit|backorder|cancelled|canceled|sample|ft|feet|roll)\b|\d'|- *\d+\s*(?:x|sheets)|\bqty\s*[:=]?\s*-/i.test(
        line,
      ) ||
      item.quantity > 50 ||
      !/\b(?:acrylic|rubber|plexiglass|perspex|acryl)\b/.test(line),
  };
}
export function readReceipt(text: string) {
  if (text.length > 250000) throw Error("Choose a shorter receipt.");
  const lines = text
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/[,;\t]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  const reference = (
    text.match(
      /\b(?:invoice|order|receipt)\s*(?:(?:no|number|id)\.?)?\s*[:#-]*\s*((?=[\w.-]*\d)[a-z0-9_-]{3,40})\b/i,
    )?.[1] || ""
  ).toUpperCase();
  const groups: string[] = [];
  let unmatched = false;
  for (const l of lines) {
    if (
      /^(?:sub\s*total|total|tax|sales tax|shipping|delivery|freight|payment|amount due|balance|handling)\b/i.test(
        l,
      )
    )
      continue;
    if (
      /\b(?:acrylic|rubber|plexiglass|perspex|acryl)\b/i.test(l) ||
      (/\d\s*[x×]\s*\d/.test(l) && material(l))
    )
      groups.push(l);
    else if (
      groups.length &&
      /(?:\bqty|\bquantity|[\d.]\s*mm|\d\s*["″]?\s*[x×]\s*\d|^\s*[x×]\s*\d+)/i.test(l)
    )
      groups[groups.length - 1] += " " + l;
    else if (/\b(?:qty|quantity|sheets?|panels?)\b.*\d|\d\s*["″]?\s*[x×]\s*\d/i.test(l))
      unmatched = true;
  }
  if (groups.length > 60) throw Error("Import up to 60 lines at a time.");
  const items = groups.map(parseItem);
  const uncertain =
    unmatched ||
    items.length === 0 ||
    items.some((x) => x.uncertain) ||
    !reference ||
    /\b(?:refund|return|credit memo|estimate|quote|cancellation|void|cancelled|canceled|backorder)\b/i.test(
      text,
    );
  return { reference, items, uncertain };
}
export async function fingerprint(file: File) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
