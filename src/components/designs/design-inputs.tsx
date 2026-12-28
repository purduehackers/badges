"use client";

import { svgImage } from "@/components/design-preview";
import Image from "next/image";
import { Icon } from "@/components/ph/icon";
import { Button, Input } from "@/components/ui/controls";
import { Field } from "@/components/ph/field";
import {
  materialDescription,
  materialLabel,
  ACRYLIC_MATERIALS,
  DEFAULT_MATERIAL_ID,
} from "@/lib/materials";
import {
  type DesignCatalog,
  type DesignChecks,
  type DesignPair,
  type DesignSheet,
  type DesignUpload,
} from "@/lib/designs";
import { matchesStock, stockLabel } from "@/workflow/inventory-contracts";
import {
  criteria,
  type Criterion,
  MAX_CUTTING_SHEETS,
  sheetSizeSchema,
} from "@/workflow/contracts";
import { sheetKey } from "@/workflow/sheets";
import { ACRYLIC_THICKNESS_MM } from "@/workflow/policy";
import { sheetInput } from "@/lib/designs";
import { useState } from "react";

export function DesignFiles({
  files,
  checks,
  busy,
  locked,
  onUpload,
}: {
  files: Partial<DesignPair>;
  checks?: DesignChecks;
  busy: boolean;
  locked?: boolean;
  onUpload(role: Criterion, file: DesignUpload): void;
}) {
  const [error, setError] = useState("");
  return (
    <>
      <div className="design-pair">
        {criteria
          .filter((role) =>
            locked ? Boolean(files[role]) : role === "badge" || !files.stampSkipped,
          )
          .map((role) => (
            <section className="design-upload" key={role}>
              <label className="ph-subheadline" htmlFor={`upload-${role}`}>
                {role === "badge" ? "Badge SVG" : "Stamp SVG"}
              </label>
              <div className="kb-drop">
                {!files[role] && <Icon name="upload" />}
                <strong className="file-name">
                  {files[role]?.name ?? `Drop ${role} SVG or choose file`}
                </strong>
                {files[role] && (
                  <Image
                    className="upload-art"
                    src={checks?.[role]?.preview || svgImage(files[role]!.svg)}
                    alt={`${role} artwork`}
                    width={420}
                    height={420}
                    unoptimized
                  />
                )}
                <input
                  id={`upload-${role}`}
                  aria-label={role === "badge" ? "Badge SVG" : "Stamp SVG"}
                  type="file"
                  accept=".svg,image/svg+xml"
                  disabled={busy || locked}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setError("");
                    void file
                      .text()
                      .then((svg) => onUpload(role, { name: file.name, svg }))
                      .catch(() => setError(`Could not open ${file.name}. Upload it again.`));
                  }}
                />
              </div>
              <p className="help">
                {role === "badge"
                  ? "Your finished design, with red cutting lines."
                  : "Upload unmirrored. Black areas engrave away."}
              </p>
            </section>
          ))}
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {checks && <CheckResults checks={checks} />}
    </>
  );
}

