---
meta:
  contentType: Reference
---

# Configure the badge service

The Next.js deployment serves the collection, workshop, viewer and badge API. Wack Hacker calls authenticated HTTP endpoints. The workshop uses [Purdue Hackers ID with Better Auth](website.md#sign-in-handoff-and-publishing) for user identity and role checks. [The workflow architecture](workflow.md) explains the ownership and confirmation boundaries.

## Commands and processes

Run these commands from the repository root. The `postinstall` script builds the shared JavaScript client and tool schemas for API consumers.

| Command                 | Purpose                                           |
| ----------------------- | ------------------------------------------------- |
| `bun install`           | Install dependencies and build the client exports |
| `bun run dev`           | Run the Next.js viewer                            |
| `bun run build`         | Build the viewer and badge service                |
| `bun run start`         | Serve the built Next.js viewer                    |
| `bun run migrate`       | Apply badge table migrations                      |
| `bun run start:service` | Serve the built badge API, default port `30588`   |
| `bun run typecheck`     | Check TypeScript                                  |
| `bun run lint`          | Run lint with warnings denied                     |
| `bun test`              | Check shared API, SVG, and manufacturing behavior |
| `bunx oxfmt --check .`  | Check formatting                                  |

Vercel runs the Next.js routes on Bun. The standalone Bun server is also available for local development. Both entry points use the same request handler. Linux rendering uses bundled Chromium; macOS needs an installed Chromium executable. Wack Hacker uses `/badges/submit`, `/badges/status` and `/badges/access`. The workshop runs production through the web API.

## Service environment

Set these values in the badge service environment. Keep the API secret identical in the service and Wack Hacker.

| Variable                                                                | Purpose                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| `BADGES_API_SECRET`                                                     | Shared authentication secret, at least 32 characters       |
| `BADGES_PUBLIC_URL`                                                     | Public service origin for signed 3D preview links          |
| `TURSO_DATABASE_URL`                                                    | Badge database URL; local development also accepts `file:` |
| `TURSO_AUTH_TOKEN`                                                      | Turso authentication token when required                   |
| `ID_CLIENT_ID`, `ID_CLIENT_SECRET`                                      | Purdue Hackers ID confidential client                      |
| `BETTER_AUTH_SECRET`                                                    | Independent random secret of at least 32 characters        |
| `PAYLOAD_CMS_API_KEY`                                                   | Read event details and RSVP counts                         |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_INSTALLATION_ID` | GitHub App access to `purduehackers/badge-designs`         |
| `PHACK_TOKEN`                                                           | Create badge shortlinks through the phack.rs API           |
| `PORT`                                                                  | Service port, default `30588`                              |
| `BADGES_CHANNEL_ID`                                                     | Optional Discord channel override for local testing        |
| `BADGE_CHROMIUM_EXECUTABLE_PATH`                                        | Local Chromium executable, required on macOS               |

Set Wack Hacker’s `BADGES_URL` to the same HTTPS origin as `BADGES_PUBLIC_URL`. Use a dedicated `BADGES_API_SECRET` and match `BADGES_CHANNEL_ID` in both services. Register `/api/auth/callback/purduehackers` as the callback on that origin. The [website guide](website.md#sign-in-handoff-and-publishing) lists the required grants.

## State and migrations

Use a dedicated Turso database for badges. Production connects to the `badges` Vercel Marketplace resource; preview and development connect to `badges-preview`. Run migrations against each environment before deploying. Wack Hacker accesses badge state through the API and does not need credentials for either database.

The database stores review state, content-addressed assets, observed Discord messages, audit events, leased jobs, material stock, reservations, inventory changes, publication receipts, hashed workshop claims, and Better Auth accounts and sessions. Migrations 0004 and 0005 add the workshop and sign-in tables. Keep this database durable. The migration runner records each applied file and uses a transaction for its statements. Preview inventory is separate from production stock.

## Materials and production policy

Edit `src/lib/materials.ts` to add or change acrylic options. The website, Discord preview, and stock suggestions read that catalog. Inventory commands track quantities separately.

Edit `src/workflow/policy.ts` for badge sizing and spacing, and `src/workflow/geometry.ts` for the edge margin. The workflow uses ⅛-inch acrylic. Designers can select multiple colors; the preview uses the first selection. Manufacturing starts with one in-stock sheet per selected color, or up to two sheets for a single color. Manufacturers can change sizes and quantities, up to ten sheets per batch. Each sheet retains its material through packing, export, reservation, and deduction. Publication deducts only sheets used in the layout; stamp rubber is tracked manually.

## Wack Devver workshop

The Badges preview and Wack Devver track `codex/wack-eve-mcp-daemon` in their respective GitHub repositories. Push to that branch and verify the matching Git SHA in Vercel. The preview domain `wack-devver-badges.vercel.app` follows the Badges branch and is the only registered workshop origin for Devver. Use Vercel's branch-specific Preview environment for credentials.

Register a confidential Purdue Hackers ID client with `https://wack-devver-badges.vercel.app/api/auth/callback/purduehackers` as its only callback. Enable `openid profile email roles` for sign-in. Grant `directory:roles directory:discord` for the server to match the Discord actor to the signed-in member. Store the client ID and secret as `ID_CLIENT_ID` and `ID_CLIENT_SECRET`. Keep an independent `BETTER_AUTH_SECRET`. The workshop and Wack Devver share a dedicated `BADGES_API_SECRET` and channel `1463772489380401310`.

Open the protected preview in a browser with preview access. Use Devver’s `/badge` in a thread under `#p-wack-hacker`. Follow **Review my artwork**, sign in as the submitter and confirm the artwork, event and sheet choice. A Badger or organizer opens the confirmed design and approves publication. Verify the private download, the stock change and the final Discord card.

Devver stores reviewed files and a digest manifest in the preview database. Downloads require an organizer or a valid grant for the batch. The preview uses its own inventory and never opens a GitHub pull request or creates a public short link. A mixed branch, domain, channel or database configuration stops the workshop before storage access.

## Integration endpoints

Before registering `/badge`, Wack Hacker requests `GET /badges/ready` on the workshop origin. This public check requires the configured HTTPS host, OAuth and publication settings and the migrated database. A ready response contains only `version: 2`, `workshop: true`, `channelId` and `guildId`. Missing settings or tables return HTTP 503. The probe reads the schema without sending credentials, mutating stock or contacting publishing services.

Every `POST /badges/*` endpoint requires the shared bearer secret. `GET /badges/view` instead requires a signed asset, material, and thickness tuple.

For `/badge`, use the schemas in `src/workflow/api.ts` with the following constraints.

- Send `kind: "workshop"` to `/badges/submit`. Use the interaction ID as `messageId`, the member as the principal with `canManufacture: false`, and the badge thread and parent channel as the scope. Include the badge SVG first and an optional stamp SVG second. Each Discord attachment is limited to 2 MiB.
- Query `/badges/status` with the same identity and scope if the acknowledgment is lost. The response identifies the current review, source interaction, revision and step. The bot can retire the previous card when the source changes and ignore revisions it has already displayed.
- For a private workshop link, send `reviewId`, `version`, `threadId`, `sourceMessageId`, `userId`, `actorId` and `canPublish` to `/badges/access`. The designer must request their own draft. After confirmation Wack checks the current Badger or organizer role before requesting production access. Deliver the returned `workshopUrl` in a private reply. Keep this link out of logs and public status.
- An unknown submission returns HTTP 404, an invalid bearer returns HTTP 401, and a conflicting submission returns HTTP 409. Replaying the same interaction cannot create another draft.

The service also exposes the existing tool, control, inventory and worker endpoints for other API consumers. Discord workshop submissions skip automated chat routing, job delivery and production controls.
