import { test, expect } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as stock from "../server/db/badge-inventory.ts";
import * as reviews from "../server/db/badge-reviews.ts";
import { readReceipt, purchaseSchema } from "../lib/receipt.ts";
import { createBadgeInventory } from "./inventory.ts";

const invoice =
  'Order #PH-3071\nQty 4 Opaque Red Acrylic 12 x 12 in 1/8" $18.40\nTransparent Light Blue Acrylic Sheet\n12" × 24" · 3 mm · Qty: 2\nDelivery $11.50\nTax $1.10';
test("read dimensions, counts and finish across wrapped lines", () => {
  const r = readReceipt(invoice);
  expect(r.uncertain).toBe(false);
  expect(r.reference).toBe("PH-3071");
  expect(r.items.map((l) => l.item)).toEqual([
    { materialId: "opaque-red", quantity: 4, widthIn: 12, heightIn: 12, thicknessMm: 3.175 },
    {
      materialId: "transparent-light-blue",
      quantity: 2,
      widthIn: 12,
      heightIn: 24,
      thicknessMm: 3,
    },
  ]);
  const mm = readReceipt("Invoice #12345\nQty 3 Stamp rubber 304.8mm x 304.8mm 2.3mm");
  expect(mm.items[0].item.widthIn).toBe(12);
  expect(mm.uncertain).toBe(false);
});
test("do not automatically receive incomplete or ambiguous orders", () => {
  for (const s of [
    invoice.replace("Opaque ", ""),
    invoice.replace("Qty 4", ""),
    invoice.replace("Order", "Refund"),
    invoice.replace("1/8", "pack of 5"),
    invoice.replace("PH-3071", ""),
    invoice.replace("Qty 4", "Qty -4"),
    invoice.replace("Qty 4", "Qty 1200"),
    invoice.replace("Qty 4", "Quantity -4"),
    invoice.replace("Qty 4", "4"),
    invoice.replace("Qty 4", "Qty 4 Qty 5"),
    invoice.replace("Qty 4", "3 sheets Qty 4"),
    "Qty 4 Sheets of Willow\n" + invoice,
    "Shipping $1.25",
  ]) {
    expect(readReceipt(s).uncertain).toBe(true);
  }
});
test("receipt lines commit together and a repeated order or file cannot increment counts twice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stock-"));
  const client = createClient({ url: "file:" + dir + "/stock.db" });
  try {
    for (const f of [...new Bun.Glob("*.sql").scanSync("migrations")].sort())
      await client.executeMultiple(await Bun.file("migrations/" + f).text());
    const inv = createBadgeInventory(drizzle(client, { schema: { ...reviews, ...stock } }));
    const r = readReceipt(invoice);
    const actor = { id: "89849998585376768", username: "tester" };
    const p = purchaseSchema.parse({
      digest: "a".repeat(64),
      reference: r.reference,
      items: r.items.map((v) => v.item),
    });
    await inv.receive(p, actor);
    for (const duplicate of [p, { ...p, reference: "CHANGED" }, { ...p, digest: "b".repeat(64) }])
      await expect(inv.receive(duplicate, actor)).rejects.toThrow("already");
    await expect(
      inv.receive(
        {
          ...p,
          reference: "B-832",
          digest: "c".repeat(64),
          items: [p.items[0], { ...p.items[1], quantity: 10000 }],
        },
        actor,
      ),
    ).rejects.toThrow("10,000");
    const result = await inv.overview();
    expect(result.items.map((i) => i.quantity)).toEqual([4, 2]);
    expect(result.changes).toHaveLength(2);
    expect(result.changes.every((c) => c.username === actor.username)).toBe(true);
  } finally {
    client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
