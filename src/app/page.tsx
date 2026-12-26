"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import { UploadPanel } from "@/components/upload-panel";
import { MaterialPicker } from "@/components/material-picker";
import { DEFAULT_MATERIAL_ID, getMaterial, type AcrylicMaterial } from "@/lib/materials";

const BadgeScene = dynamic(() => import("@/components/badge-scene").then((m) => m.BadgeScene), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-neutral-500">
      Loading 3D viewer…
    </div>
  ),
});

function HomeContent() {
  const searchParams = useSearchParams();
  const [svgUrl, setSvgUrl] = useState<string | null>(searchParams.get("badge") ?? "/badge.svg");
  const [material, setMaterial] = useState<AcrylicMaterial>(() => getMaterial(DEFAULT_MATERIAL_ID));

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex shrink-0 flex-col border-b border-neutral-800 lg:h-full lg:w-[400px] lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div className="h-72 min-h-72 lg:flex-1">
          <UploadPanel svgUrl={svgUrl} onSvgChange={setSvgUrl} />
        </div>
        <div className="shrink-0 border-t border-neutral-800 px-6 py-4">
          <MaterialPicker selected={material} onSelect={setMaterial} />
        </div>
      </div>
      <div className="h-[50svh] min-h-72 lg:h-auto lg:min-h-0 lg:flex-1">
        {svgUrl ? (
          <BadgeScene svgUrl={svgUrl} material={material} />
        ) : (
          <div className="flex h-full items-center justify-center text-neutral-500">
            Upload an SVG to preview in 3D
          </div>
        )}
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-neutral-800 px-6 py-3">
        <h1 className="font-medium">Purdue Hackers Badge Renderer</h1>
        <nav aria-label="Badge resources" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-300">
          <Link className="underline" href="/how-to-design-a-badge">Design guide and SVGs</Link>
          <a className="underline" href="https://blog.purduehackers.com/posts/the-best-badge">How we make badges</a>
        </nav>
      </header>
      <Suspense
        fallback={
          <div className="max-w-lg p-6 text-neutral-300">
            Upload an SVG to preview a laser-cut badge in 2D and 3D. Try different acrylic materials before cutting.
            <noscript> Enable JavaScript to use the renderer.</noscript>
          </div>
        }
      >
        <HomeContent />
      </Suspense>
    </main>
  );
}
