"use client";
import { useEffect, useState } from "react";
import { z } from "zod";
import { readResponse } from "@/lib/http";
import { digestSchema } from "@/workflow/contracts";
import { Button } from "../ui/controls";

const sessionSchema = z.object({
  configured: z.boolean().optional(),
  username: z.string().optional(),
  organizer: z.boolean().optional(),
  canPublish: z.boolean().optional(),
  privatePublication: z.boolean().optional(),
});
export type WorkshopSession = z.output<typeof sessionSchema>;

export async function workshopSession(handoff?: string) {
  const query = handoff ? "?handoff=" + digestSchema.parse(handoff) : "";
  const response = await fetch("/api/admin/session" + query, { cache: "no-store" });
  return readResponse(response, sessionSchema);
}

export async function handoffRequest<T>(body: unknown, schema: z.ZodType<T>) {
  const response = await fetch("/api/admin/handoff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return readResponse(response, schema);
}

export function saveHandoff(input: unknown, draft?: { id: string; version: number }) {
  return handoffRequest({ kind: "save", input, draft }, z.object({ id: digestSchema }));
}

export function HandoffLink({ id }: { id: string }) {
  return (
    <input
      aria-label="Workshop handoff link"
      className="handoff-url"
      readOnly
      value={location.origin + "/admin#handoff=" + id}
      onFocus={(e) => e.target.select()}
    />
  );
}
export function ShareDesign({ input }: { input: unknown }) {
  const stateKey = JSON.stringify(input);
  const [user, setUser] = useState("");
  const [link, setLink] = useState("");
  const [error, warn] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void workshopSession()
      .then((session) => {
        if (session.canPublish && session.username) setUser(session.username);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    setLink("");
    warn("");
  }, [stateKey]);
  if (!user) return null;
  return (
    <div className="publication">
      <h2>Hand off to an organizer</h2>
      <p>
        Save the confirmed SVGs, event and sheet choices with {user} as designer. The organizer can
        choose a quantity and publish after review.
      </p>
      {link ? (
        <HandoffLink id={link} />
      ) : (
        <Button
          disabled={busy}
          variant="outline"
          onClick={async () => {
            setBusy(true);
            try {
              const { id } = await saveHandoff(input);
              setLink(id);
            } catch (e) {
              warn(e instanceof Error ? e.message : "Unable to create link.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Saving…" : "Create handoff link"}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
