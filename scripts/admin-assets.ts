import { mkdir, copyFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const root = "public/receipt-reader";
await mkdir(root, { recursive: true });
for (const [path, dest] of [
  ["pdfjs-dist/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["tesseract.js-core/tesseract-core-lstm.wasm.js", "core.js"],
  ["@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "eng.traineddata.gz"],
  ["pdfjs-dist/LICENSE", "pdf-license.txt"],
  ["tesseract.js/LICENSE.md", "ocr-license.txt"],
])
  await copyFile("node_modules/" + path, root + "/" + dest);
// Install Kobra's free menu from its public registry. Use a bundled basic
// navigation fallback for offline development or an unexpected registry update.
const menu = "src/components/ui/kobra-navigation.tsx";
await mkdir("src/components/ui", { recursive: true });
try {
  const response = await fetch("https://kobra.systems/r/navigation-menu.json", {
    signal: AbortSignal.timeout(8000),
  });
  const item = (await response.json()) as { files: { content: string }[] };
  const source = item.files[0].content;
  if (
    createHash("sha256").update(source).digest("hex") !==
    "2d6dd6e0288fde065c90aa1a27c3b2aab5a83ccf593e39adfbc716584db05b0f"
  )
    throw Error("Check registry revision");
  await writeFile(
    menu,
    '"use client";\n' +
      source
        .replace(
          "import { IconPlaceholder } from '@/components/icon-placeholder'",
          "import { Icon } from '@/components/ph/icon'",
        )
        .replace(/<IconPlaceholder [^>]*\/>/, '<Icon name="angle-down"/>'),
  );
  console.log("Installed Kobra navigation");
} catch {
  await writeFile(
    menu,
    'export {NavigationMenu,NavigationMenuList,NavigationMenuItem,NavigationMenuLink} from "./navigation-fallback";\n',
  );
  console.warn("Installed local navigation fallback");
}
