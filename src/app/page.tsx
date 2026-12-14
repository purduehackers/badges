import { Suspense } from "react";
import { Collection } from "@/gallery/collection";
import ViewerLink from "@/components/viewer-link";
import { newArtwork } from "@/server/new-artwork";
export const revalidate = 300;
export default async function Home() {
  const additions = await newArtwork();
  return (
    <Suspense>
      <ViewerLink>
        <Collection additions={additions} />
      </ViewerLink>
    </Suspense>
  );
}
