"use client";
import { useEffect, useState } from "react";
import type { BadgeEvent } from "@/workflow/contracts";
import { readResponse } from "@/lib/http";
import { continuePublication, receiptSchema, type Receipt } from "./publication";
import { Button } from "../ui/controls";
import { Checkbox } from "../ph/checkbox";
import { workshopSession, type WorkshopSession } from "./handoff";
export function Attendance({ event }: { event?: BadgeEvent }) {
  const [count, set] = useState<number>();
  useEffect(() => {
    set(undefined);
    if (!event) return;
    const ctrl = new AbortController();
    void fetch("/api/admin/attendance?event=" + event.id, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!ctrl.signal.aborted) set(data.rsvps);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [event]);
  return (
    <p className="help">
      {count === undefined
        ? "RSVP count unavailable."
        : count + " RSVPs · Walk-ins and no-shows are unknown."}{" "}
      Choose a minimum quantity.
    </p>
  );
}
async function command(input: unknown): Promise<Receipt> {
  const response = await fetch("/api/admin/publication", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return readResponse(response, receiptSchema);
}
export function Publish({
  event,
  input,
  layoutId,
  handoff,
  publication,
}: {
  event?: BadgeEvent;
  handoff?: { id: string; username: string; linked?: boolean };
} & (
  | { publication: Receipt; input?: never; layoutId?: never }
  | { publication?: never; input: unknown; layoutId: string }
)) {
  const [approve, check] = useState(false),
    [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  const [receipt, set] = useState(publication);
  const [session, login] = useState<WorkshopSession>();
  const key =
    !handoff?.linked && layoutId ? "badge-publication:" + event?.id + ":" + layoutId : undefined;
  const needsApproval = !receipt || receipt.step === "layout";
  useEffect(() => {
    let live = true;
    void workshopSession(handoff?.id)
      .then((access) => {
        if (!live) return;
        login(access);
        if (!access.canPublish || !key) return;
        const id = localStorage.getItem(key);
        if (id)
          void command({ kind: "advance", id })
            .then(set)
            .catch(() => warn("Sign in to check this publication."));
      })
      .catch(() => warn("Sign-in unavailable."));
    return () => {
      live = false;
    };
  }, [key, handoff?.id]);
  async function publish() {
    if (!session?.canPublish) return;
    setBusy(true);
    warn("");
    try {
      let status = await command(
        receipt
          ? continuePublication(receipt, approve)
          : { kind: "publish", layoutId, input, event, approve, handoff: handoff?.id },
      );
      if (key) localStorage.setItem(key, status.id);
      set(status);
      check(false);
      for (let i = 0; i < 8 && status.step === "publishing"; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 1250));
        status = await command({ kind: "advance", id: status.id });
        set(status);
      }
    } catch (cause) {
      warn(
        cause instanceof Error
          ? cause.message
          : "Publication interrupted. Check the batch before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!session?.canPublish) {
    if (error) return <p role="alert">{error}</p>;
    return session && handoff?.linked ? (
      <p className="help">
        Badgers can select Open for production on Wack’s /badge reply in the original Discord
        thread.
      </p>
    ) : null;
  }
  return (
    <section className="publication">
      <h2>
        {session.privatePublication ? "Publish privately on Wack Devver" : "Publish cutting files"}
      </h2>
      {receipt?.url ? (
        <p>
          Files ready ·{" "}
          <a href={receipt.url}>
            {session.privatePublication ? "Download private archive" : receipt.url}
          </a>
        </p>
      ) : !event ? (
        <p>
          Publishing needs a current Hack Night. You can download these files or continue to Ruby.
        </p>
      ) : (
        <>
          {receipt?.archive && !session.privatePublication && (
            <a href={receipt.archive}>View saved files on GitHub</a>
          )}
          {receipt?.failed && (
            <p role="alert">
              {receipt.retry
                ? "Publication paused. Retry the unfinished step."
                : "The event changed. Recheck the design."}
            </p>
          )}
          {receipt?.count && (
            <p>
              {receipt.count} badges{receipt.sizeIn && " at " + receipt.sizeIn + " in"}
            </p>
          )}
          {needsApproval && (
            <Checkbox checked={approve} onChange={(e) => check(e.target.checked)}>
              Credit {handoff?.username ?? session.username} as designer,{" "}
              {session.privatePublication
                ? `save ${event.name} in the private workshop and deduct preview stock only.`
                : `publish ${event.name}, create a phack.rs link and deduct the sheets used.`}
            </Checkbox>
          )}
          <div>
            <Button
              disabled={busy || (needsApproval && !approve) || (receipt?.failed && !receipt.retry)}
              onClick={() => void publish()}
            >
              {busy
                ? "Saving…"
                : receipt?.retry
                  ? "Retry failed step"
                  : receipt?.step === "layout"
                    ? "Resume publication"
                    : receipt
                      ? "Check publication"
                      : "Publish cutting files"}
            </Button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
