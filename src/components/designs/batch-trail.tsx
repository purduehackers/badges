"use client";
import { Icon } from "@/components/ph/icon";
import Link from "next/link";
import { useEffect, useState } from "react";
import { designDraft } from "@/lib/browser-store";
import type { StockItem } from "@/workflow/inventory-contracts";

export const practiceKey = "badge-stock-practice-1";
export function practiceSheets(): StockItem[] {
  try {
    const data = JSON.parse(localStorage.getItem(practiceKey) || "null");
    return (data?.items ?? []).filter(
      (s: StockItem) => s.materialId !== "stamp-rubber" && s.quantity > 0,
    );
  } catch {
    return [];
  }
}
export const steps = ["Artwork", "Proof", "Layout", "Files", "Trotec Ruby", "Queue"];
export function BatchTrail({ step }: { step: number }) {
  return (
    <ol className="kb-steps batch-trail" aria-label="Badge workflow">
      {steps.map((title, i) => (
        <li key={title} aria-current={i === step ? "step" : undefined} data-complete={i < step}>
          <span>{i < step ? <Icon name="check" /> : i + 1}</span>
          {title}
        </li>
      ))}
    </ol>
  );
}
type Resume = {
  version: string;
  date: string;
  phase: string;
  files: { badge?: { name: string } };
  discord?: unknown;
  handoff?: unknown;
};
export function BackToDraft() {
  const [draft, set] = useState<Resume>();
  useEffect(() => {
    void designDraft<Resume>()
      .then(set)
      .catch(() => {});
  }, []);
  if (draft?.discord || draft?.handoff || (!draft?.version && !draft?.files.badge)) return null;
  const index = ["upload", "review", "manufacture", "ready"].indexOf(draft.phase);
  return (
    <Link href="/admin" className="draft-return">
      <Icon name="arrow-left" />
      <strong>Return to {draft.version ? "Hack Night " + draft.version : "draft"}</strong>
      <span>
        {steps[index]} · {draft.files.badge?.name || draft.date}
      </span>
    </Link>
  );
}
export function batchDate(date: string) {
  return /^\d{4}-\d\d-\d\d$/.test(date)
    ? new Date(date + "T12:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
}
