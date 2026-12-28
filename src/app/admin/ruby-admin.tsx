"use client";

import Link from "next/link";
import { BatchTrail, batchDate } from "@/components/designs/batch-trail";
import dynamic from "next/dynamic";
import { Icon } from "@/components/ph/icon";
import { Panel, Status } from "@/components/ui/controls";
const Machine = dynamic(() => import("./ruby-laser-preview"), { ssr: false });
import { useTask } from "@/lib/use-task";
import { Button } from "@/components/ui/controls";
import { Input } from "@/components/ui/controls";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  loadRelease,
  productionFile,
  queueBatch,
  releaseSchema,
  savedBatch,
  type ProductionFile,
  type Release,
} from "@/lib/ruby-batch";
import {
  CONNECTION_KEY,
  connectionSchema,
  duplicateImport,
  receiptSchema,
  RECEIPTS_KEY,
  rubyAccount,
  rubyClient,
  type RubyConnection,
  type RubyDevice,
  type RubyJob,
  type RubyReceipt,
} from "@/lib/ruby-production";
import RubyDiagnostics from "./ruby-diagnostics-panel";
import RubySelection from "./ruby-selection";
import RubyReview from "./ruby-review";
import RubyPlayer from "./ruby-player";
import {
  controlSimulation,
  createSimulation,
  SIMULATOR_CONNECTION_KEY,
} from "@/lib/ruby-simulator";
import "./ruby-admin.css";

type Client = ReturnType<typeof rubyClient>;
type Phase = "select" | "review" | "produce";
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Something went wrong. Try again.";
const readReceipts = () =>
  z.array(receiptSchema).parse(JSON.parse(localStorage.getItem(RECEIPTS_KEY) ?? "[]"));
const defaults: RubyConnection = {
  baseUrl: "https://localhost:5001",
  token: "",
  targetDevice: "X4-0436",
  displayName: "",
};

