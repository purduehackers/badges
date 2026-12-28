"use client";

import { Button } from "@/components/ui/controls";
import { Input } from "@/components/ui/controls";

import { Icon } from "@/components/ph/icon";
import Image from "next/image";
import { useState, useRef } from "react";
import { ACRYLIC_MATERIALS, materialLabel } from "@/lib/materials";
import { materialSummary, type ProductionFile, type Release } from "@/lib/ruby-batch";
import { FileThumbnail } from "@/components/design-preview";

export default function RubySelection({
  releases,
  files,
  busy,
  catalogError,
  onRelease,
  onUpload,
  onFiles,
  onReview,
}: {
  releases: Release[];
  files: ProductionFile[];
  busy: boolean;
  catalogError: string;
  onRelease(release: Release): void;
  onUpload(files: File[]): void;
  onFiles(files: ProductionFile[]): void;
  onReview(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const missingMaterial = files.some((file) => file.kind === "badge" && !file.materialId);
  const update = (index: number, values: Partial<ProductionFile>) =>
    onFiles(files.map((file, i) => (i === index ? { ...file, ...values } : file)));
  return (
    <>
      <div className="ruby-selection">
        <aside className="ruby-library kb-card">
          <div className="kb-card-header">
            <h2>Published sets</h2>
            <span className="machine-id">{releases.length}</span>
          </div>
          <Input
            id="ruby-search"
            aria-label="Search published sets"
            type="search"
            placeholder="Find a Hack Night…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {catalogError && <p className="ruby-help">{catalogError}</p>}
          <ul className="ruby-release-list">
            {releases
              .filter((release) =>
                `Hack Night ${release.version}`.toLowerCase().includes(search.toLowerCase()),
              )
              .map((release) => {
                const added = files.some((file) => file.version === release.version);
                return (
                  <li key={release.version}>
                    <Button
                      variant="ghost"
                      className="ruby-release"
                      disabled={busy || added}
                      onClick={() => onRelease(release)}
                    >
                      <span className="ruby-release-art">
                        {release.badgeImage ? (
                          <Image
                            src={release.badgeImage}
                            alt=""
                            width={68}
                            height={68}
                            unoptimized
                          />
                        ) : (
                          <span>{release.version}</span>
                        )}
                      </span>
                      <span>
                        <strong>Hack Night {release.version}</strong>
                        <small>{release.files.length} cutting files</small>
                      </span>
                      <span className="ruby-release-add">{added ? "Added" : "+"}</span>
                    </Button>
                  </li>
                );
              })}
          </ul>
          {releases.length > 0 &&
            !releases.some((release) =>
              `Hack Night ${release.version}`.toLowerCase().includes(search.toLowerCase()),
            ) && <p className="ruby-help">No matching designs.</p>}
        </aside>
        <section className="ruby-batch-selection kb-card" aria-label="Selected cutting files">
          <div className="kb-card-header">
            <h2>
              Cutting files <span>{files.length || ""}</span>
            </h2>
            <Button disabled={busy} onClick={() => input.current?.click()}>
              <Icon name="upload" />
              Upload SVGs
            </Button>
            <input
              ref={input}
              id="cutting-uploads"
              aria-label="Upload cutting SVGs"
              type="file"
              hidden
              multiple
              accept=".svg,image/svg+xml"
              disabled={busy}
              onChange={(e) => {
                onUpload(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </div>
          {!files.length && (
            <div
              className="kb-blank drop-batch"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!busy) onUpload(Array.from(e.dataTransfer.files));
              }}
            >
              <Icon name="upload" />
              <strong>Start a batch</strong>
              <p>Choose a published set or drop prepared SVGs here.</p>
              <Button href="/admin" size="sm">
                Create cutting files
              </Button>
            </div>
          )}
          <ul className="ruby-file-list">
            {files.map((file, index) => (
              <li key={`${file.digest}:${file.file.name}`}>
                <div className="ruby-file-thumb">
                  <FileThumbnail file={file} />
                </div>
                <div className="ruby-file-info">
                  <strong title={file.file.name}>{file.file.name}</strong>
                  <p className="ruby-help">{file.dimensions}</p>
                  <div className="ruby-file-options">
                    <label>
                      <span className="ruby-sr-only">File type for {file.file.name}</span>
                      <select
                        aria-label={`File type for ${file.file.name}`}
                        value={file.kind}
                        disabled={busy}
                        onChange={(event) =>
                          update(index, {
                            kind: event.target.value === "stamp" ? "stamp" : "badge",
                            mirrored: event.target.value === "stamp",
                          })
                        }
                      >
                        <option value="badge">Badge sheet</option>
                        <option value="stamp">Stamp</option>
                      </select>
                    </label>
                    {file.kind === "badge" ? (
                      <label>
                        <span className="ruby-sr-only">Acrylic for {file.file.name}</span>
                        <select
                          aria-label={`Acrylic for ${file.file.name}`}
                          value={file.materialId ?? ""}
                          disabled={busy}
                          onChange={(event) =>
                            update(index, { materialId: event.target.value || undefined })
                          }
                        >
                          <option value="">Choose acrylic…</option>
                          {ACRYLIC_MATERIALS.map((material) => (
                            <option key={material.id} value={material.id}>
                              {materialLabel(material.id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <span className="ruby-help">{materialSummary(file)}</span>
                    )}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  className="ruby-icon-button"
                  aria-label={`Remove ${file.file.name}`}
                  disabled={busy}
                  onClick={() => onFiles(files.filter((_, i) => i !== index))}
                >
                  <Icon name="times" />
                </Button>
              </li>
            ))}
          </ul>
          {files.length > 0 && (
            <div className="ruby-step-footer">
              <p>
                {missingMaterial
                  ? "Choose acrylic for each badge sheet."
                  : "Stamp cutting files must already be mirrored."}
              </p>
              <Button
                className="ruby-primary"
                disabled={busy || !files.length || missingMaterial}
                onClick={onReview}
              >
                Review batch
              </Button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
