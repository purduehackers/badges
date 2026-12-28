import { handleBadgeRequest } from "../../src/server/api.ts";
import { GET as ready } from "../../src/app/badges/ready/route.ts";

// This process is isolated from the test runner's fetch, credentials and database singleton.
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="1" y="1" width="62" height="62" stroke="red" fill="none"/></svg>';
globalThis.fetch = Object.assign(async (input: RequestInfo | URL, options?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.hostname !== "cdn.discordapp.com" || options?.redirect !== "error")
    throw Error("Unexpected external request");
  return new Response(svg, { headers: { "content-type": "image/svg+xml" } });
}, globalThis.fetch);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    return new URL(request.url).pathname === "/badges/ready"
      ? ready(request)
      : handleBadgeRequest(request);
  },
});
process.env.BADGES_PUBLIC_URL = "https://" + server.url.host;
console.log(JSON.stringify({ origin: server.url.origin, size: svg.length }));
