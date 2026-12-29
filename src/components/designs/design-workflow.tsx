"use client";

import { BatchTrail, batchDate, practiceSheets } from "./batch-trail";
import { Icon } from "@/components/ph/icon";
import Link from "next/link";
import { materialLabel } from "@/lib/materials";
import { z } from "zod";
import {
  handoffRequest,
  HandoffLink,
  saveHandoff,
  ShareDesign,
  workshopSession,
  type WorkshopSession,
} from "./handoff";
import {
  preserveWorkshopLink,
  receiveWorkshopLink,
  takeWorkshopClaim,
  workshopTarget,
  type WorkshopLink,
} from "./workshop-link";
import { Publish, Attendance } from "./publish";
import { receiptSchema, type Receipt } from "./publication";
import Image from "next/image";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTask } from "@/lib/use-task";
import { Button } from "@/components/ui/controls";

import { Field } from "@/components/ph/field";
import { Input } from "@/components/ui/controls";
import { Checkbox } from "@/components/ph/checkbox";
import { Badge } from "@/components/ph/badge";
import { DesignFiles, SheetPicker, CheckResults } from "./design-inputs";
import {
  handoffInput,
  designInput,
  designRequest,
  designCatalogSchema,
  designChecksSchema,
  designLayoutSchema,
  packingInput,
  type DesignCatalog,
  type DesignChecks,
  type DesignPair,
  type DesignSheet,
  type DesignLayout,
  type DesignUpload,
} from "@/lib/designs";
import { readResponse } from "@/lib/http";
import {
  ACRYLIC_THICKNESS_MM,
  STAMP_THICKNESS_MM,
  MIN_BADGE_SIZE_IN,
  MAX_BADGE_SIZE_IN,
  MAX_DESIGN_SIZE_IN,
  BADGE_SIZE_STEP_IN,
} from "@/workflow/policy";
import {
  criteria,
  type BadgeEvent,
  type Criterion,
  MAX_BADGE_COUNT,
  personSchema,
} from "@/workflow/contracts";
import type { PreviewDesign } from "@/components/design-preview";
import { designDraft } from "@/lib/browser-store";
import { productionFile, savedBatch } from "@/lib/ruby-batch";

const DesignPreview = dynamic(() => import("@/components/design-preview"), {
  ssr: false,
  loading: () => <div className="preview-loading">Preparing render…</div>,
});
type Phase = "upload" | "review" | "manufacture" | "ready";
type Draft = {
  files: Partial<DesignPair>;
  handoff?: { id: string; username: string; linked?: boolean };
  discord?: { id: string; version: number; username: string };
  sheets: DesignSheet[];
  version: string;
  date: string;
  batchId?: string;
  phase: Phase;
  checks?: DesignChecks;
  confirmed: boolean;
  target: string;
  min: string;
  max: string;
  layout?: DesignLayout;
  recovery?: { publication: Receipt; event: BadgeEvent };
};
const empty: Draft = {
  files: {},
  sheets: [],
  version: "",
  date: "",
  phase: "upload",
  confirmed: false,
  target: "90",
  min: String(MIN_BADGE_SIZE_IN),
  max: String(MAX_BADGE_SIZE_IN),
};

// Imported artwork stays in this session. Leave any local upload untouched.
const imported = (draft: Draft) => Boolean(draft.discord || draft.handoff);
async function localDraft() {
  const draft = await designDraft<Draft>();
  return draft && !imported(draft) ? draft : empty;
}
async function saveLocal(draft: Draft) {
  if (!imported(draft)) await designDraft(draft);
}

function linkInstructions(pending: WorkshopLink, session?: WorkshopSession) {
  if (!session) return "Checking your sign-in…";
  if (!session.configured)
    return "Workshop sign-in is unavailable. Request a fresh link in Discord when it returns.";
  if (!session.username) return "Use the Purdue Hackers ID linked to your Discord account.";
  if (pending.kind === "claim")
    return "Open this private link with your current account, " + session.username + ".";
  if (pending.kind === "draft")
    return "Choose a Hack Night and sheets before confirming the design.";
  return "Organizers can open this link directly. Badgers can select Open for production in the original Discord thread.";
}

