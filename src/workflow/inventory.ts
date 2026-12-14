import { purchaseSchema, type Purchase } from "../lib/receipt.ts";
import { createHash } from "node:crypto";

import { badgeStock, badgeStockChanges, badgeStockPublications } from "../server/db/index.ts";
import type { Db } from "../server/db/index.ts";
import { DISCORD_GUILD_ID } from "../server/platform.ts";
import { and, asc, count, desc, eq, or, like } from "drizzle-orm";

import { includesMaterial, reviewMaterials, stockPlanSchema } from "./contracts.ts";
import type { BadgeMaterial, CuttingSheet, Review, SheetBatch, StockPlan } from "./contracts.ts";
import { resolveSheets, sheetKey, sheetLabel } from "./sheets.ts";
import {
  stockChangeSchema,
  stockItemSchema,
  stockLabel,
  matchesStock,
  stockSelectionSchema,
} from "./inventory-contracts.ts";
import type {
  InventoryRequest,
  InventoryResponse,
  StockItem,
  StockSpec,
  StockSelection,
} from "./inventory-contracts.ts";
import { ACRYLIC_MATERIALS, materialDescription } from "../lib/materials.ts";

const PAGE_SIZE = 10;
type Mutation = Extract<InventoryRequest["action"], { kind: "add" | "use" | "set" }>;

export class InventoryError extends Error {}

function canonicalSpec(spec: StockSpec): StockSpec {
  return {
    materialId: spec.materialId,
    widthIn: Math.min(spec.widthIn, spec.heightIn),
    heightIn: Math.max(spec.widthIn, spec.heightIn),
    thicknessMm: spec.thicknessMm,
  };
}

function itemId(spec: StockSpec): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalSpec(spec)))
    .digest("hex")
    .slice(0, 24);
}

async function reservedCounts(db: Pick<Db, "select">): Promise<Map<string, number>> {
  const pending = await db
    .select()
    .from(badgeStockPublications)
    .where(eq(badgeStockPublications.state, "reserved"));
  const counts = new Map<string, number>();
  for (const publication of pending)
    for (const sheet of stockPlanSchema.parse(JSON.parse(publication.plan)))
      counts.set(sheet.itemId, (counts.get(sheet.itemId) ?? 0) + sheet.quantity);
  return counts;
}

function publicationKey(review: Review): string {
  return review.stockReceipt ?? `${review.id}:${review.generation}`;
}

function coveredBy(plan: StockPlan, allocated: StockPlan): boolean {
  return plan.every((sheet) =>
    allocated.some((item) => item.itemId === sheet.itemId && item.quantity >= sheet.quantity),
  );
}

class BadgeInventory {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async overview() {
    const records = await this.db
      .select()
      .from(badgeStock)
      .orderBy(asc(badgeStock.materialId), asc(badgeStock.widthIn));
    const changes = await this.db
      .select()
      .from(badgeStockChanges)
      .orderBy(desc(badgeStockChanges.createdAt), desc(badgeStockChanges.id))
      .limit(100);
    return { items: await this.withReservations(records), changes };
  }

  async acrylic(batch: SheetBatch = []): Promise<StockItem[]> {
    const records = await this.db
      .select()
      .from(badgeStock)
      .orderBy(asc(badgeStock.materialId), asc(badgeStock.widthIn), asc(badgeStock.heightIn));
    const selected = new Set(batch.map(sheetKey));
    return (await this.withReservations(records)).filter(
      (item) =>
        ACRYLIC_MATERIALS.some((material) => material.id === item.materialId) &&
        (item.quantity > item.reserved || selected.has(sheetKey({ ...item, material: item }))),
    );
  }

  private async withReservations(records: StockItem[] | (typeof badgeStock.$inferSelect)[]) {
    const reserved = await reservedCounts(this.db);
    return records.map((entry) =>
      stockItemSchema.parse({ ...entry, reserved: reserved.get(entry.id) ?? 0 }),
    );
  }

  async selectSheets(
    selection: StockSelection,
  ): Promise<{ materials: BadgeMaterial[]; sheetBatch: SheetBatch }> {
    const stock = await this.acrylic();
    const materials: BadgeMaterial[] = [];
    const sheetBatch = stockSelectionSchema.parse(selection).map(({ itemId, quantity }) => {
      const item = stock.find((candidate) => candidate.id === itemId);
      if (!item || quantity > item.quantity - item.reserved)
        throw new InventoryError(
          "Those sheets are no longer available. Reopen Choose acrylic to see current stock.",
        );
      const material = { materialId: item.materialId, thicknessMm: item.thicknessMm };
      if (!includesMaterial(materials, material)) materials.push(material);
      return { material, widthIn: item.widthIn, heightIn: item.heightIn, quantity };
    });
    return { materials, sheetBatch };
  }

