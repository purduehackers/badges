import { expect, test } from "bun:test";
import {
  workshopLink,
  preserveWorkshopLink,
  receiveWorkshopLink,
  takeWorkshopClaim,
} from "./workshop-link.ts";

const id = "ad9ba9f0-a493-4c38-af69-d794888c522e";
const digest = "d".repeat(64);

test("draft links preserve revision zero and are distinct from confirmed handoffs", () => {
  for (const version of [0, 18]) {
    expect(workshopLink(`#draft=${id}:${version}`)).toEqual({ kind: "draft", id, version });
  }
  expect(workshopLink("#handoff=" + digest)).toEqual({ kind: "open", id: digest });
});

test("OAuth restores neither redirects nor ambiguous workshop fragments", () => {
  for (const hash of [
    "#handoff=" + id,
    "#draft=" + id,
    "#draft=" + digest + ":1",
    "#draft=" + id + ":-1",
    "#draft=" + id + ":01",
    "#draft=" + id + ":9007199254740992",
    "#draft=" + id + ":1?redirect=/elsewhere",
    "#handoff=" + digest + "&token=hidden",
    "#draft=" + "-".repeat(36) + ":1",
    "https://host/admin#draft=" + id + ":1",
  ])
    expect(workshopLink(hash)).toBeUndefined();
});

const token = "-_A" + "Z".repeat(40);
function browser(hash: string) {
  const location = { hash, pathname: "/admin" };
  const values = new Map<string, string>();
  return {
    location,
    history: {
      state: null,
      replaceState(_state: unknown, _unused: string, url?: string | URL | null) {
        if (!url) throw Error("Expected a local workshop URL.");
        const next = new URL(url, "https://badges.test");
        expect(next.origin + next.pathname + next.search).toBe("https://badges.test/admin");
        location.hash = next.hash;
      },
    },
    sessionStorage: {
      getItem(key: string) {
        return values.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        values.set(key, value);
      },
      removeItem(key: string) {
        values.delete(key);
      },
    },
  };
}

test("private links leave the address bar immediately and survive only the ID redirect", () => {
  const page = browser("#claim=" + token);
  const pending = receiveWorkshopLink(page);
  expect(page.location.hash).toBe("");
  expect(pending?.kind).toBe("claim");
  expect(JSON.stringify(pending)).not.toContain(token);
  expect(receiveWorkshopLink(page)).toEqual(pending);
  expect(page.sessionStorage.getItem("badge-handoff")).toBeNull();
  preserveWorkshopLink(page);
  expect(page.sessionStorage.getItem("badge-handoff")).toEndWith(":" + token);
  expect(receiveWorkshopLink(page)).toEqual(pending);
  expect(page.sessionStorage.getItem("badge-handoff")).toBeNull();
  expect(takeWorkshopClaim(page)).toBe(token);
  expect(takeWorkshopClaim(page)).toBeUndefined();
});

test("expired claims and malformed fragments are scrubbed without restoration", () => {
  const page = browser("");
  for (const expires of [Date.now() - 1, Date.now() + 600_000]) {
    page.sessionStorage.setItem("badge-handoff", expires + ":" + token);
    expect(receiveWorkshopLink(page)).toBeUndefined();
    expect(page.sessionStorage.getItem("badge-handoff")).toBeNull();
    expect(takeWorkshopClaim(page)).toBeUndefined();
  }
  for (const suffix of [token.slice(1), token + "X", token + "&redirect=/", token.slice(1) + "="]) {
    page.location.hash = "#claim=" + suffix;
    expect(receiveWorkshopLink(page)).toBeUndefined();
    expect(page.location.hash).toBe("");
    expect(takeWorkshopClaim(page)).toBeUndefined();
  }
});

test("an organizer's public handoff link survives sign-in without a private token", () => {
  const page = browser("#handoff=" + digest);
  preserveWorkshopLink(page);
  page.location.hash = "";
  expect(receiveWorkshopLink(page)).toEqual({ kind: "open", id: digest });
  expect(page.location.hash).toBe("#handoff=" + digest);
  expect(page.sessionStorage.getItem("badge-handoff")).toBeNull();
  expect(takeWorkshopClaim(page)).toBeUndefined();
});
