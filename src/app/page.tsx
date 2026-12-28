import type { Metadata } from "next";
import { Suspense } from "react";
import { Collection } from "@/gallery/collection";
import ViewerLink from "@/components/viewer-link";
import { newArtwork } from "@/server/new-artwork";

const description =
  "Explore the Hack Night badge collection, designers, stamps and original files.";
export const metadata: Metadata = {
  description,
  alternates: { canonical: "/" },
  openGraph: {
    title: "Badges · Purdue Hackers",
    description,
    url: "/",
    type: "website",
    siteName: "Purdue Hackers",
  },
};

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