export default function RubyAdmin() {
  const [connection, setConnection] = useState(defaults);
  const handoff = useRef(false);
  const [client, setClient] = useState<Client>();
  const activeClient = useRef<Client | undefined>(undefined);
  const [device, setDevice] = useState<RubyDevice>();
  const [queue, setQueue] = useState<RubyJob[]>();
  const [statusError, setStatusError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [files, setFiles] = useState<ProductionFile[]>([]);
  const [receipts, setReceipts] = useState<RubyReceipt[]>([]);
  const history = useRef<RubyReceipt[]>([]);
  const batchId = useRef<string | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>("select");
  const [releases, setReleases] = useState<Release[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [ready, setReady] = useState(false);
  const { busy, error, setError, run } = useTask();

  const saveReceipt = useCallback((receipt: RubyReceipt) => {
    const previous = readReceipts();
    const next = previous.some((item) => item.id === receipt.id)
      ? previous.map((item) => (item.id === receipt.id ? receipt : item))
      : [...previous, receipt];
    localStorage.setItem(RECEIPTS_KEY, JSON.stringify(next));
    history.current = next;
    setReceipts(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const raw =
          localStorage.getItem(SIMULATOR_CONNECTION_KEY) ?? localStorage.getItem(CONNECTION_KEY);
        const value = raw ? connectionSchema.parse(JSON.parse(raw)) : defaults;
        const stored = readReceipts().map(
          (receipt): RubyReceipt =>
            receipt.state === "sending" &&
            receipt.baseUrl === value.baseUrl &&
            receipt.targetDevice === value.targetDevice
              ? {
                  ...receipt,
                  state: "unknown",
                  detail: "This page closed before Ruby confirmed the upload.",
                }
              : receipt,
        );
        localStorage.setItem(RECEIPTS_KEY, JSON.stringify(stored));
        history.current = stored;
        setReceipts(stored);
        handoff.current = new URLSearchParams(window.location.search).get("batch") === "prepared";
        const incoming = handoff.current ? await savedBatch(undefined, "handoff") : [];
        const saved = incoming.length
          ? incoming
          : await savedBatch(undefined, value.simulated ? "simulated" : "current");
        if (incoming.length && raw)
          await savedBatch(incoming, value.simulated ? "simulated" : "current");
        if (cancelled) return;
        setFiles(saved);
        batchId.current = saved.length ? saved[0].batchId : crypto.randomUUID();
        setReady(true);
        if (!raw) return;
        setConnection(value);
        const restored = rubyClient(value);
        const laser = await restored.device();
        if (cancelled) return;
        activeClient.current = restored;
        setClient(restored);
        setDevice(laser);
        if (
          saved.some((file) =>
            duplicateImport(stored, restored.connection, file.digest, file.file.name, file.batchId),
          )
        )
          setPhase("produce");
        else if (saved[0]?.design) setPhase("review");
        if (incoming.length) {
          handoff.current = false;
          window.history.replaceState({}, "", "/admin/produce");
        }
      } catch (cause) {
        if (!cancelled) setError(message(cause));
      }
    })();
    fetch("/api/admin/releases", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Published designs are unavailable. You can still upload files.");
        const catalog = releaseSchema.parse(await response.json());
        if (!cancelled) setReleases(catalog);
      })
      .catch(() => {
        if (!cancelled)
          setCatalogError("Published designs are unavailable. You can still upload files.");
      });
    const changed = (event: StorageEvent) => {
      if (event.key === CONNECTION_KEY || event.key === SIMULATOR_CONNECTION_KEY) {
        activeClient.current = undefined;
        setClient(undefined);
        setDevice(undefined);
        setConnection(defaults);
      }
      if (event.key === RECEIPTS_KEY) {
        try {
          history.current = readReceipts();
          setReceipts(history.current);
        } catch {
          setError("Could not read the saved upload history.");
        }
      }
    };
    window.addEventListener("storage", changed);
    return () => {
      cancelled = true;
      controller.abort();
      window.removeEventListener("storage", changed);
      activeClient.current = undefined;
    };
  }, [setError]);

  useEffect(() => {
    if (!client || (phase !== "produce" && !client.connection.simulated)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const [laser, currentQueue] = await Promise.all([client!.device(), client!.queue()]);
        const currentReceipts = files.flatMap((file) => {
          const receipt = duplicateImport(
            history.current,
            client!.connection,
            file.digest,
            file.file.name,
            file.batchId,
          );
          return receipt?.state === "submitted" ? [receipt] : [];
        });
        const updates = await Promise.all(
          currentReceipts.map(async (receipt) => ({
            receipt,
            jobs: await client!.jobs(receipt.id),
          })),
        );
        if (cancelled) return;
        setDevice(laser);
        setQueue(currentQueue);
        setStatusError("");
        for (const { receipt, jobs: tracked } of updates) {
          const latest = history.current.find((item) => item.id === receipt.id);
          if (!latest) continue;
          const jobs = tracked.length
            ? tracked
            : currentQueue.filter(
                (job) => job.trackingNumber === receipt.id || latest.jobIds?.includes(job.id),
              );
          if (JSON.stringify(latest.jobs) === JSON.stringify(jobs)) continue;
          saveReceipt({
            ...latest,
            jobs,
            ...(jobs.length
              ? {
                  jobIds: jobs.map((job) => job.id),
                  queuedAt: latest.queuedAt ?? new Date().toISOString(),
                  queueError: undefined,
                }
              : {}),
          });
        }
      } catch (cause) {
        if (!cancelled) {
          setStatusError(message(cause));
          setDevice(undefined);
        }
      } finally {
        if (!cancelled) timer = setTimeout(poll, client!.connection.simulated ? 1000 : 5000);
      }
    }
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, phase, files, saveReceipt, refresh]);

  async function updateFiles(next: ProductionFile[]) {
    if (next.some((f) => f.design)) next = next.map((f) => ({ ...f, design: undefined }));
    await savedBatch(next, client?.connection.simulated ? "simulated" : "current");
    setFiles(next);
  }
  async function addFiles(incoming: ProductionFile[]) {
    const next = [...files];
    for (const file of incoming)
      if (!next.some((item) => item.digest === file.digest && item.file.name === file.file.name))
        next.push({ ...file, batchId: batchId.current });
    await updateFiles(next);
  }
  async function connect(value = connection) {
    const current = rubyClient(value);
    const laser = await current.device();
    const incoming = handoff.current ? await savedBatch(undefined, "handoff") : [];
    const saved = incoming.length
      ? incoming
      : await savedBatch(undefined, value.simulated ? "simulated" : "current");
    if (incoming.length) await savedBatch(incoming, value.simulated ? "simulated" : "current");
    handoff.current = false;
    window.history.replaceState({}, "", "/admin/produce");
    setFiles(saved);
    batchId.current = saved.length ? saved[0].batchId : crypto.randomUUID();
    localStorage.setItem(
      value.simulated ? SIMULATOR_CONNECTION_KEY : CONNECTION_KEY,
      JSON.stringify(current.connection),
    );
    if (!value.simulated) localStorage.removeItem(SIMULATOR_CONNECTION_KEY);
    activeClient.current = current;
    setClient(current);
    setDevice(laser);
    setStatusError("");
    setPhase(
      (incoming.length > 0 || !value.simulated) &&
        saved.some((file) =>
          duplicateImport(
            history.current,
            current.connection,
            file.digest,
            file.file.name,
            file.batchId,
          ),
        )
        ? "produce"
        : incoming.length && saved[0]?.design
          ? "review"
          : "select",
    );
  }
  async function disconnect() {
    localStorage.removeItem(
      client?.connection.simulated ? SIMULATOR_CONNECTION_KEY : CONNECTION_KEY,
    );
    activeClient.current = undefined;
    setClient(undefined);
    setDevice(undefined);
    setQueue(undefined);
    const real = localStorage.getItem(CONNECTION_KEY);
    setConnection(real ? connectionSchema.parse(JSON.parse(real)) : defaults);
    setError("");
    setStatusError("");
    setPhase("select");
  }
  async function produce() {
    if (!client || !ready || !files.length) return;
    if (files.some((file) => file.kind === "badge" && !file.materialId))
      throw new Error("Choose acrylic for each badge sheet.");
    if (!navigator.locks) throw new Error("Use a current Chrome or Edge browser to prepare jobs.");
    const current = client;
    setPhase("produce");
    await navigator.locks.request(RECEIPTS_KEY, () =>
      queueBatch(
        current,
        files,
        readReceipts(),
        saveReceipt,
        () => activeClient.current === current,
      ),
    );
  }

  const account = rubyAccount(client?.connection.token ?? connection.token);
  const accountName = account.name ?? client?.connection.displayName ?? connection.displayName;
  const displayName =
    accountName || (account.id ? `Ruby account ${account.id.slice(0, 8)}` : "Ruby account");
  const rubyUrl =
    client && !client.connection.simulated
      ? `${new URL(client.connection.baseUrl).protocol}//${new URL(client.connection.baseUrl).hostname}:2402/app/produce`
      : "";
  const visibleReceipts = receipts.filter(
    (receipt) =>
      client &&
      receipt.baseUrl === client.connection.baseUrl &&
      receipt.targetDevice.toLowerCase() === client.connection.targetDevice.toLowerCase(),
  );

  const batch = files[0]?.design;
  const focus =
    phase === "produce"
      ? "Job queue"
      : !client
        ? "Connect to Ruby"
        : phase === "select"
          ? "Choose cutting files"
          : "Review batch";
  return (
    <main className="kb-page ruby-admin">
      <header className="kb-title">
        <div>
          <h1>{batch && files[0].version ? "Hack Night " + files[0].version : "Trotec Ruby"}</h1>
          <p>
            {batch
              ? [
                  batchDate(batch.date),
                  batch.artist,
                  batch.count + " badges",
                  batch.sheets + (batch.sheets === 1 ? " sheet" : " sheets"),
                  files.some((f) => f.kind === "stamp") ? "Stamp" : "Badge only",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : !client
                ? "Prepare and queue cutting files at the BIDC."
                : client.connection.simulated
                  ? "Practice run · No files are sent to a device."
                  : displayName + " · " + client.connection.targetDevice}
          </p>
        </div>
        <div className="kb-actions">
          <Status active={Boolean(client && !client.connection.simulated && !statusError)}>
            {!client
              ? "Disconnected"
              : statusError
                ? "Reconnecting"
                : client.connection.simulated
                  ? "Simulator"
                  : "Connected"}
          </Status>
          {client && (
            <>
              {!client.connection.simulated && (
                <Button
                  disabled={Boolean(busy)}
                  onClick={() => void run("Opening simulator…", () => connect(createSimulation()))}
                >
                  Use simulator
                </Button>
              )}
              <Button
                disabled={Boolean(busy)}
                onClick={() => void run("Disconnecting…", disconnect)}
              >
                {client.connection.simulated ? "Exit simulator" : "Disconnect"}
              </Button>
            </>
          )}
        </div>
      </header>
      {batch ? (
        <>
          <BatchTrail step={phase === "produce" ? 5 : 4} />
          <div className="run-context">
            <Link href="/admin">
              <Icon name="arrow-left" />
              Back to design
            </Link>
            <span>
              {focus} · {files.length} files ready
            </span>
            {client?.connection.simulated && (
              <span>Practice run · No files are sent to a device.</span>
            )}
          </div>
        </>
      ) : (
        <ol className="kb-steps" aria-label="Production steps">
          {["Connect", "Choose files", "Review batch", "Job queue"].map((title, i) => {
            const current = !client ? 0 : phase === "select" ? 1 : phase === "review" ? 2 : 3;
            return (
              <li
                key={title}
                data-complete={i < current}
                aria-current={i === current ? "step" : undefined}
              >
                <span>{i < current ? <Icon name="check" /> : i + 1}</span>
                {title}
              </li>
            );
          })}
        </ol>
      )}
      {!client ? (
        <div className="kb-columns">
          <Panel className="machine-card">
            <div className="kb-card-header">
              <h2>Speedy 400 flexx</h2>
              <span className="machine-id">{connection.targetDevice}</span>
            </div>
            <div className="machine-stage">
              <Machine file={files[0]} />
              <span className="orbit-hint">Drag to rotate</span>
            </div>
            <div className="kb-card-header">
              <div>
                <strong>
                  {files.length ? files.length + " files prepared" : "Try the simulator"}
                </strong>
                <p>
                  {batch
                    ? "Review the layout and test the queue in this browser."
                    : "Explore the whole workflow in this browser."}
                </p>
              </div>
              <Button
                disabled={!ready || Boolean(busy)}
                loading={busy === "Opening simulator…"}
                onClick={() => void run("Opening simulator…", () => connect(createSimulation()))}
              >
                <Icon name="bolt" />
                Open simulator
              </Button>
            </div>
          </Panel>
          <Panel title="Connect to Ruby" className="connect-card">
            {batch && (
              <div className="handoff-files">
                {files.map((f, i) => (
                  <div key={f.digest + i}>
                    <Icon name="check-circle" />
                    <span>{f.kind === "stamp" ? "Stamp" : "Badge sheet " + (i + 1)}</span>
                    <small>{f.dimensions}</small>
                  </div>
                ))}
              </div>
            )}
            <p>On the BIDC computer, open Ruby and enter your access token.</p>
            <form
              className="kb-stack"
              onSubmit={(event) => {
                event.preventDefault();
                void run("Connecting…", connect);
              }}
            >
              {!account.name && (
                <label htmlFor="ruby-name">
                  Display name
                  <Input
                    id="ruby-name"
                    autoComplete="name"
                    placeholder="Your name"
                    value={connection.displayName ?? ""}
                    onChange={(e) => setConnection({ ...connection, displayName: e.target.value })}
                  />
                </label>
              )}
              <label htmlFor="ruby-token">
                Ruby token
                <Input
                  id="ruby-token"
                  type="password"
                  autoComplete="off"
                  placeholder="Paste access token"
                  spellCheck={false}
                  required
                  value={connection.token}
                  onChange={(e) => setConnection({ ...connection, token: e.target.value })}
                />
              </label>
              <details className="kb-settings">
                <summary>Connection settings</summary>
                <label htmlFor="ruby-address">
                  Ruby API address
                  <Input
                    id="ruby-address"
                    type="url"
                    required
                    value={connection.baseUrl}
                    onChange={(e) => setConnection({ ...connection, baseUrl: e.target.value })}
                  />
                </label>
                <label htmlFor="ruby-device">
                  Laser serial number
                  <Input
                    id="ruby-device"
                    required
                    value={connection.targetDevice}
                    onChange={(e) => setConnection({ ...connection, targetDevice: e.target.value })}
                  />
                </label>
              </details>
              <Button
                variant="primary"
                type="submit"
                loading={busy === "Connecting…"}
                disabled={!ready || Boolean(busy) || !connection.token.trim()}
              >
                Connect to Ruby
                <Icon name="arrow-right" />
              </Button>
              <p>The token stays in this browser until you disconnect.</p>
            </form>
          </Panel>
        </div>
      ) : (
        <>
          {phase === "select" && (
            <RubySelection
              releases={releases}
              files={files}
              busy={Boolean(busy)}
              catalogError={catalogError}
              onRelease={(release: Release) =>
                void run("Loading designs…", async () => addFiles(await loadRelease(release)))
              }
              onUpload={(incoming) =>
                void run("Opening files…", async () =>
                  addFiles(await Promise.all(incoming.map((file) => productionFile(file)))),
                )
              }
              onFiles={(next) => void run("Saving batch…", () => updateFiles(next))}
              onReview={() => {
                setError("");
                setPhase("review");
              }}
            />
          )}
          {phase === "review" && (
            <RubyReview
              files={files}
              simulated={client.connection.simulated}
              busy={Boolean(busy)}
              onBack={() => setPhase("select")}
              onConfirm={() => void run("Preparing jobs…", produce)}
            />
          )}
          {phase === "produce" && (
            <RubyPlayer
              files={files}
              receipts={receipts}
              connection={client.connection}
              device={device}
              queue={queue}
              stale={Boolean(statusError)}
              busy={Boolean(busy)}
              rubyUrl={rubyUrl}
              onCheck={() => void run("Checking jobs…", produce)}
              onEdit={() => setPhase("select")}
              onSimulationChange={() => setRefresh((value) => value + 1)}
              onNew={() =>
                void run("Starting a new batch…", async () => {
                  setPhase("select");
                  await updateFiles([]);
                  batchId.current = crypto.randomUUID();
                  if (client.connection.simulated)
                    await controlSimulation(client.connection, { type: "newBatch" });
                })
              }
            />
          )}
        </>
      )}
      {busy && (
        <p className="ruby-working" role="status">
          <span />
          {busy}
        </p>
      )}
      {error && (
        <p className="ruby-error" role="alert">
          {error}
        </p>
      )}
      {statusError && (
        <p className="ruby-error" role="status">
          {statusError} Progress will update when the connection returns.
        </p>
      )}
      <footer className="ruby-admin-footer">
        {client && !client.connection.simulated && (
          <div className="ruby-support">
            <RubyDiagnostics
              connection={client.connection}
              receipts={visibleReceipts}
              disabled={Boolean(busy)}
              rubyUrl={rubyUrl}
            />
          </div>
        )}
      </footer>
    </main>
  );
}
