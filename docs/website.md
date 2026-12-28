# Badge website

The website and Discord bot share the SVG inspector, manufacturing exports, material definitions, packing search, and layout audit. Neither client maintains a second set of manufacturing rules.

The shared implementation lives in this repository:

| Responsibility                         | Implementation                                | Consumers                                       |
| -------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| Input limits and data contracts        | `workflow/contracts.ts`, `workflow/policy.ts` | Website forms, API, worker, Discord controls    |
| SVG parsing and local references       | `lib/svg-document.ts`                         | Inspector, renderer, production uploads         |
| Dimensions, bleed, and stamp mirroring | `workflow/manufacturing.ts`                   | Website cutting files and Discord worker        |
| Packing and sheet names                | `workflow/packing.ts`, `workflow/sheets.ts`   | Website and service                             |
| Acrylic and stamp rendering            | `renderer/scene.ts`, `renderer/stamp.ts`      | Viewer, admin review, headless Discord captures |
| Authenticated service protocol         | `workflow/api.ts`, `client.ts`                | Service and Wack Hacker bot                     |

Browser contracts contain no server crypto or environment access. Review hashes and confirmation rules live in `workflow/review.ts`; Discord signatures and scope configuration live in `workflow/wire.ts`. Wack Hacker submits Discord attachments and reads status over HTTP. The workshop handles file checks, sheet layout and publication.

```mermaid
flowchart LR
  Upload[Badge and stamp SVGs] --> Files[Shared SVG checks]
  Files --> Renders[Badge render and stamp impression]
  Renders --> Confirm[Designer confirms designs]
  Confirm --> Plan[Quantity, sheets, and size range]
  Plan --> Pack[Shared packing engine and independent geometry audit]
  Pack --> Download[Download cutting files]
  Download --> Batch[Browser production batch]
  Batch --> Ruby[Import profiles and Ruby queue]
  Batch --> Simulator[Simulated Ruby device]
```

## Collection

`/` opens a gallery of Hack Night and Hack Lite artwork. Search by version, designer or date and select a year. Select the artwork type to browse stamps, alternative faces and layouts. Drag to rotate the preview or switch between Retro, Smooth and Flat. The colors illustrate the artwork. GitHub links open the original files at the exact archive revision used for each event.

The bundled collection works without API credentials. To include future releases between builds, the homepage checks the public `badge-designs` main branch on revalidation. A release needs a sheet, a badge SVG, a PNG preview, and metadata that matches a CMS event. Each new release includes one inert `finish-N.webp` for each distinct material and thickness in the approved layout. The gallery uses those files immediately and falls back to the proof PNG for older releases. A missing or mismatched event stays out of the feed.

