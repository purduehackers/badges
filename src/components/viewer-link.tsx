"use client";
import { useSearchParams } from "next/navigation";
import BadgeViewer from "./badge-viewer";
/** Preserve existing shared viewer URLs on the gallery homepage. */
export default function ViewerLink({ children }: { children: React.ReactNode }) {
  return useSearchParams().has("badge") ? <BadgeViewer /> : children;
}