  async sheets(materials: BadgeMaterial[]): Promise<StockItem[]> {
    const records = await this.db
      .select()
      .from(badgeStock)
      .orderBy(asc(badgeStock.materialId), asc(badgeStock.widthIn), asc(badgeStock.heightIn));
    return (await this.withReservations(records)).filter(
      (item) => includesMaterial(materials, item) && item.materialId !== "stamp-rubber",
    );
  }

  async defaultBatch(materials: BadgeMaterial[]): Promise<SheetBatch | undefined> {
    const stock = (await this.sheets(materials)).filter((item) => item.quantity > item.reserved);
    // Include each selected color before adding a second size of a single color.
    const chosen = materials.flatMap((material) => {
      const item = stock.find((entry) => includesMaterial([material], entry));
      return item ? [item] : [];
    });
    if (chosen.length !== materials.length) return undefined;
    if (materials.length === 1 && stock[1]) chosen.push(stock[1]);
    const selected = chosen.map((item) => ({
      widthIn: item.widthIn,
      heightIn: item.heightIn,
      material: { materialId: item.materialId, thicknessMm: item.thicknessMm },
      quantity: 1,
    }));
    const first = selected[0];
    if (selected.length === 1 && first && stock[0] && stock[0].quantity - stock[0].reserved >= 2)
      first.quantity = 2;
    return selected.length ? selected : undefined;
  }

  private async allocation(review?: Review): Promise<StockPlan> {
    if (!review?.stockReceipt) return [];
    if (!review.stockReceipt.startsWith(`${review.id}:`))
      throw new InventoryError("The material receipt belongs to another batch.");
    const [receipt] = await this.db
      .select()
      .from(badgeStockPublications)
      .where(eq(badgeStockPublications.id, review.stockReceipt));
    if (!receipt || receipt.state !== "consumed")
      throw new InventoryError("The published batch has no completed material receipt.");
    return stockPlanSchema.parse(JSON.parse(receipt.plan));
  }

  async plan(
    materials: BadgeMaterial[],
    usedSheets: CuttingSheet[],
    review?: Review,
  ): Promise<StockPlan> {
    const batch = resolveSheets(
      usedSheets.map((sheet) => ({ ...sheet, quantity: 1 })),
      materials,
    );
    const stock = await this.sheets(materials);
    const allocated = await this.allocation(review);
    return stockPlanSchema.parse(
      batch.map((sheet) => {
        const item = stock.find(
          (candidate) => sheetKey({ ...candidate, material: candidate }) === sheetKey(sheet),
        );
        const credit = allocated.find((entry) => entry.itemId === item?.id)?.quantity ?? 0;
        if (
          !item ||
          item.quantity - item.reserved + credit < sheet.quantity ||
          (review?.stockReceipt && credit < sheet.quantity)
        )
          throw new InventoryError(
            `The selected sheets are no longer available: ${sheet.quantity} × ${sheetLabel(sheet)} in, ${sheet.material ? materialDescription(sheet.material) : "acrylic"}. Change the sheets, or ask an organizer to update inventory.`,
          );
        return {
          itemId: item.id,
          materialId: item.materialId,
          label: stockLabel(item),
          widthIn: item.widthIn,
          heightIn: item.heightIn,
          thicknessMm: item.thicknessMm,
          quantity: sheet.quantity,
        };
      }),
    );
  }

