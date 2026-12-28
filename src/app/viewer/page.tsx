import type { Metadata } from "next";
import { Suspense } from "react";
import BadgeViewer from "@/components/badge-viewer";

const title = "Badge Renderer | Purdue Hackers";
const description =
  "Preview a badge design in 2D and 3D. Upload an SVG, switch acrylic materials and see how your design will look before laser cutting.";
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/viewer" },
  openGraph: { title, description, url: "/viewer", type: "website", siteName: "Purdue Hackers" },
};

export default function ViewerPage() {
  return (
    <Suspense>
      <BadgeViewer />
    </Suspense>
  );
}