To refresh credits, historical art and colored textures, use a clean checkout of [badge-designs](https://github.com/purduehackers/badge-designs) and run `bun run collection ../badge-designs` from this project. Set `PAYLOAD_CMS_API_KEY` to look up new event dates. Commit the regenerated files in `src/gallery` and `public/collection`. The generator uses the actual cut outlines when available and preserves the original SVGs in the archive.

## Design flow

`/admin` accepts a badge SVG and an unmirrored stamp SVG. Choose **Badge only** to explicitly skip the stamp. The upload field determines the role of each file. Choose the Hack Night and acrylic sheets before reviewing the material render. The event catalog and available sheets come from the existing CMS and dedicated badges database. Either source can fail independently; manual event details and sheet sizes remain available.

`POST /api/designs` runs deterministic SVG checks. Failed or unknown checks keep the user on the upload step and explain the required change. Passing checks unlock the designer's visual confirmation: expected version and date, readability, thin connections, and stamp impression. Black in a stamp SVG means rubber removed; the submitted design is unmirrored.

After confirmation, manufacturing chooses a minimum quantity and available sheets. Colors, sheet sizes, and quantities can be mixed. The default size range is 1.8–2.5 inches along the longest side; an explicit larger range supports unusual designs such as swords. The bounded heuristic search attempts a larger size while meeting the minimum, keeps additional copies that fit, and independently audits overlap and the 0.2-inch sheet margin. It does not claim a mathematically optimal nesting.

Generated cutting files preserve the original engraving and red cutting geometry. The stamp export is mirrored and has a 1.5-inch shortest side. Downloads and packing previews do not reserve or deduct inventory, publish to GitHub, or create shortlinks. The separate publication action uses the same service as Discord.

## Sign-in, handoff and publishing

Use the badge service settings in [Service setup](service.md) for the CMS, database, GitHub App and shortlink service. Set `BADGES_PUBLIC_URL`, `ID_CLIENT_ID`, `ID_CLIENT_SECRET` and a separate `BETTER_AUTH_SECRET` on the server. Register `https://badges.purduehackers.com/api/auth/callback/purduehackers` with Purdue Hackers ID. Register the corresponding origin for each review or loopback deployment. Use HTTPS outside loopback.

Better Auth uses the authorization code flow with PKCE and `openid profile roles email`. It verifies the ID token and stores encrypted provider tokens in the badge database. Admin requests recheck the session subject and organizer role with UserInfo. The same confidential client needs the client credentials grant with `directory:roles directory:discord` for the ID directory. The server queries only the Discord account verified by Wack, requires a single active account matching the ID subject, and rechecks the link on subsequent protected actions.

- Anyone can check local designs, arrange sheets, download files and prepare production batches.
- In Discord the submitter requests a private link to their own draft. Each link works once for five minutes. Requesting another replaces the pending link. Confirming locks the artwork, event and sheets and preserves the original Discord credit.
- A verified Badger or organizer can request a private production link for the confirmed handoff. Publication access lasts fifteen minutes and applies only to that design and its batch. Request another link to resume an interrupted batch.
- ID organizers can publish web uploads, open confirmed handoffs and manage stock. Draft artwork remains private to the submitter.

Publication requires a separate confirmation covering credit, the archive, the shortlink and the stock deduction. The server rechecks the event and recomputes the layout from the source SVGs. It saves only a matching layout that meets the minimum quantity. The archive, shortlink and stock operations reuse the badge worker. Retrying a failed operation keeps the batch identity. Browser batches have no Discord message.

## Browser state and production

Local uploads and generated files live in IndexedDB on the current browser. Private drafts and handoffs skip automatic browser saves. Creating a handoff saves a copy of the original SVGs, CMS event, designer and sheet selection in the badge database. Replacing an SVG clears file checks, designer confirmation, and the layout. The production handoff carries the single-badge preview separately from cutting sheets, so a sheet is never rendered as a giant badge. Ruby credentials remain in the separate existing localStorage connection entry; design API requests never include them.

`lib/browser-store.ts` serializes draft and batch reads/writes while preserving their existing database and key names. `lib/ruby-transport.ts` owns Ruby request headers, timeouts, response parsing, and diagnostic redaction. Production and diagnostics use that transport; the simulator implements the same Ruby operations locally.

`/admin/produce` accepts the prepared batch, published releases, or existing cutting files. The saved Ruby connection, upload receipts, cross-tab lock, profile selection, and queue reconciliation remain the production boundary. Production only queues after explicit confirmation. Physical jobs still start from Ruby's Produce screen; the simulated device runs entirely in the browser.

## Stock and receipts

At `/admin/inventory`, organizers can add sheets, record usage or correct a quantity after a physical count. History shows the actor, before and after counts and note. Available sheets exclude reservations. Practice mode saves a separate inventory in this browser.

Drop a PDF, PNG, JPEG, WebP, CSV or text invoice up to 15 MB. The browser reads text with PDF.js and uses Tesseract for images and scanned pages. Clear text orders with a reference and identified materials, quantities, dimensions and thicknesses add stock automatically. Turn off **Auto-add clear receipts** to review every order. Scans and uncertain matches always open the editable review. Check the rows against the receipt before confirming.

Only the structured order, reference and file hash go to shared inventory. The server records all lines in a single transaction and rejects repeat file hashes or references. The original file and extracted text stay on the device.

## Interface

The workshop uses [Kobra](https://kobra.systems/) navigation and compact Base UI controls with the Purdue Hackers typefaces and pixel icons. `scripts/admin-assets.ts` checks the pinned public menu source during installation and builds. A local navigation fallback supports offline use. The script also copies PDF and OCR workers from installed dependencies into the public directory.

The standalone `/viewer` shares the renderer, and existing `/?badge=` links remain valid.

## Following a batch

Choose the event before adding artwork. The checklist links to the event, badge, stamp and sheet selection. **Manage stock** opens inventory. The return link restores the saved draft. When there are practice materials, **Show practice stock** offers their sizes and colors as layout inputs. Publication still checks shared inventory.

Each new layout gets a batch ID. Continuing to Trotec Ruby preserves the event, date, badge count, sheet details and any original artist supplied by a designer handoff. Connecting with prepared files opens batch review. A matching import resumes the queue. Editing the file set clears its original layout summary.

### Matching materials

Each event’s `metadata.json` lists `materials` with an `id`, a `source` of `record`, `photo` or `cutting-sheet`, and optional `artwork` and `thicknessMm`. Use a relative artwork path when a color belongs to a specific design variant. Leave unknown or uncut materials empty. Set `invertedEngraving` on an event if a maker reversed the front design before cutting. Stamps and unclassified files use neutral previews. A corrected record can supersede a cutting file without renaming the original.

The gallery uses stock colors from `src/lib/materials.ts`. Historical finishes in `src/gallery/materials.ts` stay out of current inventory. Search by material or share a particular color using a link such as `/#7.4/transparent-amber`.