  async reserve(review: Review): Promise<void> {
    if (
      !reviewMaterials(review).length ||
      !review.stockPlan?.every((sheet) => includesMaterial(reviewMaterials(review), sheet))
    )
      throw new InventoryError("Check the material inventory and arrange the badges again.");
    const plan = stockPlanSchema.parse(review.stockPlan),
      id = publicationKey(review);
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(badgeStockPublications)
        .where(eq(badgeStockPublications.id, id));
      if (existing) {
        if (
          existing.state === "consumed" &&
          review.stockReceipt &&
          coveredBy(plan, stockPlanSchema.parse(JSON.parse(existing.plan)))
        )
          return;
        if (existing.plan !== JSON.stringify(plan))
          throw new InventoryError("This publication already has different sheets reserved.");
        return;
      }
      const held = await reservedCounts(tx);
      for (const sheet of plan) {
        const [item] = await tx.select().from(badgeStock).where(eq(badgeStock.id, sheet.itemId));
        if (!item || item.quantity - (held.get(item.id) ?? 0) < sheet.quantity)
          throw new InventoryError(
            "The selected sheets are no longer available. Ask an organizer to update inventory, then try again.",
          );
      }
      await tx
        .insert(badgeStockPublications)
        .values({ id, plan: JSON.stringify(plan), state: "reserved", createdAt: Date.now() });
    });
  }

  async consume(review: Review): Promise<void> {
    const publication = review.publication;
    if (!publication) throw new InventoryError("Save the badge files before deducting material.");
    const id = publicationKey(review);
    await this.db.transaction(async (tx) => {
      const [reservation] = await tx
        .select()
        .from(badgeStockPublications)
        .where(eq(badgeStockPublications.id, id));
      if (!reservation) throw new InventoryError("Reserve the cutting sheets before publishing.");
      if (reservation.state === "consumed") {
        if (review.stockReceipt) {
          if (
            !review.stockPlan ||
            !coveredBy(review.stockPlan, stockPlanSchema.parse(JSON.parse(reservation.plan)))
          )
            throw new InventoryError("The revision exceeds the sheets allocated to this batch.");
          await tx
            .update(badgeStockPublications)
            .set({ commit: publication.commit })
            .where(eq(badgeStockPublications.id, id));
          return;
        }
        if (reservation.commit !== publication.commit)
          throw new InventoryError("The saved files do not match this material receipt.");
        return;
      }
      const now = Date.now();
      for (const sheet of stockPlanSchema.parse(JSON.parse(reservation.plan))) {
        const [item] = await tx.select().from(badgeStock).where(eq(badgeStock.id, sheet.itemId));
        if (!item || item.quantity < sheet.quantity)
          throw new InventoryError("Check the reserved sheet count before continuing.");
        const after = item.quantity - sheet.quantity;
        await tx
          .update(badgeStock)
          .set({ quantity: after, updatedAt: now })
          .where(eq(badgeStock.id, item.id));
        await tx.insert(badgeStockChanges).values({
          id: `publish:${id}:${item.id}`,
          itemId: item.id,
          operation: "publish",
          before: item.quantity,
          after,
          actorId: review.author.id,
          username: review.author.username,
          note: `${review.event?.name ?? "Badge"}: published cutting sheets`,
          createdAt: now,
        });
      }
      await tx
        .update(badgeStockPublications)
        .set({ state: "consumed", commit: publication.commit })
        .where(eq(badgeStockPublications.id, id));
    });
  }

  /** Release only when the worker knows publication stopped before merging. */
  async release(review: Review): Promise<void> {
    await this.db
      .delete(badgeStockPublications)
      .where(
        and(
          eq(badgeStockPublications.id, publicationKey(review)),
          eq(badgeStockPublications.state, "reserved"),
        ),
      );
  }

  async execute(request: InventoryRequest): Promise<InventoryResponse> {
    if (request.guildId !== DISCORD_GUILD_ID)
      throw new InventoryError("Use this command in the Purdue Hackers server.");
    const { action } = request;
    if (action.kind === "list") return this.list(action.page);
    if (action.kind === "suggest") {
      const records = await this.db.select().from(badgeStock).orderBy(asc(badgeStock.materialId));
      return {
        items: (await this.withReservations(records))
          .filter((item) => matchesStock(stockLabel(item), action.query))
          .slice(0, 25),
      };
    }
    if (action.kind === "history") {
      const records = await this.db
        .select()
        .from(badgeStock)
        .where(eq(badgeStock.id, action.itemId));
      const changes = await this.db
        .select()
        .from(badgeStockChanges)
        .where(eq(badgeStockChanges.itemId, action.itemId))
        .orderBy(desc(badgeStockChanges.createdAt), desc(badgeStockChanges.id))
        .limit(10);
      return {
        items: await this.withReservations(records),
        changes: changes.map((row) => stockChangeSchema.parse(row)),
      };
    }
    if (!request.canManufacture)
      throw new InventoryError("Ask an organizer to update the material count.");
    return this.change(request, action);
  }

  private async list(requestedPage: number): Promise<InventoryResponse> {
    const [total] = await this.db.select({ value: count() }).from(badgeStock);
    const pageCount = Math.max(1, Math.ceil((total?.value ?? 0) / PAGE_SIZE));
    const currentPage = Math.min(requestedPage, pageCount);
    const records = await this.db
      .select()
      .from(badgeStock)
      .orderBy(
        asc(badgeStock.materialId),
        asc(badgeStock.widthIn),
        asc(badgeStock.heightIn),
        asc(badgeStock.id),
      )
      .limit(PAGE_SIZE)
      .offset((currentPage - 1) * PAGE_SIZE);
    return {
      items: await this.withReservations(records),
      page: currentPage,
      pages: pageCount,
    };
  }

  private async change(request: InventoryRequest, action: Mutation): Promise<InventoryResponse> {
    return this.db.transaction((tx) =>
      this.changeInTransaction(tx, request.actor, request.interactionId, action),
    );
  }

  async receive(purchase: Purchase, actor: InventoryRequest["actor"]) {
    const { items, digest, reference } = purchaseSchema.parse(purchase);
    const key = reference
      ? "receipt:" + createHash("sha256").update(reference).digest("hex")
      : "file:" + digest;
    // Both the file and its order identifier are unique, including a second
    // scan of the same document. Every line commits in the same transaction.
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: badgeStockChanges.id })
        .from(badgeStockChanges)
        .where(
          or(eq(badgeStockChanges.id, key + ":0"), like(badgeStockChanges.note, "% · " + digest)),
        )
        .limit(1);
      if (existing.length)
        throw new InventoryError("This receipt was already imported. Stock is unchanged.");
      const changes = [];
      for (const [index, line] of items.entries()) {
        const result = await this.changeInTransaction(tx, actor, key + ":" + index, {
          ...line,
          kind: "add",
          note: "Receipt " + (reference || digest.slice(0, 8)) + " · " + digest,
        });
        changes.push(...result.changes);
      }
      return { changes, items: [] };
    });
  }

  private async changeInTransaction(
    tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
    actor: InventoryRequest["actor"],
    interactionId: string,
    action: Mutation,
  ) {
    const [receipt] = await tx
      .select()
      .from(badgeStockChanges)
      .where(eq(badgeStockChanges.id, interactionId))
      .limit(1);
    if (receipt) {
      const [item] = await tx.select().from(badgeStock).where(eq(badgeStock.id, receipt.itemId));
      if (!item)
        throw new InventoryError("This material is unavailable. Run the inventory command again.");
      return {
        items: [stockItemSchema.parse({ ...item, quantity: receipt.after })],
        changes: [stockChangeSchema.parse(receipt)],
      };
    }
    const id = action.kind === "add" ? itemId(action) : action.itemId;
    const now = Date.now();
    if (action.kind === "add")
      await tx
        .insert(badgeStock)
        .values({ id, ...canonicalSpec(action), quantity: 0, updatedAt: now })
        .onConflictDoNothing();
    const [item] = await tx.select().from(badgeStock).where(eq(badgeStock.id, id));
    if (!item) throw new InventoryError("Choose a material from the inventory suggestions.");
    const after =
      action.kind === "set"
        ? action.quantity
        : item.quantity + (action.kind === "use" ? -action.quantity : action.quantity);
    if (after < 0)
      throw new InventoryError(
        `You have ${item.quantity} sheets of this material. Check the count before recording more use.`,
      );
    if (after > 10_000)
      throw new InventoryError("The count cannot exceed 10,000 sheets. Check the quantity.");
    const reserved = (await reservedCounts(tx)).get(id) ?? 0;
    if (after < reserved)
      throw new InventoryError(
        "These sheets are reserved for files being published. Retry that publication before changing this count.",
      );
    const [changed] = await tx
      .update(badgeStock)
      .set({ quantity: after, updatedAt: now })
      .where(and(eq(badgeStock.id, id), eq(badgeStock.quantity, item.quantity)))
      .returning();
    if (!changed)
      throw new InventoryError("Someone changed this count. Check inventory and try again.");
    const change = {
      id: interactionId,
      itemId: id,
      operation: action.kind,
      before: item.quantity,
      after,
      actorId: actor.id,
      username: actor.username,
      note: action.note,
      createdAt: now,
    };
    await tx.insert(badgeStockChanges).values(change);
    return {
      items: [stockItemSchema.parse({ ...changed, reserved })],
      changes: [stockChangeSchema.parse(change)],
    };
  }
}

export function createBadgeInventory(db: Db) {
  return new BadgeInventory(db);
}
