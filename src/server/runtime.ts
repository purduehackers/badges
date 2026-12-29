import { createBadgeService } from "../workflow/service.ts";
import { createBadgeStore } from "../workflow/store.ts";
import { createWorker } from "../workflow/worker.ts";
import { renderDesigns } from "../renderer/render.ts";
import { createBadgeInventory } from "../workflow/inventory.ts";
import { stockMaterial } from "../lib/materials.ts";
import { getDb } from "./db/index.ts";
import { cms } from "./cms.ts";
import { createPublisher } from "./publisher.ts";
import { privatePublication } from "./devver.ts";
import { createPreviewPublisher } from "./preview-publisher.ts";

export function runtime() {
  const store = createBadgeStore(getDb());
  const inventory = createBadgeInventory(getDb());
  return {
    store,
    inventory,
    service: createBadgeService(store, cms, inventory),
    worker: createWorker(
      store,
      cms,
      privatePublication() ? createPreviewPublisher(store) : createPublisher(store),
      async (svg, stampSvg, selection) => {
        const material = stockMaterial(selection.materialId);
        if (!material || material.id === "stamp-rubber")
          throw new Error("Choose an acrylic material.");
        return renderDesigns({ svg, stampSvg, material, thicknessMm: selection.thicknessMm });
      },
      inventory,
    ),
  };
}
