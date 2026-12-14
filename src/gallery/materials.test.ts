import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { surface, applicable, type Match } from "./materials.ts";
import catalog from "./catalog.json";
test("every finish has a material and every available face has a texture for each of its finishes", () => {
  for (const entry of catalog.entries) {
    for (const match of entry.materials as Match[]) {
      expect(surface(match.id)).not.toBe(surface());
      if (match.artwork) expect(entry.assets.map((a) => a.name)).toContain(match.artwork);
    }
    for (const asset of entry.assets) {
      const matches = applicable(entry.materials, asset.name);
      expect(asset.alternates.length).toBe(Math.max(0, matches.length - 1));
      for (const img of asset.alternates) expect(existsSync("public" + img)).toBe(true);
    }
  }
});
test("keep alternate runs, paired files and uncut art distinct", () => {
  const find = (v: string) => catalog.entries.find((e) => e.version === v)!;
  expect(find("7.4").materials.map((m) => m.id)).toEqual([
    "transparent-light-blue",
    "transparent-amber",
  ]);
  expect(find("7.6").materials[0]).toMatchObject({ source: "photo", id: "glitter-blue" });
  expect(applicable(find("4.3").materials, "variants/badge-2.svg")[0].id).toBe("transparent-red");
  expect(applicable(find("5.5").materials, "stamp.svg")).toEqual([]);
  expect(find("7.11").materials).toEqual([]);
});
