"use client";
import { useEffect, useState } from "react";
import type { BadgeEvent } from "@/workflow/contracts";
import { Button } from "../ui/controls";
import { Checkbox } from "../ph/checkbox";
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
type Receipt = {
  id: string;
  step: string;
  url?: string;
  archive?: string;
  failed: boolean;
  retry: boolean;
};
async function command(input: unknown): Promise<Receipt> {
  const response = await fetch("/api/admin/publication", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Publication could not continue.");
  return data;
}
export function Publish({
  event,
  input,
  layoutId,
  handoff,
}: {
  event?: BadgeEvent;
  input: unknown;
  layoutId: string;
  handoff?: { id: string; username: string };
}) {
  const [approve, check] = useState(false),
    [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  const [receipt, set] = useState<Receipt>();
  const [session, login] = useState<{
    configured: boolean;
    canPublish?: boolean;
    username?: string;
  }>();
  const key = "badge-publication:" + event?.id + ":" + layoutId;
  useEffect(() => {
    void fetch("/api/admin/session")
      .then((r) => r.json())
      .then(login)
      .catch(() => warn("Sign-in unavailable."));
    const id = localStorage.getItem(key);
    if (id)
      void command({ kind: "advance", id })
        .then(set)
        .catch(() => warn("Sign in to check this publication."));
  }, [key]);
  async function publish() {
    setBusy(true);
    warn("");
    try {
      let status = await command(
        receipt
          ? { kind: receipt.retry ? "retry" : "advance", id: receipt.id }
          : { kind: "publish", layoutId, input, event, approve, handoff: handoff?.id },
      );
      localStorage.setItem(key, status.id);
      set(status);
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
  return (
    <section className="publication">
      <h2>Publish cutting files</h2>
      {receipt?.url ? (
        <p>
          Files ready · <a href={receipt.url}>{receipt.url}</a>
        </p>
      ) : !event ? (
        <p>
          Publishing needs a current Hack Night. You can download these files or continue to Ruby.
        </p>
      ) : !session?.configured ? (
        <p>Discord sign-in is not configured. You can download cutting files locally.</p>
      ) : !session.canPublish ? (
        <p>Sign in as a Badger or organizer to publish.</p>
      ) : (
        <>
          {receipt?.archive && <a href={receipt.archive}>View saved files on GitHub</a>}
          {receipt?.failed && (
            <p role="alert">
              {receipt.retry
                ? "Publication paused. Retry the unfinished step."
                : "The event changed. Recheck the design."}
            </p>
          )}
          {!receipt && (
            <Checkbox checked={approve} onChange={(e) => check(e.target.checked)}>
              Credit {handoff?.username ?? session.username} as designer, publish {event.name},
              create a phack.rs link and deduct the sheets used.
            </Checkbox>
          )}
          <div>
            <Button
              disabled={busy || (!receipt && !approve) || (receipt?.failed && !receipt.retry)}
              onClick={() => void publish()}
            >
              {busy
                ? "Saving…"
                : receipt?.retry
                  ? "Retry failed step"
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
