"use client";
import { useEffect, useState } from "react";
import { Button } from "../ui/controls";

export async function handoffRequest(body: unknown) {
  const response = await fetch("/api/admin/handoff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Could not load this handoff.");
  return data;
}
export function ShareDesign({ input }: { input: unknown }) {
  const stateKey = JSON.stringify(input);
  const [user, setUser] = useState("");
  const [link, setLink] = useState("");
  const [error, warn] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch("/api/admin/session")
      .then((r) => r.json())
      .then((session) => {
        if (session.canPublish) setUser(session.username);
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
        <input
          aria-label="Organizer link"
          className="handoff-url"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
      ) : (
        <Button
          disabled={busy}
          variant="outline"
          onClick={async () => {
            setBusy(true);
            try {
              const { id } = await handoffRequest({ kind: "save", input });
              setLink(location.origin + "/admin#handoff=" + id);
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
