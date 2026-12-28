"use client";
import { useState, useEffect, type FormEvent } from "react";
import { Button, Input, Panel, Status } from "@/components/ui/controls";
import { Icon } from "@/components/ph/icon";
import { STOCK_MATERIALS, materialLabel, stockMaterial, thicknessLabel } from "@/lib/materials";
import {
  type StockChange,
  type StockItem,
  matchesStock,
  stockLabel,
  inventoryResponseSchema,
  inventoryActionSchema,
  type InventoryAction,
} from "@/workflow/inventory-contracts";
import {
  readReceipt,
  receivedItem,
  fingerprint,
  type Reading,
  type Received,
  type Purchase,
  purchaseSchema,
} from "@/lib/receipt";
import { extractReceipt } from "@/lib/read-receipt";

const blank: Received = { materialId: "", widthIn: 0, heightIn: 0, thicknessMm: 0, quantity: 0 };
import { BackToDraft, practiceKey as storage } from "@/components/designs/batch-trail";
type Stock = { items: StockItem[]; changes: StockChange[]; imports: string[] };
const empty: Stock = { items: [], changes: [], imports: [] };
const nonce = () =>
  String(
    BigInt(Date.now()) * 1000000n + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000),
  );
async function request(body: unknown) {
  const r = await fetch("/api/admin/inventory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.error || "Unable to change stock.");
  return inventoryResponseSchema.parse(result);
}
function Line({ line, change }: { line: Received; change: (v: Received) => void }) {
  return (
    <div className="stock-fields">
      <label>
        Material
        <select
          value={line.materialId}
          onChange={(e) => change({ ...line, materialId: e.target.value })}
          required
        >
          <option value="">Choose material</option>
          {STOCK_MATERIALS.map((m) => (
            <option value={m.id} key={m.id}>
              {materialLabel(m.id)}
            </option>
          ))}
        </select>
      </label>
      {(
        [
          ["widthIn", "Width (in)"],
          ["heightIn", "Height (in)"],
          ["thicknessMm", "Thickness (mm)"],
          ["quantity", "Sheets"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <Input
            type="number"
            step={key === "quantity" ? 1 : 0.001}
            min={key === "quantity" ? 1 : 0.1}
            max={key === "quantity" ? 10000 : 120}
            required
            value={line[key] || ""}
            onChange={(e) => change({ ...line, [key]: Number(e.target.value) })}
          />
        </label>
      ))}
    </div>
  );
}
type Draft = { name: string; digest: string; reference: string; lines: Reading[]; text: string };
type Operation = Extract<InventoryAction, { kind: "add" | "set" | "use" }>;
function applyPractice(base: Stock, ops: Operation[], keys: string[]) {
  const next = structuredClone(base);
  if (keys.some((k) => next.imports.includes(k)))
    throw Error("Already imported. Your practice inventory is unchanged.");
  for (const op of ops) {
    const id =
      op.kind === "add"
        ? [
            op.materialId,
            Math.min(op.widthIn, op.heightIn),
            Math.max(op.widthIn, op.heightIn),
            op.thicknessMm,
          ].join(":")
        : op.itemId;
    let item = next.items.find((i) => i.id === id);
    if (!item && op.kind === "add") {
      item = { ...op, id, quantity: 0, reserved: 0, updatedAt: Date.now() };
      next.items.unshift(item);
    }
    if (!item) throw Error("Choose a material.");
    const before = item.quantity;
    const after =
      op.kind === "set" ? op.quantity : before + (op.kind === "add" ? op.quantity : -op.quantity);
    if (after < 0 || after > 10000) throw Error("Stock must be between 0 and 10,000.");
    item.quantity = after;
    next.changes.unshift({
      id: nonce(),
      itemId: id,
      operation: op.kind,
      before,
      after,
      actorId: "local",
      username: "You",
      note: op.note,
      createdAt: Date.now(),
    });
  }
  next.imports.push(...keys);
  localStorage.setItem(storage, JSON.stringify(next));
  return next;
}
export default function Inventory() {
  const [practice, mode] = useState<boolean>();
  const [data, set] = useState(empty),
    [filter, search] = useState(""),
    [pick, choose] = useState("");
  const [adjust, operation] = useState<"add" | "use" | "set">("add"),
    [manual, edit] = useState<Received>({
      ...blank,
      widthIn: 12,
      heightIn: 12,
      thicknessMm: 3.175,
      quantity: 1,
    });
  const [draft, review] = useState<Draft>(),
    [busy, working] = useState(""),
    [error, warn] = useState(""),
    [message, say] = useState("");
  const [auto, automatic] = useState(true);
  const [retry, remember] = useState<{ json: string; id: string }>();
  const current = data.items.find((i) => i.id === pick);
  const filtered = data.items.filter((i) => matchesStock(stockLabel(i), filter));
  const available = data.items.reduce((n, i) => n + i.quantity - i.reserved, 0);
  const held = data.items.reduce((n, i) => n + i.reserved, 0);
  const count = Boolean(busy) || practice === undefined;
  async function reload() {
    const result = await request({ kind: "overview" });
    set({ items: result.items, changes: result.changes || [], imports: [] });
  }
  useEffect(() => {
    void (async () => {
      try {
        const session = await (await fetch("/api/admin/session")).json();
        if (session.organizer) {
          mode(false);
          await reload();
        } else {
          mode(true);
          set(JSON.parse(localStorage.getItem(storage) || "null") ?? empty);
        }
      } catch {
        warn("Stock unavailable. Reload to try again.");
      }
    })();
  }, []);
  async function run(label: string, fn: () => Promise<void>) {
    if (count) return;
    working(label);
    warn("");
    say("");
    try {
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Unable to read this file.");
    } finally {
      working("");
    }
  }
  async function save(ops: Operation[], purchase?: Purchase) {
    if (practice === undefined) throw Error("Wait for inventory to load.");
    const action = ops[0];
    if (practice)
      set(
        applyPractice(
          JSON.parse(localStorage.getItem(storage) || "null") ?? empty,
          ops,
          purchase ? [purchase.digest, ...(purchase.reference ? [purchase.reference] : [])] : [],
        ),
      );
    else {
      if (purchase) await request({ kind: "receipt", purchase });
      else {
        const json = JSON.stringify(action),
          id = retry?.json === json ? retry.id : nonce();
        remember({ json, id });
        await request({ action, interactionId: id });
      }
      remember(undefined);
    }
    choose("");
    search("");
    review(undefined);
    operation("add");
    say(
      (practice ? "Practice · " : "") +
        (purchase
          ? ops.reduce((n, o) => n + o.quantity, 0) +
            " sheets added from " +
            (purchase.reference || "receipt")
          : "Stock updated."),
    );
    if (!practice)
      try {
        await reload();
      } catch {
        warn("Saved. Reload to refresh the stock list.");
      }
  }
  async function receive(d: Draft) {
    const parsed = purchaseSchema.safeParse({
      digest: d.digest,
      reference: d.reference,
      items: d.lines.map((l) => l.item),
    });
    if (!parsed.success)
      throw Error("Check the reference, material, dimensions and quantity on every row.");
    const p = parsed.data;
    await save(
      p.items.map((item) => ({
        ...item,
        kind: "add",
        note: "Receipt " + (p.reference || p.digest.slice(0, 8)),
      })),
      p,
    );
  }
  async function upload(file: File) {
    review(undefined);
    const { text, scanned } = await extractReceipt(file, working);
    const parsed = readReceipt(text);
    const next = {
      text,
      name: file.name,
      reference: parsed.reference,
      digest: await fingerprint(file),
      lines: parsed.items.length ? parsed.items : [{ raw: "", item: blank, uncertain: true }],
    };
    review(next);
    if (!parsed.uncertain && !scanned && auto) await receive(next);
    else
      say(
        scanned
          ? "Check the scanned text before adding stock."
          : "Review the lines below. Nothing has been added yet.",
      );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget),
      note = String(values.get("note") || "");
    const quantity = Number(values.get("quantity"));
    void run("Updating stock", async () => {
      const action: Operation = current
        ? adjust === "add"
          ? {
              ...blank,
              materialId: current.materialId,
              widthIn: current.widthIn,
              heightIn: current.heightIn,
              thicknessMm: current.thicknessMm,
              kind: "add",
              quantity,
              note,
            }
          : { kind: adjust, itemId: current.id, quantity, note }
        : { ...manual, kind: "add", note };
      if ((!practice || action.kind === "add") && !inventoryActionSchema.safeParse(action).success)
        throw Error("Check the material, dimensions and count.");
      if (
        adjust !== "add" &&
        !window.confirm(
          adjust === "set"
            ? "Set this stock count to " + quantity + "?"
            : "Record " + quantity + " sheets used?",
        )
      )
        return;
      await save([action]);
    });
  }
  return (
    <main className="kb-page">
      <header className="kb-title">
        <div>
          <h1>Material stock</h1>
          <p>Track acrylic sheets and stamp rubber.</p>
        </div>
        <Status active={practice === false}>
          {practice === undefined
            ? "Loading stock"
            : practice
              ? "Practice · This browser only"
              : "Shared inventory"}
        </Status>
      </header>
      <BackToDraft />
      {practice && (
        <p className="kb-notice">
          Changes stay in this browser. Shared stock requires organizer sign-in.
        </p>
      )}
      {error && (
        <p role="alert" className="kb-notice bad">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="kb-notice">
          {message}
        </p>
      )}
      <fieldset disabled={count} className="kb-work">
        {!draft ? (
          <div className="kb-columns">
            <div className="kb-stack">
              <Panel
                title="Inventory"
                action={
                  <Button
                    size="sm"
                    onClick={() => {
                      choose("");
                      operation("add");
                      edit({
                        ...blank,
                        widthIn: 12,
                        heightIn: 12,
                        thicknessMm: 3.175,
                        quantity: 1,
                      });
                      document.getElementById("adjust-stock")?.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    <Icon name="plus" />
                    New material
                  </Button>
                }
              >
                <div className="kb-counts">
                  {[
                    [available, "Available"],
                    [held, "Reserved"],
                    [data.items.length, "Materials"],
                  ].map(([n, label]) => (
                    <div key={label}>
                      <strong>{n}</strong>
                      <span>{label}</span>
                    </div>
                  ))}
                </div>
                <Input
                  aria-label="Search stock"
                  type="search"
                  value={filter}
                  placeholder="Search by color, finish or dimensions"
                  onChange={(e) => search(e.target.value)}
                />
                <div className="kb-table">
                  <div className="kb-row">
                    <span>Material</span>
                    <span>On hand</span>
                    <span>Reserved</span>
                    <span>Free</span>
                  </div>
                  {filtered.map((i) => (
                    <Button
                      variant="ghost"
                      key={i.id}
                      className="kb-row"
                      aria-pressed={pick === i.id}
                      onClick={() => {
                        choose(i.id);
                        operation("add");
                        warn("");
                        say("");
                      }}
                    >
                      <span>
                        <i
                          className="kb-swatch"
                          style={{ background: stockMaterial(i.materialId)?.color }}
                        />
                        <span>
                          {materialLabel(i.materialId)}
                          <small>
                            {i.widthIn} × {i.heightIn} in · {thicknessLabel(i.thicknessMm)}
                          </small>
                        </span>
                      </span>
                      <span>{i.quantity}</span>
                      <span>{i.reserved}</span>
                      <strong>{i.quantity - i.reserved}</strong>
                    </Button>
                  ))}
                  {!filtered.length && (
                    <div className="kb-blank">
                      <Icon name="grid" />
                      <strong>{filter ? "No matching material" : "No sheets yet"}</strong>
                      <p>
                        {filter
                          ? "Try another color or size."
                          : "Upload a receipt or add a material to start."}
                      </p>
                    </div>
                  )}
                </div>
              </Panel>
              <Panel
                title="Stock history"
                action={
                  current ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        choose("");
                        operation("add");
                      }}
                    >
                      All materials
                    </Button>
                  ) : undefined
                }
              >
                {data.changes
                  .filter((x) => !current || x.itemId === current.id)
                  .slice(0, 10)
                  .map((change) => (
                    <div className="stock-change" key={change.id}>
                      <div>
                        {materialLabel(
                          data.items.find((i) => i.id === change.itemId)?.materialId || "",
                        )}
                        <small>
                          {new Date(change.createdAt).toLocaleDateString()} · {change.username} ·{" "}
                          {change.note.replace(/ · [a-f0-9]{64}$/, "") || change.operation}
                        </small>
                      </div>
                      <span>
                        {change.before} → {change.after}
                      </span>
                    </div>
                  ))}
                {!data.changes.some((x) => !current || x.itemId === current.id) && (
                  <p>No recent changes.</p>
                )}
              </Panel>
            </div>
            <div className="kb-stack">
              <Panel title="Import receipt">
                <label
                  className="kb-drop"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files[0];
                    if (file) void run("Reading receipt", () => upload(file));
                  }}
                >
                  <Icon name="upload" />
                  <strong>{busy || "Drop receipt or choose file"}</strong>
                  <small>PDF, image, CSV or text · Up to 15 MB</small>
                  <input
                    id="receipt-upload"
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf,.txt,.csv"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void run("Reading receipt", () => upload(file));
                    }}
                  />
                </label>
                <label className="kb-check">
                  <input
                    type="checkbox"
                    checked={auto}
                    onChange={(e) => automatic(e.target.checked)}
                  />
                  Auto-add clear receipts
                </label>
                <p>
                  Scans and uncertain matches wait for review. Original files stay on this device.
                </p>
              </Panel>
              <div id="adjust-stock">
                <Panel
                  title={current ? "Adjust stock" : "New material"}
                  action={
                    current ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          choose("");
                          operation("add");
                        }}
                      >
                        Cancel
                      </Button>
                    ) : undefined
                  }
                >
                  <form
                    onSubmit={submit}
                    className="kb-stack"
                    key={(current?.id || "new") + adjust + message}
                  >
                    {current ? (
                      <>
                        <strong>{stockLabel(current)}</strong>
                        <div className="kb-segments">
                          {(["add", "use", "set"] as const).map((op, i) => (
                            <Button
                              key={op}
                              aria-pressed={op === adjust}
                              onClick={() => operation(op)}
                            >
                              {["Add", "Use", "Set total"][i]}
                            </Button>
                          ))}
                        </div>
                        <label>
                          {adjust === "set" ? "New total" : "Sheets"}
                          <Input
                            name="quantity"
                            type="number"
                            min={adjust === "set" ? 0 : 1}
                            max={10000}
                            step={1}
                            defaultValue={adjust === "set" ? current.quantity : 1}
                            required
                          />
                        </label>
                      </>
                    ) : (
                      <Line line={manual} change={edit} />
                    )}
                    <label htmlFor="stock-note">
                      Note
                      <Input
                        id="stock-note"
                        name="note"
                        maxLength={200}
                        placeholder="Optional reason"
                      />
                    </label>
                    <Button variant="primary" type="submit" loading={busy === "Updating stock"}>
                      {adjust === "set"
                        ? "Set stock"
                        : adjust === "use"
                          ? "Record use"
                          : "Add stock"}
                    </Button>
                  </form>
                </Panel>
              </div>
            </div>
          </div>
        ) : (
          <Panel
            title="Review receipt"
            action={
              <Button
                onClick={() => {
                  review(undefined);
                  say("");
                  warn("");
                }}
              >
                Cancel
              </Button>
            }
          >
            <p>
              {draft.name} · Check each row against the original. Remove anything that isn’t a
              sheet.
            </p>
            <details>
              <summary>Extracted text</summary>
              <pre className="stock-text">{draft.text}</pre>
            </details>
            <label htmlFor="stock-reference">
              Order or invoice number
              <Input
                id="stock-reference"
                value={draft.reference}
                onChange={(e) => review({ ...draft, reference: e.target.value.toUpperCase() })}
                placeholder="Optional"
              />
            </label>
            {draft.lines.map((l, i) => (
              <div key={i} className="receipt-line">
                <div className="kb-card-header">
                  <small>{l.raw || "Manual entry"}</small>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      review({ ...draft, lines: draft.lines.filter((_, j) => j !== i) })
                    }
                  >
                    Remove
                  </Button>
                </div>
                <Line
                  line={l.item}
                  change={(item) =>
                    review({
                      ...draft,
                      lines: draft.lines.map((o, j) => (i === j ? { ...l, item } : o)),
                    })
                  }
                />
              </div>
            ))}
            <div className="kb-actions">
              <Button
                onClick={() =>
                  review({
                    ...draft,
                    lines: [...draft.lines, { raw: "", item: blank, uncertain: true }],
                  })
                }
              >
                Add line
              </Button>
              <Button
                variant="primary"
                disabled={
                  !draft.lines.length ||
                  draft.lines.some((l) => !receivedItem.safeParse(l.item).success)
                }
                onClick={() => void run("Receiving stock", () => receive(draft))}
              >
                Add {draft.lines.reduce((n, l) => n + l.item.quantity, 0)} sheets
              </Button>
            </div>
          </Panel>
        )}
      </fieldset>
    </main>
  );
}
