"use client";
import { useState, useEffect, type FormEvent } from "react";
import { Button } from "@/components/ph/button";
import { Input } from "@/components/ph/input";
import { Field } from "@/components/ph/field";
import { STOCK_MATERIALS, materialLabel } from "@/lib/materials";
import {
  type InventoryAction,
  type InventoryResponse,
  type StockItem,
  stockLabel,
  inventoryResponseSchema,
} from "@/workflow/inventory-contracts";
import { ACRYLIC_THICKNESS_MM } from "@/workflow/policy";
function nonce() {
  return String(
    BigInt(Date.now()) * 1000000n + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000),
  );
}
async function execute(action: InventoryAction, interactionId = nonce()) {
  const r = await fetch("/api/admin/inventory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ interactionId, action }),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Inventory unavailable.");
  return inventoryResponseSchema.parse(data);
}
export default function InventoryPage() {
  const [data, setData] = useState<InventoryResponse>(),
    [selected, select] = useState<StockItem>(),
    [details, describe] = useState<InventoryResponse>(),
    [message, say] = useState(""),
    [busy, setBusy] = useState(false);
  const [retry, remember] = useState<{ json: string; id: string }>();
  const [mode, choose] = useState<"add" | "use" | "set">("add");
  useEffect(() => {
    void execute({ kind: "list", page: 1 })
      .then(setData)
      .catch((e) => say(e.message));
  }, []);
  async function load(action: InventoryAction) {
    setBusy(true);
    say("");
    try {
      const response = await execute(action);
      if (action.kind === "history") {
        describe(response);
        select(response.items[0]);
        choose("use");
      } else setData(response);
    } catch (e) {
      say(e instanceof Error ? e.message : "Cannot load inventory.");
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const quantity = Number(form.get("quantity")),
      note = String(form.get("note"));
    const action: InventoryAction =
      selected && mode !== "add"
        ? { kind: mode, itemId: selected.id, quantity, note }
        : {
            kind: "add",
            materialId: String(form.get("material")),
            quantity,
            widthIn: Number(form.get("width")),
            heightIn: Number(form.get("height")),
            thicknessMm: Number(form.get("thickness")),
            note,
          };
    const json = JSON.stringify(action),
      id = retry?.json === json ? retry.id : nonce();
    if (
      !window.confirm(
        (mode === "set" ? "Set stock to " : mode === "use" ? "Record use of " : "Add ") +
          quantity +
          " sheets · " +
          stockLabel(action.kind === "add" ? action : selected!) +
          "?",
      )
    )
      return;
    remember({ json, id });
    setBusy(true);
    try {
      const result = await execute(action, id);
      remember(undefined);
      select(undefined);
      choose("add");
      describe(undefined);
      say(stockLabel(result.items[0]) + " · " + result.items[0].quantity + " sheets in stock");
      setData(await execute({ kind: "list", page: data?.page || 1 }));
    } catch (e) {
      say(e instanceof Error ? e.message : "Unable to update stock.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="design-workflow">
      <header className="page-heading">
        <h1 className="ph-headline">Inventory</h1>
        <p>Sheet counts, reservations and recent changes.</p>
      </header>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {data && (
        <fieldset disabled={busy}>
          <form
            className="form-row"
            onSubmit={(e) => {
              e.preventDefault();
              const query = String(new FormData(e.currentTarget).get("search"));
              void load(query ? { kind: "suggest", query } : { kind: "list", page: 1 });
            }}
          >
            <Input
              name="search"
              placeholder="Color, thickness or dimensions"
              aria-label="Search stock"
            />
            <Button type="submit">Search</Button>
          </form>
          <ul className="stock-list">
            {data.items.map((item) => (
              <li key={item.id}>
                <button onClick={() => void load({ kind: "history", itemId: item.id })}>
                  {stockLabel(item)}
                </button>
                <span>
                  {item.quantity} total · {item.reserved} reserved
                </span>
              </li>
            ))}
          </ul>
          {data.page && (
            <div className="step-actions">
              <Button
                disabled={data.page <= 1}
                onClick={() => void load({ kind: "list", page: data.page! - 1 })}
              >
                Previous
              </Button>
              <span>
                {data.page} / {data.pages}
              </span>
              <Button
                disabled={data.page === data.pages}
                onClick={() => void load({ kind: "list", page: data.page! + 1 })}
              >
                Next
              </Button>
            </div>
          )}
          <form className="publication" key={selected?.id || "add"} onSubmit={submit}>
            <h2>{selected ? stockLabel(selected) : "Add stock"}</h2>
            {selected ? (
              <>
                <ul>
                  {details?.changes?.map((c) => (
                    <li key={c.id}>
                      {new Date(c.createdAt).toLocaleDateString()} · {c.username} · {c.operation} ·{" "}
                      {c.before} to {c.after} {c.note}
                    </li>
                  ))}
                </ul>
                <select
                  aria-label="Action"
                  value={mode}
                  onChange={(e) => choose(e.target.value === "set" ? "set" : "use")}
                >
                  <option value="use">Record use</option>
                  <option value="set">Set total</option>
                </select>
              </>
            ) : (
              <>
                <select name="material" aria-label="Material">
                  {STOCK_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {materialLabel(m.id)}
                    </option>
                  ))}
                </select>
                <div className="form-row">
                  {["width", "height", "thickness"].map((key) => (
                    <Field
                      key={key}
                      htmlFor={key}
                      label={
                        key === "thickness"
                          ? "Thickness (mm)"
                          : key === "width"
                            ? "Width (in)"
                            : "Height (in)"
                      }
                    >
                      <Input
                        name={key}
                        id={key}
                        type="number"
                        min={0.1}
                        max={120}
                        step={0.001}
                        required
                        defaultValue={key === "thickness" ? ACRYLIC_THICKNESS_MM : 12}
                      />
                    </Field>
                  ))}
                </div>
              </>
            )}
            <Field htmlFor="quantity" label="Sheets">
              <Input
                id="quantity"
                name="quantity"
                type="number"
                min={mode === "set" ? 0 : 1}
                max={10000}
                required
              />
            </Field>
            <Input aria-label="Note" placeholder="Optional note" name="note" maxLength={200} />
            <div className="step-actions">
              {selected && (
                <Button
                  type="button"
                  onClick={() => {
                    select(undefined);
                    choose("add");
                  }}
                >
                  Cancel
                </Button>
              )}
              <Button type="submit">Update stock</Button>
            </div>
          </form>
        </fieldset>
      )}
    </main>
  );
}
