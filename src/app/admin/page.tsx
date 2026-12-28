import type { Metadata } from "next";
import DesignWorkflow from "@/components/designs/design-workflow";
import { redirect } from "next/navigation";
export const metadata: Metadata = {
  title: "Badge admin",
  robots: { index: false, follow: false },
  alternates: null,
  openGraph: null,
  referrer: "no-referrer",
};
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string }>;
}) {
  if ((await searchParams).batch === "prepared") redirect("/admin/produce?batch=prepared");
  return <DesignWorkflow />;
}