export function CheckResults({ checks }: { checks: DesignChecks }) {
  return (
    <div className="design-pair">
      {criteria
        .filter((role) => checks[role])
        .map((role) => (
          <section key={role} className="qa-results">
            <h2>{role === "badge" ? "Badge" : "Stamp"} file checks</h2>
            <ul>
              {checks[role]!.checks.map((check) => (
                <li key={check.id}>
                  <span className={check.status === "pass" ? "pass" : "error"}>
                    {check.status === "pass" ? "✓" : "×"}
                  </span>
                  <span>
                    {check.label}
                    {check.guidance && <small>{check.guidance}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}

export function SheetPicker({
  catalog,
  sheets,
  onChange,
  busy,
}: {
  catalog: DesignCatalog;
  sheets: DesignSheet[];
  onChange(sheets: DesignSheet[]): void;
  busy: boolean;
}) {
  const [search, setSearch] = useState("");
  return (
    <section className="sheet-picker">
      <h2>Acrylic sheets</h2>
      <p className="help">Choose the sheets you have. You can mix colors and sizes.</p>
      {catalog.stock.length > 0 && (
        <>
          <Input
            aria-label="Search acrylic inventory"
            type="search"
            placeholder="Search by color or size…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <ul className="stock-list">
            {catalog.stock
              .filter((item) => matchesStock(stockLabel(item), search))
              .map((item) => {
                const selected = sheets.find(
                  (s) => sheetKey(s) === sheetKey({ ...item, material: item }),
                );
                return (
                  <li key={item.id}>
                    <label htmlFor={`stock-${item.id}`}>
                      <strong>
                        {materialLabel(item.materialId)} · {item.widthIn} × {item.heightIn} in
                      </strong>
                      <small>{item.quantity - item.reserved} available</small>
                    </label>
                    <Input
                      id={`stock-${item.id}`}
                      type="number"
                      min={0}
                      max={Math.min(MAX_CUTTING_SHEETS, Math.max(0, item.quantity - item.reserved))}
                      value={selected?.quantity ?? 0}
                      disabled={busy}
                      onChange={(e) => {
                        const next = sheets.filter((s) => s !== selected);
                        const quantity = Number(e.target.value);
                        if (quantity > 0)
                          next.push({
                            widthIn: item.widthIn,
                            heightIn: item.heightIn,
                            quantity,
                            material: {
                              materialId: item.materialId,
                              thicknessMm: item.thicknessMm,
                            },
                          });
                        onChange(next);
                      }}
                    />
                  </li>
                );
              })}
          </ul>
        </>
      )}
      {sheets.length > 0 && (
        <ul className="selected-sheets">
          {sheets.map((sheet, index) => (
            <li key={index}>
              <span>
                {sheet.quantity} × {materialDescription(sheet.material)} · {sheet.widthIn} ×{" "}
                {sheet.heightIn} in
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onChange(sheets.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary>Enter sheet dimensions manually</summary>
        <ManualSheet busy={busy} onAdd={(sheet) => onChange([...sheets, sheet])} />
      </details>
    </section>
  );
}

function ManualSheet({ busy, onAdd }: { busy: boolean; onAdd(sheet: DesignSheet): void }) {
  const [materialId, setMaterial] = useState(DEFAULT_MATERIAL_ID);
  const [width, setWidth] = useState("12"),
    [height, setHeight] = useState("12"),
    [quantity, setQuantity] = useState("1");
  const parsed = sheetInput.safeParse({
    widthIn: Number(width),
    heightIn: Number(height),
    quantity: Number(quantity),
    material: { materialId, thicknessMm: ACRYLIC_THICKNESS_MM },
  });
  return (
    <div className="manual-sheet">
      <Field label="Acrylic" htmlFor="sheet-material">
        <select
          id="sheet-material"
          value={materialId}
          onChange={(e) => setMaterial(e.target.value)}
        >
          {ACRYLIC_MATERIALS.map((m) => (
            <option key={m.id} value={m.id}>
              {materialLabel(m.id)}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-row">
        <Field label="Width (in)" htmlFor="sheet-width">
          <Input
            id="sheet-width"
            type="number"
            min={sheetSizeSchema.shape.widthIn.minValue ?? undefined}
            max={sheetSizeSchema.shape.widthIn.maxValue ?? undefined}
            step="0.01"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
        </Field>
        <Field label="Height (in)" htmlFor="sheet-height">
          <Input
            id="sheet-height"
            type="number"
            min={sheetSizeSchema.shape.widthIn.minValue ?? undefined}
            max={sheetSizeSchema.shape.widthIn.maxValue ?? undefined}
            step="0.01"
            value={height}
            onChange={(e) => setHeight(e.target.value)}
          />
        </Field>
        <Field label="Quantity" htmlFor="sheet-quantity">
          <Input
            id="sheet-quantity"
            type="number"
            min="1"
            max={MAX_CUTTING_SHEETS}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
      </div>
      <Button
        variant="outline"
        disabled={busy || !parsed.success}
        onClick={() => parsed.success && onAdd(parsed.data)}
      >
        Add sheets
      </Button>
    </div>
  );
}
