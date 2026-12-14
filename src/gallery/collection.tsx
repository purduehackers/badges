"use client";
import Image from "next/image";
import { useState, useRef, useEffect } from "react";
import { Turntable } from "./turntable";
import { Icon } from "@/components/ph/icon";
import catalog from "./catalog.json";
import "./collection.css";

export type Entry = (typeof catalog.entries)[number] & { revision?: string };
const size = 12;

const dateOf = (e: Entry) =>
  new Date(e.date + "T12:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const lite = (e: Entry) => e.version.startsWith("hack-lite");
const title = (e: Entry) =>
  lite(e) ? "Hack Lite " + e.date.slice(0, 4) : "Hack Night " + e.version;
function fileLabel(name: string) {
  if (name.includes("sheet"))
    return name.includes("outline") ? "Outline sheet" : name.includes("-2") ? "Sheet 2" : "Sheet";
  if (name === "unclassified.svg") return "Unclassified";
  if (name.includes("back"))
    return name
      .replace(/^.*back/, "Back")
      .replace("-", " ")
      .split(".")[0];
  if (name.includes("variants")) return "Variant " + name.split("-").at(-1)?.split(".")[0];
  return name === "stamp.svg" ? "Stamp" : name.endsWith("png") ? "Preview" : "Badge";
}
function searchText(e: Entry) {
  return [
    title(e),
    e.slug,
    dateOf(e),
    e.date,
    ...e.designers,
    ...e.contributors.map((c) => c.username),
  ]
    .join(" ")
    .toLowerCase();
}
const repo = "https://github.com/purduehackers/badge-designs";
export function Collection({ additions }: { additions: Entry[] }) {
  const [entries] = useState<Entry[]>(() =>
    [...additions, ...catalog.entries].sort((a, b) => b.date.localeCompare(a.date)),
  );
  const years = [...new Set(entries.map((e) => e.date.slice(0, 4)))];
  const data = entries.map(searchText);
  const [query, setQuery] = useState(""),
    [year, setYear] = useState(""),
    [index, setIndex] = useState(0),
    [asset, setAsset] = useState(0);
  const search = useRef<HTMLInputElement>(null),
    detail = useRef<HTMLElement>(null);
  const results = entries.filter(
    (e, i) =>
      e.date.startsWith(year) &&
      query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((word) => data[i].includes(word.replace(/^@/, ""))),
  );
  const active = results[index],
    start = Math.floor(index / size) * size;
  const total = results.length;
  const file = active?.assets[asset] || active?.assets[0];
  function select(i: number, scroll = false) {
    setAsset(0);
    setIndex(i);
    if (scroll && window.matchMedia("(max-width: 850px)").matches)
      detail.current?.scrollIntoView({ block: "start" });
  }
  useEffect(() => {
    function read() {
      const v = location.hash.slice(1);
      const i = entries.findIndex((e) => e.version === v);
      if (i >= 0) {
        setQuery("");
        setYear("");
        setIndex(i);
        setAsset(0);
      }
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [entries]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        search.current?.focus();
      }
      if (total && ["ArrowRight", "ArrowLeft"].includes(e.key)) {
        e.preventDefault();
        setIndex((v) => (v + total + (e.key === "ArrowRight" ? 1 : -1)) % total);
        setAsset(0);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [total]);
  const [copied, setCopied] = useState("");
  return (
    <main className="collection">
      <div className="collection-heading">
        <div>
          <h1>Hack Night badges</h1>
          <p>
            {entries.length} events · {years.at(-1)}–{years[0]}
          </p>
        </div>
        <div className="collection-tools">
          <label className="find">
            <Icon name="search" />
            <input
              aria-label="Search badges or designers"
              type="search"
              ref={search}
              value={query}
              placeholder="Search badges or designers"
              onChange={(e) => {
                setQuery(e.target.value);
                select(0);
              }}
            />
            <kbd>/</kbd>
          </label>
          <select
            aria-label="Year"
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              select(0);
            }}
          >
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <button
            className="shuffle"
            disabled={total < 2}
            onClick={() => select((index + 1 + Math.floor(Math.random() * (total - 1))) % total)}
          >
            Shuffle
          </button>
        </div>
      </div>
      {!active ? (
        <section className="no-matches">
          <h2>No matching badges</h2>
          <button
            onClick={() => {
              setQuery("");
              setYear("");
              select(0);
            }}
          >
            Clear filters
          </button>
        </section>
      ) : (
        <div className="binder">
          <section ref={detail} className="selected-badge" aria-label="Selected badge">
            <Turntable
              key={file.image}
              src={file.image}
              label={title(active) + " · " + fileLabel(file.name)}
            />
            <div className="badge-meta">
              <div className="badge-title">
                <h2 aria-live="polite">{title(active)}</h2>
                <div className="stepper">
                  <button
                    disabled={total < 2}
                    aria-label="Previous badge"
                    onClick={() => select((index + total - 1) % total)}
                  >
                    <Icon name="angle-left" />
                  </button>
                  <button
                    disabled={total < 2}
                    aria-label="Next badge"
                    onClick={() => select((index + 1) % total)}
                  >
                    <Icon name="angle-right" />
                  </button>
                </div>
              </div>
              <p>
                <time dateTime={active.date}>{dateOf(active)}</time> ·{" "}
                {active.designers.length
                  ? "By " + active.designers.join(" + ")
                  : "Designer unknown"}
              </p>
              {active.contributors.map((c) => (
                <p key={c.role}>
                  {c.role === "vector"
                    ? "Vector artwork"
                    : c.role === "stamp"
                      ? "Stamp"
                      : "Revision"}{" "}
                  by {c.username}
                </p>
              ))}
              {active.status && (
                <p className="status">
                  {active.status === "uncut" ? "Uncut design" : "Designer preview only"}
                </p>
              )}
              <div className="asset-line">
                {active.assets.length > 1 ? (
                  <select
                    aria-label="Artwork"
                    value={asset}
                    onChange={(e) => setAsset(Number(e.target.value))}
                  >
                    {active.assets.map((a, i) => (
                      <option key={a.name} value={i}>
                        {fileLabel(a.name)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{fileLabel(file.name)}</span>
                )}
                <a
                  href={
                    repo +
                    "/blob/" +
                    (active.revision ?? catalog.revision) +
                    "/badges/" +
                    active.version +
                    "/" +
                    file.name
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  View {file.name.endsWith("png") ? "PNG" : "SVG"} on GitHub
                </a>
                <button
                  className="share"
                  onClick={async () => {
                    const url = location.origin + "/#" + active.version;
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopied(active.version);
                      setTimeout(() => setCopied(""), 2000);
                    } catch {
                      location.hash = active.version;
                    }
                  }}
                >
                  <Icon name="link" />
                  {copied === active.version ? "Copied" : "Copy link"}
                </button>
              </div>
            </div>
          </section>
          <section className="index" aria-label="All badges">
            <div className="badge-grid">
              {results.slice(start, start + size).map((e, i) => (
                <button
                  key={e.version}
                  aria-pressed={index === start + i}
                  aria-label={title(e)}
                  onClick={() => select(start + i, true)}
                >
                  <Image
                    unoptimized
                    loading="eager"
                    width={150}
                    height={140}
                    alt=""
                    src={e.assets[0].image}
                  />
                  <span>{lite(e) ? "Lite " + e.date.slice(0, 4) : e.version}</span>
                </button>
              ))}
            </div>
            <div className="page-controls">
              <span aria-live="polite">
                {start + 1}–{Math.min(total, start + size)} of {total}
              </span>
              <div className="stepper">
                <button
                  disabled={start === 0}
                  aria-label="Previous page"
                  onClick={() => select(start - size)}
                >
                  <Icon name="angle-left" />
                </button>
                <span>
                  {Math.floor(start / size) + 1} / {Math.ceil(total / size)}
                </span>
                <button
                  disabled={start + size >= total}
                  aria-label="Next page"
                  onClick={() => select(start + size)}
                >
                  <Icon name="angle-right" />
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      <p className="collection-note">
        Preview colors are illustrative.{" "}
        <a href={repo + "/tree/" + catalog.revision + "/badges"}>Browse original artwork</a>
      </p>
    </main>
  );
}
