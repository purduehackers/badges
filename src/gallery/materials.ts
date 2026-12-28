import { ACRYLIC_MATERIALS } from "../lib/materials.ts";

export type Match = { id: string; source: string; thicknessMm?: number; artwork?: string };
export type Surface = {
  label: string;
  color: string;
  finish: string;
  engraving: string;
};
export const sources: Record<string, string> = {
  record: "Documented",
  photo: "Photo estimate",
  "cutting-sheet": "Cutting file",
};
const palette = new Map<string, Surface>();
function add(id: string, label: string, color: string, finish: string, engraving = "#ebf3f9") {
  palette.set(id, { label, color, finish, engraving });
}
for (const stock of ACRYLIC_MATERIALS) {
  add(
    stock.id,
    stock.type[0].toUpperCase() + stock.type.slice(1) + " " + stock.name.toLowerCase(),
    stock.color,
    stock.type,
    stock.engraveColor,
  );
}
// Historical finishes stay separate from the materials available in current inventory.
const historical: Record<string, string> = {
  "mirror-bronze": "#bd7644",
  "mirror-gold": "#f4bd21",
  "mirror-gray": "#797d89",
  "mirror-green": "#07a077",
  "mirror-magenta": "#ba1267",
  "mirror-orange": "#ed6915",
  "mirror-pink": "#dd5378",
  "mirror-red": "#ac1137",
  "mirror-rose-gold": "#ec997c",
  "mirror-silver": "#c2cada",
  "mirror-two-sided": "#a7b2c3",
  "glitter-phantom-black": "#211d2b",
  "glitter-blue": "#297ac9",
  "glitter-lime": "#b2cf32",
  "glitter-red-orange": "#d03320",
  "glitter-rose-gold": "#cc897b",
  "transparent-black": "#2e303a",
  "transparent-blue": "#1e6aba",
  "transparent-dark-red": "#781b2d",
  "transparent-orange": "#f36c11",
  "pearlescent-violet": "#7849ad",
  "pearlescent-copper": "#bf6043",
  "pearlescent-ocean-blue": "#264d8a",
  "opaque-brown": "#66382b",
  "opaque-teal": "#049387",
  "fluorescent-green": "#a9ef1c",
  "fluorescent-yellow": "#f6f31e",
  "fluorescent-yellow-green": "#adff27",
  "fluorescent-blue": "#2976e7",
  "fluorescent-orange": "#fc6419",
  "fluorescent-coral": "#fc5c50",
  "fluorescent-magenta": "#ff3964",
};
for (const [id, color] of Object.entries(historical)) {
  const [type, ...name] = id.split("-");
  const shade = name.join(" ");
  const label = type === "mirror" || type === "glitter" ? shade + " " + type : type + " " + shade;
  add(id, label[0].toUpperCase() + label.slice(1), color, type);
}
add("mirror-two-sided", "Two-sided mirror", "#a7b2c3", "mirror");
add("opaque-black", "Opaque black", "#212127", "opaque", "#c3c4ca");
add("glitter-black", "Black glitter", "#23252b", "glitter", "#abb0bc");
add("fluorescent-pink", "Fluorescent pink", "#cf145f", "fluorescent", "#ff97b8");
add("transparent-light-blue", "Transparent light blue", "#287cbb", "transparent", "#c9ebfa");
add("transparent-amber", "Transparent amber", "#b55010", "transparent", "#ffbc81");
add("clear", "Clear acrylic", "#8da5b0", "transparent", "#fcfeff");
add("transparent-radiant", "Radiant iridescent", "#aecfea", "iridescent", "#465568");
add("transparent-aura", "Aura iridescent", "#c9a0dc", "iridescent", "#634e72");
add("marbled-red-black", "Red and black marble", "#85142a", "marble");
add("neon-blue", "Neon blue", "#347ee4", "fluorescent");
add("pastel-tea-green", "Pastel tea green", "#b2e4d5", "opaque", "#447974");
add("light-green", "Light green", "#b1dd65", "acrylic", "#587720");
add("mint-green", "Mint green", "#27ceab", "acrylic");
add("pink", "Pink", "#eb98b1", "acrylic", "#973b61");
add("purple", "Purple", "#6b3290", "acrylic");
add("violet", "Violet", "#6453ac", "acrylic");
add("wood", "Wood", "#e2b479", "wood", "#613817");
add("metal", "Metal", "#b8afa8", "metal", "#332f31");
add("foamboard", "Foam board", "#f4f2ee", "matte", "#6a6764");
add("paper", "Stamp impression", "#edeae1", "matte", "#222225");
const unknown: Surface = {
  label: "Material unknown",
  color: "#c4c5cb",
  finish: "matte",
  engraving: "#303139",
};
export function surface(id?: string) {
  return id ? (palette.get(id) ?? unknown) : unknown;
}
export function materialLabel(m: Match) {
  const name = surface(m.id).label;
  return m.thicknessMm ? name + " · " + Number(m.thicknessMm.toFixed(3)) + " mm" : name;
}
export function applicable(materials: Match[], file: string) {
  return file === "stamp.svg" || file === "unclassified.svg"
    ? []
    : materials.filter((m) => !m.artwork || m.artwork === file);
}