export default function DesignWorkflow() {
  const { busy, error, setError, run } = useTask();
  const [pending, setPending] = useState<WorkshopLink>();
  const [session, setSession] = useState<WorkshopSession>();
  useEffect(() => {
    const read = () => setPending(receiveWorkshopLink());
    read();
    window.addEventListener("hashchange", read);
    void workshopSession()
      .then(setSession)
      .catch(() => setSession({}));
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    if (pending?.kind !== "claim") return;
    const timer = setTimeout(() => {
      takeWorkshopClaim();
      setPending(undefined);
      setError("This link expired. Request a new one from Wack in the original badge thread.");
    }, pending.expires - Date.now());
    return () => clearTimeout(timer);
  }, [pending, setError]);

  function dismiss() {
    takeWorkshopClaim();
    history.replaceState(history.state, "", location.pathname);
    setPending(undefined);
  }
  async function openHandoff() {
    if (!pending) return;
    if (
      (draft.files.badge ||
        draft.files.stamp ||
        draft.version ||
        draft.date ||
        draft.sheets.length) &&
      !window.confirm(
        imported(draft)
          ? "Close this artwork and open the new submission?"
          : "Open this artwork? Your local draft will return when you close it.",
      )
    )
      return;
    let target = pending;
    if (target.kind === "claim") {
      const token = takeWorkshopClaim();
      setPending(undefined);
      if (!token) throw Error("Request a new link from Wack in the original badge thread.");
      try {
        target = await handoffRequest({ kind: "claim", token }, workshopTarget);
      } catch {
        throw Error(
          "Request a new link from Wack in the original badge thread. Choose Review my artwork as the designer or Open for production as a Badger.",
        );
      }
      setPending(target);
    }
    let next: Draft;
    if (target.kind === "draft") {
      const { files, designer } = await handoffRequest(
        target,
        z.object({
          files: designInput.pick({ badge: true, stamp: true }),
          designer: personSchema,
        }),
      );
      next = {
        ...empty,
        files,
        discord: { id: target.id, version: target.version, username: designer.username },
      };
    } else {
      const {
        files,
        event,
        sheets,
        designer,
        draft: source,
        publication,
      } = await handoffRequest(
        target,
        handoffInput.extend({
          designer: personSchema,
          draft: z.object({ id: z.uuid(), version: z.int().nonnegative() }).optional(),
          publication: receiptSchema.optional(),
        }),
      );
      const checks = publication ? undefined : await designRequest(files, designChecksSchema);
      if (checks && (!checks.badge.passed || (checks.stamp && !checks.stamp.passed)))
        throw Error("This design needs new checks from its designer.");
      next = {
        ...empty,
        files,
        checks,
        sheets,
        version: event.version,
        date: event.date,
        phase: publication ? "ready" : "review",
        recovery: publication ? { publication, event } : undefined,
        handoff: { id: target.id, username: designer.username, linked: Boolean(source) },
      };
    }
    manual(false);
    setUsePractice(false);
    setRenders({ badge: false, stamp: false });
    setDraft(next);
    dismiss();
  }
  const [draft, setDraft] = useState<Draft>(empty);
  const [manualEvent, manual] = useState(false);
  const [practice, localSheets] = useState<DesignCatalog["stock"]>([]);
  const [usePractice, setUsePractice] = useState(false);
  const [catalog, setCatalog] = useState<DesignCatalog>({ events: [], stock: [], notices: [] });
  const [loaded, setLoaded] = useState(false);
  const [renders, setRenders] = useState({ badge: false, stamp: false });
  const renderStatus = useCallback(
    (role: Criterion, ready: boolean) =>
      setRenders((previous) =>
        previous[role] === ready ? previous : { ...previous, [role]: ready },
      ),
    [],
  );
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => localSheets(practiceSheets());
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    let live = true;
    void localDraft()
      .then((value) => {
        if (live) {
          setDraft(value);
          setLoaded(true);
        }
      })
      .catch((cause) => {
        if (live) {
          setError(cause.message);
          setLoaded(true);
        }
      });
    void fetch("/api/designs", { signal: controller.signal })
      .then((response) => readResponse(response, designCatalogSchema))
      .then((value: DesignCatalog) => {
        if (live) setCatalog(value);
      })
      .catch(() => {
        if (live)
          setCatalog({
            events: [],
            stock: [],
            notices: ["Event and inventory suggestions are unavailable. Enter your details below."],
          });
      });
    return () => {
      live = false;
      controller.abort();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [setError]);
  useEffect(() => {
    if (!loaded) return;
    void saveLocal(draft).catch((cause) => setError(cause.message));
  }, [draft, loaded, setError]);
  const materialId = draft.sheets[0]?.material.materialId;
  const thicknessMm = draft.sheets[0]?.material.thicknessMm ?? ACRYLIC_THICKNESS_MM;
  const previews = useMemo<PreviewDesign[]>(
    () =>
      draft.checks && materialId
        ? criteria
            .filter((role) => draft.checks?.[role])
            .map((role) => ({
              svg: draft.checks![role]!.svg,
              file: { name: draft.checks![role]!.name },
              kind: role,
              materialId: role === "badge" ? materialId : undefined,
              thicknessMm: role === "badge" ? thicknessMm : STAMP_THICKNESS_MM,
              mirrored: false,
              sizeIn: draft.layout?.sizeIn,
            }))
        : [],
    [draft.checks, materialId, thicknessMm, draft.layout?.sizeIn],
  );

  function change(values: Partial<Draft>) {
    setDraft((previous) => ({ ...previous, ...values }));
    setError("");
  }
  async function checkpoint(values: Partial<Draft>) {
    await saveLocal({ ...draft, ...values });
    change(values);
  }
  function revise(role: Criterion, file: DesignUpload) {
    setDraft((previous) => ({
      ...previous,
      files: { ...previous.files, [role]: file },
      checks: undefined,
      layout: undefined,
      confirmed: false,
      phase: "upload",
    }));
    setError("");
  }

  async function check() {
    const checks = await designRequest(draft.files, designChecksSchema);
    await checkpoint({
      checks,
      layout: undefined,
      confirmed: false,
      phase:
        checks.badge.passed && (checks.stamp?.passed || draft.files.stampSkipped)
          ? "review"
          : "upload",
    });
  }
  async function confirmDesign() {
    if (!draft.discord || draft.handoff) {
      await checkpoint({ phase: "manufacture" });
      return;
    }
    const { id, version, username } = draft.discord;
    const input = handoffInput.parse({
      event: currentEvent,
      files: draft.files,
      sheets: draft.sheets,
      confirmed: draft.confirmed,
    });
    const shared = await saveHandoff(input, { id, version });
    await checkpoint({ phase: "manufacture", handoff: { id: shared.id, username, linked: true } });
  }

  async function arrange() {
    const input = packingInput.safeParse({
      ...draft.files,
      confirmed: draft.confirmed,
      target: Number(draft.target),
      minSizeIn: Number(draft.min),
      maxSizeIn: Number(draft.max),
      sheets: draft.sheets,
    });
    if (!input.success)
      throw new Error(
        input.error.issues[0]?.message ?? "Check the quantity, sheets, and size range.",
      );
    const layout = await designRequest(input.data, designLayoutSchema);
    await checkpoint({ layout, batchId: crypto.randomUUID(), phase: "ready" });
  }
  async function prepare() {
    if (!draft.layout || draft.layout.shortfall) return;
    const batchId = draft.batchId || crypto.randomUUID();
    const design = {
      date: draft.date,
      count: draft.layout.count,
      sheets: draft.layout.sheets.length,
      fileCount: draft.layout.files.length,
      artist: draft.handoff?.username,
    };
    const files = await Promise.all(
      draft.layout.files.map(async (file) => ({
        ...(await productionFile(
          new File([file.svg], file.name, { type: "image/svg+xml" }),
          draft.version || undefined,
        )),
        kind: file.kind,
        materialId: file.materialId,
        thicknessMm: file.thicknessMm,
        previewSvg: file.previewSvg,
        mirrored: file.kind === "stamp",
        batchId,
        design,
      })),
    );
    await savedBatch(files, "handoff");
    await saveLocal({ ...draft, batchId });
    router.push("/admin/produce?batch=prepared");
  }
  const phaseIndex = ["upload", "review", "manufacture", "ready"].indexOf(draft.phase);
  useEffect(() => {
    if (loaded) window.scrollTo({ top: 0, behavior: "instant" });
  }, [draft.phase, loaded]);
  const disabled = !loaded || Boolean(busy);
  const currentEvent = catalog.events.find(
    (e) => e.version === draft.version && e.date === draft.date,
  );
  const sheetSummary = draft.sheets
    .map((sheet) => sheet.quantity + " × " + materialLabel(sheet.material.materialId))
    .join(", ");
  const checks = [
    {
      id: "batch-event",
      label: "Hack Night",
      value: draft.version && draft.date ? draft.version + " · " + batchDate(draft.date) : "",
    },
    { id: "batch-files", label: "Badge", value: draft.files.badge?.name },
    {
      id: "batch-files",
      label: "Stamp",
      value: draft.files.stampSkipped ? "Skipped" : draft.files.stamp?.name,
    },
    { id: "batch-stock", label: "Sheets", value: sheetSummary },
  ];
  const context = [
    batchDate(draft.date),
    draft.handoff?.username,
    draft.layout && draft.phase === "ready" ? draft.layout.count + " badges" : null,
    draft.sheets.length
      ? draft.sheets.reduce((n, s) => n + s.quantity, 0) +
        (draft.sheets.reduce((n, s) => n + s.quantity, 0) === 1
          ? " sheet selected"
          : " sheets selected")
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <main className="design-workflow kb-page">
      <header className="kb-title">
        <div>
          <h1>{draft.version ? "Hack Night " + draft.version : "New badge"}</h1>
          <p>{context || "Choose a Hack Night, add the artwork and select your sheets."}</p>
        </div>
        <div className="kb-actions">
          {draft.files.badge && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                if (imported(draft)) {
                  void run("Closing artwork…", async () => {
                    setDraft(await localDraft());
                    setRenders({ badge: false, stamp: false });
                  });
                  return;
                }
                if (
                  !window.confirm(
                    "Start a new batch? This clears the current design draft in this browser. Saved production files and published releases stay available.",
                  )
                )
                  return;
                void run("Starting a new batch…", async () => {
                  await designDraft(empty);
                  setDraft(empty);
                  setRenders({ badge: false, stamp: false });
                });
              }}
            >
              {imported(draft) ? "Close artwork" : "New batch"}
            </Button>
          )}
        </div>
      </header>
      <BatchTrail step={phaseIndex} />
      {!loaded ? (
        <p role="status">Loading your draft…</p>
      ) : (
        <fieldset disabled={disabled} data-phase={draft.phase}>
          {pending && (
            <section className="publication">
              <h2>
                {pending.kind === "claim"
                  ? "Badge submission"
                  : pending.kind === "draft"
                    ? "Discord submission"
                    : "Shared badge design"}
              </h2>
              <p>{linkInstructions(pending, session)}</p>
              <div className="step-actions">
                <Button variant="outline" onClick={dismiss}>
                  Dismiss
                </Button>
                {session?.username ? (
                  <Button onClick={() => void run("Loading shared artwork…", openHandoff)}>
                    {pending.kind === "claim"
                      ? "Open badge submission"
                      : pending.kind === "draft"
                        ? "Open Discord draft"
                        : "Review shared artwork"}
                  </Button>
                ) : session?.configured ? (
                  <Button
                    onClick={() => {
                      preserveWorkshopLink();
                      window.location.assign("/api/admin/session?login=1");
                    }}
                  >
                    Sign in with Purdue Hackers ID
                  </Button>
                ) : null}
              </div>
            </section>
          )}
          {draft.discord && !draft.handoff && (
            <p className="notice">
              Discord artwork by {draft.discord.username}. To replace a file, use{" "}
              <code>/badge</code> again in the same thread and open its latest link.
            </p>
          )}
          {draft.handoff && (
            <p className="notice">
              Original design by {draft.handoff.username} · Hack Night {draft.version}.
            </p>
          )}
          {draft.recovery && draft.handoff && (
            <>
              <h2>Saved batch</h2>
              <p>
                {draft.files.badge?.name} · {sheetSummary}
              </p>
              <Publish key={draft.handoff.id} handoff={draft.handoff} {...draft.recovery} />
            </>
          )}
          {draft.phase === "upload" && (
            <>
              <div className="kb-columns batch-start">
                <div className="kb-stack">
                  {" "}
                  <section id="batch-event" className="event-picker kb-card">
                    <h2>Hack Night</h2>
                    {catalog.events.length > 0 && (
                      <Field label="Upcoming events" htmlFor="design-event">
                        <select
                          id="design-event"
                          value={
                            manualEvent || (!currentEvent && draft.version)
                              ? "other"
                              : currentEvent?.id || ""
                          }
                          onChange={(e) => {
                            const event = catalog.events.find((item) => item.id === e.target.value);
                            manual(e.target.value === "other");
                            change({
                              version: event?.version ?? "",
                              date: event?.date ?? "",
                              confirmed: false,
                              layout: undefined,
                            });
                          }}
                        >
                          <option value="">Choose a Hack Night…</option>
                          {catalog.events.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.name} · {e.date}
                            </option>
                          ))}
                          <option value="other">Enter version and date…</option>
                        </select>
                      </Field>
                    )}
                    {(!catalog.events.length ||
                      manualEvent ||
                      (!currentEvent && draft.version)) && (
                      <div className="form-row">
                        <Field label="Version" htmlFor="design-version">
                          <Input
                            id="design-version"
                            placeholder="e.g. 7.6"
                            value={draft.version}
                            onChange={(e) => change({ version: e.target.value })}
                          />
                        </Field>
                        <Field label="Date" htmlFor="design-date">
                          <Input
                            id="design-date"
                            type="date"
                            value={draft.date}
                            onChange={(e) => change({ date: e.target.value })}
                          />
                        </Field>
                      </div>
                    )}
                  </section>
                  {catalog.notices.map((notice) => (
                    <p key={notice} className="help">
                      {notice}
                    </p>
                  ))}
                  <section id="batch-files" className="kb-card">
                    {" "}
                    <div className="section-heading">
                      <h2>Artwork</h2>
                      <p>Use SVGs with red cutting lines and outlined text.</p>
                    </div>
                    <Checkbox
                      checked={Boolean(draft.files.stampSkipped)}
                      disabled={disabled || Boolean(draft.discord && draft.files.stamp)}
                      onChange={(e) =>
                        change({
                          files: { badge: draft.files.badge, stampSkipped: e.target.checked },
                          checks: undefined,
                          confirmed: false,
                          layout: undefined,
                        })
                      }
                    >
                      Badge only · Skip the stamp
                    </Checkbox>
                    <DesignFiles
                      files={draft.files}
                      checks={draft.checks}
                      busy={disabled}
                      locked={Boolean(draft.discord)}
                      onUpload={revise}
                    />
                  </section>
                  <section id="batch-stock" className="kb-card">
                    <div className="stock-controls">
                      {session?.organizer && <Link href="/admin/inventory">Manage stock</Link>}
                      {practice.length > 0 && (
                        <label>
                          <input
                            type="checkbox"
                            checked={usePractice}
                            onChange={(e) => setUsePractice(e.target.checked)}
                          />{" "}
                          Show practice stock
                        </label>
                      )}
                    </div>
                    <SheetPicker
                      catalog={usePractice ? { ...catalog, stock: practice } : catalog}
                      sheets={draft.sheets}
                      busy={disabled}
                      onChange={(sheets) => change({ sheets, confirmed: false, layout: undefined })}
                    />
                  </section>
                </div>
                <aside className="kb-card kb-stack batch-check">
                  <h2>Batch checklist</h2>
                  {checks.map((item) => (
                    <a
                      key={item.label}
                      href={"#" + item.id}
                      className="batch-line"
                      data-ready={!!item.value}
                    >
                      <Icon name={item.value ? "check-circle" : "plus"} />
                      <div>
                        <strong>{item.label}</strong>
                        <small>{item.value || "Choose " + item.label.toLowerCase()}</small>
                      </div>
                      <Icon name="angle-right" />
                    </a>
                  ))}
                  <div className="batch-next">
                    <Button
                      variant="primary"
                      disabled={
                        disabled ||
                        !draft.files.badge ||
                        (!draft.files.stamp && !draft.files.stampSkipped) ||
                        !draft.sheets.length ||
                        !/^\d+\.\d+$/.test(draft.version) ||
                        (Boolean(draft.discord) && !currentEvent) ||
                        !draft.date
                      }
                      onClick={() => void run("Checking files…", check)}
                    >
                      Check designs <Icon name="arrow-right" />
                    </Button>
                  </div>
                  <p className="help">
                    {draft.discord
                      ? currentEvent
                        ? "Confirm your artwork before leaving this page."
                        : "Choose a current Hack Night to share this submission."
                      : "Your draft saves in this browser. Stock changes only when you publish."}
                  </p>
                </aside>
              </div>
            </>
          )}
          {draft.phase === "review" && (
            <>
              <div className="section-heading">
                <h2>Check your designs</h2>
                <p>
                  Check the version, date, readability, and thin connections.{" "}
                  {!draft.files.stampSkipped && "Check the stamp impression."}
                </p>
              </div>
              {draft.handoff && !draft.handoff.linked && (
                <SheetPicker
                  catalog={catalog}
                  sheets={draft.sheets}
                  busy={disabled}
                  onChange={(sheets) => change({ sheets, confirmed: false, layout: undefined })}
                />
              )}
              <div className="design-pair render-pair" key={draft.handoff?.id}>
                {previews.map((file) => (
                  <figure key={file.kind}>
                    <figcaption>
                      {file.kind === "stamp"
                        ? "Stamp impression"
                        : materialId
                          ? materialLabel(materialId)
                          : "Badge"}{" "}
                      · {file.file.name}
                    </figcaption>
                    <DesignPreview file={file} onStatus={renderStatus} />
                  </figure>
                ))}
              </div>
              <details className="qa-disclosure">
                <summary>Automatic QA passed</summary>
                {draft.checks && <CheckResults checks={draft.checks} />}
              </details>
              <Checkbox
                checked={draft.confirmed}
                disabled={disabled}
                onChange={(e) => change({ confirmed: e.target.checked })}
              >
                I checked the artwork, version and date.
              </Checkbox>
              <div className="step-actions">
                <Button
                  variant="outline"
                  disabled={disabled || Boolean(draft.handoff)}
                  onClick={() => change({ phase: "upload", confirmed: false, layout: undefined })}
                >
                  Change designs or acrylic
                </Button>
                <Button
                  variant="primary"
                  disabled={
                    disabled ||
                    !draft.confirmed ||
                    (Boolean(draft.discord) && !draft.handoff && !currentEvent) ||
                    !materialId ||
                    previews.length !== (draft.files.stampSkipped ? 1 : 2) ||
                    !renders.badge ||
                    (!draft.files.stampSkipped && !renders.stamp)
                  }
                  onClick={() => void run("Saving designs…", confirmDesign)}
                >
                  {draft.discord && !draft.handoff
                    ? "Confirm and create handoff"
                    : "Confirm designs"}
                </Button>
              </div>
            </>
          )}
          {draft.phase === "manufacture" && (
            <>
              <div className="section-heading">
                <h2>How many badges?</h2>
                <p>
                  We’ll find a larger size that fits your minimum, then fill the remaining space.
                </p>
              </div>
              <div className="qa-summary">
                <Badge color="lime">Automatic QA passed</Badge>
                <Badge color="lime">Manual QA passed</Badge>
              </div>
              <Attendance
                event={catalog.events.find(
                  (e) => e.version === draft.version && e.date === draft.date,
                )}
              />
              {draft.discord && draft.handoff && (
                <section className="publication">
                  <h2>Handoff ready</h2>
                  <p>
                    Share this link with an organizer. Badgers can select Open for production in the
                    original Discord thread.
                  </p>
                  <HandoffLink id={draft.handoff.id} />
                </section>
              )}
              {currentEvent && !draft.handoff && !draft.discord && (
                <ShareDesign
                  input={{
                    event: currentEvent,
                    files: draft.files,
                    sheets: draft.sheets,
                    confirmed: draft.confirmed,
                  }}
                />
              )}
              <div className="quantity-presets">
                {[80, 90, 100].map((count) => (
                  <Button
                    key={count}
                    variant={draft.target === String(count) ? "solid" : "outline"}
                    onClick={() => change({ target: String(count), layout: undefined })}
                  >
                    {count} badges
                  </Button>
                ))}
              </div>
              <Field label="Minimum badges" htmlFor="target">
                <Input
                  id="target"
                  type="number"
                  min="1"
                  max={MAX_BADGE_COUNT}
                  value={draft.target}
                  onChange={(e) => change({ target: e.target.value, layout: undefined })}
                />
              </Field>
              <details className="size-settings">
                <summary>Badge size range</summary>
                <p className="help">
                  Longest side, in inches. Use a larger range for long shapes such as swords.
                </p>
                <div className="form-row">
                  <Field label="Minimum (in)" htmlFor="size-min">
                    <Input
                      id="size-min"
                      type="number"
                      min={MIN_BADGE_SIZE_IN}
                      max={MAX_DESIGN_SIZE_IN}
                      step={BADGE_SIZE_STEP_IN}
                      value={draft.min}
                      onChange={(e) => change({ min: e.target.value, layout: undefined })}
                    />
                  </Field>
                  <Field label="Maximum (in)" htmlFor="size-max">
                    <Input
                      id="size-max"
                      type="number"
                      min={MIN_BADGE_SIZE_IN}
                      max={MAX_DESIGN_SIZE_IN}
                      step={BADGE_SIZE_STEP_IN}
                      value={draft.max}
                      onChange={(e) => change({ max: e.target.value, layout: undefined })}
                    />
                  </Field>
                </div>
              </details>
              {draft.handoff?.linked ? (
                <section>
                  <h2>Confirmed sheets</h2>
                  <ul className="sheet-summary">
                    {draft.sheets.map((sheet, index) => (
                      <li key={index}>
                        {sheet.quantity} × {materialLabel(sheet.material.materialId)} ·{" "}
                        {sheet.material.thicknessMm} mm · {sheet.widthIn} × {sheet.heightIn} in
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                <SheetPicker
                  catalog={catalog}
                  sheets={draft.sheets}
                  busy={disabled}
                  onChange={(sheets) => {
                    const palette = (values: DesignSheet[]) =>
                      [
                        ...new Set(
                          values.map(
                            (sheet) => `${sheet.material.materialId}:${sheet.material.thicknessMm}`,
                          ),
                        ),
                      ]
                        .sort()
                        .join(",");
                    const changedMaterial = palette(sheets) !== palette(draft.sheets);
                    change({
                      sheets,
                      layout: undefined,
                      ...(changedMaterial
                        ? {
                            phase: sheets.length || draft.handoff ? "review" : "upload",
                            confirmed: false,
                          }
                        : {}),
                    });
                  }}
                />
              )}
              <div className="step-actions">
                <Button
                  variant="outline"
                  disabled={disabled}
                  onClick={() => change({ phase: "review" })}
                >
                  Back
                </Button>
                <Button
                  variant="primary"
                  disabled={disabled || !draft.sheets.length}
                  loading={busy === "Arranging badges…"}
                  onClick={() => void run("Arranging badges…", arrange)}
                >
                  Arrange badges
                </Button>
              </div>
            </>
          )}
          {draft.phase === "ready" && draft.layout && (
            <>
              <div className="section-heading">
                <h2>{draft.layout.shortfall ? "Not enough space" : "Ready to make"}</h2>
                <p>
                  {draft.layout.count} badges at {Number(draft.layout.widthIn.toFixed(2))} ×{" "}
                  {Number(draft.layout.heightIn.toFixed(2))} inches.
                </p>
              </div>
              {draft.layout.shortfall && (
                <p className="notice">
                  This layout falls short of your {draft.target}-badge minimum.{" "}
                  {draft.handoff?.linked
                    ? "Change the quantity or size range."
                    : "Add sheets or change the size range."}
                </p>
              )}
              <div className="kb-columns files-ready">
                <div className="kb-stack">
                  <Image
                    className="layout-preview"
                    src={draft.layout.preview}
                    alt={`Cutting layout for ${draft.layout.count} badges`}
                    width={1200}
                    height={800}
                    unoptimized
                  />
                  <ul className="sheet-summary">
                    {draft.layout.sheets.map((sheet, i) => (
                      <li key={i}>
                        Sheet {i + 1}: {sheet.count} badges · {sheet.widthIn} × {sheet.heightIn} in
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="kb-stack">
                  <h2>Cutting files</h2>
                  <div className="download-list">
                    {draft.layout.files.map((file, i) => (
                      <Button
                        key={file.name}
                        variant="outline"
                        size="sm"
                        href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.svg)}`}
                        download={file.name}
                      >
                        <Icon name="download" />
                        {file.kind === "stamp" ? "Stamp" : "Sheet " + (i + 1)}
                      </Button>
                    ))}
                  </div>
                  <p className="help">
                    {draft.files.stamp ? "Cutting files include the mirrored stamp. " : ""}Downloads
                    don’t change inventory.
                  </p>
                  {!draft.layout.shortfall &&
                    draft.layout.id &&
                    (!draft.discord || draft.handoff) && (
                      <Publish
                        key={draft.layout.id + (draft.handoff?.id ?? "")}
                        layoutId={draft.layout.id}
                        handoff={draft.handoff}
                        event={catalog.events.find(
                          (e) => e.version === draft.version && e.date === draft.date,
                        )}
                        input={{
                          ...draft.files,
                          confirmed: draft.confirmed,
                          target: Number(draft.target),
                          minSizeIn: Number(draft.min),
                          maxSizeIn: Number(draft.max),
                          sheets: draft.sheets,
                        }}
                      />
                    )}
                  <div className="step-actions">
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={() =>
                        void run("Saving designs…", () => checkpoint({ phase: "manufacture" }))
                      }
                    >
                      {draft.handoff?.linked
                        ? "Change quantity or size"
                        : "Change quantity or sheets"}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={disabled || Boolean(draft.layout.shortfall)}
                      onClick={() => void run("Preparing cutting files…", prepare)}
                    >
                      Continue to Trotec Ruby <Icon name="arrow-right" />
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </fieldset>
      )}
      {busy && (
        <p className="notice batch-running" role="status">
          <Icon className="kb-spin" name="refresh" />
          {busy}
        </p>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
