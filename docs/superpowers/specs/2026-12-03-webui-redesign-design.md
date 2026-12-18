# Web UI redesign — design

Branch: `feat/webui-redesign-modern-8c55f9`. Approved mockups, committed next to this file:

- `2026-12-03-webui-redesign-mockup-look.html`: three visual directions; the user picked **A, Instrument panel**.
- `2026-12-03-webui-redesign-mockup-theme.html`: Part 1 shows the look in light and dark. Part 2's navigation options
  were superseded by the two mockups below. The theme sub-menu shown there was rejected (see Theme).
- `2026-12-03-webui-redesign-mockup-phone.html`: the phone layout (live list), plus the theme icon's three states.
- `2026-12-03-webui-redesign-mockup-wide.html`: three wide-screen layouts; the user picked **1, Sidebar + dashboard**.

The mockups are fragments written for the brainstorming viewer. They render in a plain browser without the option
frames. All values in them are sample data. Where a mockup and this document disagree, this document wins.

Tags: **(User)** = the user decided it. **(Mockup)** = shown in a mockup the user approved. **(My call)** = I decided
it; the user can overrule it. Anything untagged follows from those.

## Why

The web UI (`p4/components/esp_ot_br_server/frontend/`, 17 HTML pages, about 20 plain JS files, one 52 KB
`style.css`) grew out of Espressif's OTBR example dashboard and still looks like it: Espressif orange, equal-weight
Bootstrap-style cards, long key/value lists in which IPv6 addresses break mid-group, and a long Dashboard scroll. Three
pages (Commissioner, Addresses, Tools) are still the upstream pages. The user wants fresh visuals and a UI that works
on phones (User), built on current UI practice (User).

## Goals

- A new visual identity, the **instrument panel** (User, Mockup):
  - The UI reads like bench equipment.
  - A **status strip** of three lit status lights (Board, Thread, Zigbee), each with a short line, answers "is it
    OK?". It is the one bold element.
  - Everything else is quiet: panels with dense, right-aligned, tabular-number key/value rows and hairline separators.
- **Light and dark theme** (User), switched by **one icon** in the top bar (User):
  - Each click cycles **System → Light → Dark → System**.
  - The icon shows the current state: half-disc, sun, moon (Mockup).
  - The icon's tooltip and accessible name say the current state and what the next click does (Mockup).
  - System is the default and follows `prefers-color-scheme` live (User).
  - The choice is remembered per browser (My call).
  - Neither theme may flash the other theme while a page loads.
- **Phones (under 700 px wide): the live list** (User, Mockup):
  - Home is a grouped list in which every row is a page and shows that page's live value on the right.
  - Tapping a row opens the page with a back arrow in the top bar.
  - The top bar keeps three tiny status lights.
  - Problems and offers sit at the top of the list as coloured rows with an Open link.
  - A "Board OK" row opens the Board page.
- **Wide screens (over 1100 px): sidebar + dashboard** (User, Mockup):
  - The sidebar is the same list without the values. Group names carry status lights, and Firmware carries a dot when
    an update is available.
  - Home is a dashboard: the status strip, the problem/offer rows, then panels (Mockup).
  - Any page is one click away.
- **Tablets (700–1100 px):** the sidebar shrinks to icons with status lights; the dashboard loses a column (Mockup).
- **One page set, one group order on every size** (User, Mockup):

  | Group | Pages |
  | --- | --- |
  | — | Overview, Board |
  | Thread | Network, Topology, Routing, Mesh tools, Console |
  | Zigbee | Coordinator |
  | Hardware | Radios, Ethernet, USB/IP |
  | System | Firmware, Logs, Packet capture, About |

  - **Mesh tools** replaces the upstream Commissioner, Addresses and Tools pages (User-approved playback).
  - **Board** replaces Diagnostics and also holds uptime, last reset and Reboot (User-approved playback).
  - **Zigbee › Coordinator** is a new page holding what the Dashboard's Zigbee section shows today (User-approved
    playback).
- **Status everywhere** (User-approved playback):
  - Every page shows the status strip (wide) or the three tiny lights (phone).
  - The network-settings trial banner, with its countdown and **Keep new settings**, pins above everything on every
    page while a trial runs.
- **Stacks that aren't running** stay in the menu, dimmed, with one line saying which radio to switch (User-approved
  playback). This replaces today's rule that hides the Thread menu.
- **Search:** `/` or Ctrl+K opens a box that jumps to any page by name (User-approved playback). Settings inside pages
  are not indexed in this pass (My call).
- **Nothing is lost** (My call):
  - Every field, button, warning and link the current pages show has a place in the new UI.
  - Every item on today's Dashboard lands on the new Overview, on a page, or both (see "Where the Dashboard's items
    go").
- **A modern build** (User): Preact + Vite + TypeScript, as a single-page app (User picked it over keeping plain JS
  pages and over build-time templated pages).
- **The rules are written down:** `STYLEGUIDE.md` gains a Web UI section (TypeScript, CSS, components, tests, lint),
  enforced by `make lint` and CI (My call; required by the user's global planning rules).
- **The docs match:**
  - `docs/web-ui.md` is rewritten for the new layout.
  - Every screenshot under `docs/images/` that shows the UI is retaken with `tools/docs_screenshots.py`.
  - Docs that name menu paths ("Device > Firmware") are updated.

## Non-goals

- No change to the device API or the Thread REST API beyond two additive changes: the `thread` object in
  `GET /device/status` (see "Thread identity in /device/status") and `uptime_s` there too, so the status strip and
  Overview show uptime without polling `/device/diag` (User, approved 2026-12-03 after Plan 1). Every page otherwise uses the endpoints that exist
  today (`docs/api.md`). The only other server changes are the ones in "Server changes".
- The UI never contacts the internet on its own: no update check unless the Firmware page is open (User).
- No login, no users (User-approved playback).
- No new features beyond the layout, theme and search: pages keep today's functions.
- No translations; the UI stays English.
- No installable app (PWA, service worker, offline cache).
- No change to `wifi_configuration.html` (embedded in the firmware, served by `esp_br_wifi_config.c`).
- No new frontend for the other chips (C6 installer, updater).

## Anti-goals (failure even if it "works")

- The UI fetches anything from the internet: fonts, icons and scripts all ship in the web image (User-approved
  playback; the board often has no internet).
- The rescue path breaks:
  - Overview, Board, Radios, Ethernet, Firmware and Logs must work while the radio is in fault, during a packet
    capture, with Thread stopped, and with no Thread network (today's guarantee, `docs/web-ui.md`, "Device pages keep
    working").
  - These pages use only the `/device/` API, and nothing on them waits on a Thread REST call.
- A behaviour the current page tests pin (`tools/tests/test_*_page.py`, about 15,000 lines) silently disappears. Each
  pinned behaviour is either carried into a new test or listed, with a reason, as intentionally dropped.
- The board gets slower or less reliable:
  - The first load opens more connections than `esp_http_server` serves at once (7 sockets, `ESP_BR_WEB_MAX_OPEN_SOCKETS`).
  - Polling grows beyond what the pages poll today.
- Layout jumps, or a wrong-theme flash, on the board's slow server.
- The web image outgrows its partition (`web_0`/`web_1`, 2 MB each).

## Constraints

- **Storage:**
  - The web UI lives in a SPIFFS partition per OTA slot (`p4/partitions.csv`).
  - `tools/pack_web.py` stores `.html`, `.css` and `.js` gzipped as `<name>.gz`, and the server sends the `.gz` with
    `Content-Encoding: gzip`.
  - SPIFFS object names are at most 32 bytes, counting the leading `/` and the terminating NUL, and including the
    `.gz`.
  - Today's packed image is about 184 KB.
- **Server:** `esp_br_web.c` (vendored, patched; every patch is listed in `p4/components/PATCHES.md`) serves files
  through one wildcard GET handler registered after the API handlers. `/` serves `index.html`.
- **Bundles:** the release bundle carries the web image next to the app (`tools/make_bundle.py`), so a UI change ships
  with an OTA.
- **Docs tooling:**
  - `tools/docs_preview.py` serves the frontend on localhost and answers API calls from a recording of a real board.
    `tools/topology_preview.py` does the same with canned topology data.
  - `tools/docs_screenshots.py` takes the docs screenshots with Playwright from that preview.
- **CI** (`.github/workflows/build.yml`): the host-tests job already installs node 22 for the page tests. The build
  job then reports image sizes.

## Approaches

1. **Same setup, new skin:** plain HTML pages and plain JS, a shared script draws the shell at runtime. Least risk,
   tests survive. But the shell is drawn after load (visible jump on the slow board, no menu if a script fails).
2. **Single-page app, Preact + Vite + TypeScript.** Real components, one shared status store, smooth in-app page
   changes, typed code. Costs: rewriting about 250 KB of page JS and the page-test harness, node becomes a firmware
   build requirement, and the new UI ships as a whole rather than page by page.
3. **Templated pages:** as 1, but `pack_web.py` assembles pages from shared partials at build time. No node, no jump,
   tests keep their harness.

I recommended 3. **The user picked 2** (User).

## Design

### Where the code lives (My call)

- The new frontend is its own project at `p4/web/`: `package.json`, lockfile, `vite.config.ts`, `tsconfig.json`,
  `src/`, `tests/`, `public/` (fonts, favicon).
- It is our code, not vendored, so the repo's styleguide and lint apply.
- When the new UI ships, the old `p4/components/esp_ot_br_server/frontend/` is deleted, except
  `wifi_configuration.html` (embedded by the component's CMake).
- `p4/CMakeLists.txt` builds the web image from `p4/web/`'s build output instead.

### Build (My call)

- The firmware build runs `npm ci` (once per lockfile change) and the Vite production build, then `tools/pack_web.py`
  on the build output, then `spiffs_create_partition_image` as today.
- Node 22 becomes a build requirement:
  - `docs/building.md` says so.
  - The CI build job installs it.
  - `tools/build_all.sh` and `tools/package_release.sh` work unchanged once node is present.
- Output layout:
  - `index.html` at the root.
  - Hashed assets under a short directory, with short hashed file names, so that every packed name, with its `.gz`,
    fits the 32-byte SPIFFS limit.
  - The build fails loudly if a name does not fit; `pack_web.py` already knows the limit.
- Few files:
  - One JS entry chunk and one CSS file.
  - Code splitting only for pages the first screen does not need: the Thread and Zigbee pages are one split chunk
    (amended 2026-12-08 with Plan 3: with every page in the entry chunk the first screen passes its budget), and
    Topology may get its own.
  - Fonts.
  - The first load of a route in the entry chunk needs at most 6 requests (index, JS, CSS, up to 3 font files); a
    route of a split chunk needs one more.
- **Size budget**, enforced in CI by `make sizes` or a test:
  - Packed web image at most 400 KB.
  - JS + CSS needed for the first screen at most 90 KB gzipped.
- The build is deterministic: same sources, same image (`pack_web.py` already strips gzip timestamps).

### Server changes (vendored `esp_br_web.c`, each listed in `PATCHES.md`)

- **Everything under `/ui/`** (User): every page and every UI asset lives under `/ui/`, so no UI path can overlap an
  API or WebSocket route, now or later (`/device/…`, `/node/…`, `/zigbee`, `/metrics`, the Thread GUI's calls). Vite
  builds with base `/ui/`.
  - `GET /` answers 302 to `/ui/`, so the board's address, the mDNS HTTP advert and Home Assistant's link keep
    working.
  - **App routes:** a GET under `/ui/` that matches no file in the image is answered with `index.html` (200), so
    `/ui/thread/routing` reloads and deep links work. Missing files under `/ui/assets/` (or wherever the hashed assets
    go) still get 404. Outside `/ui/` nothing falls back.
- **Old URLs** (My call): a root GET for one of the old page names (`/ethernet.html`, `/index.html`, …) answers 302
  to its new route (`/ui/ethernet`, `/ui/`), so bookmarks and links in old docs and issues keep working. The mapping
  is a fixed table of the 17 old names; anything else outside `/ui/` gets 404 as today.
- **File types** (My call): the wildcard handler today serves only `.html`, `.css` and `.js`. It must also serve
  `.woff2`, `.svg` and `.png` with their content types (fonts and icons), gzipped or not.
- **Caching** (My call):
  - Hashed assets are sent with a long-lived immutable `Cache-Control`.
  - `index.html` is sent with `no-cache`, so a new firmware's UI is picked up at once.

### Routes and pages

| Route | Page | Replaces |
| --- | --- | --- |
| `/ui/` | Overview (dashboard on wide screens, live list on phones) | `index.html` |
| `/ui/board` | Board: status, uptime, last reset, Reboot, load, memory, PSRAM, chip temperature, tasks, lock stats | `diagnostics.html` + Dashboard board hero and "Load and memory" |
| `/ui/thread/network` | Thread network: Home Assistant URL with Copy, dataset, form/join, leader, identifiers, Thread addresses | `network.html` + Dashboard Thread cards |
| `/ui/thread/topology` | Topology | `topology.html` |
| `/ui/thread/routing` | Routing, incl. prefix delegation status | `routing.html` + Dashboard "IPv6 prefix delegation" |
| `/ui/thread/tools` | Mesh tools: commission a joiner, on-mesh prefixes and addresses, ping | `commission.html`, `addresses.html`, `tools.html` |
| `/ui/thread/console` | Console | `console.html` |
| `/ui/zigbee` | Zigbee coordinator | Dashboard Zigbee section (`zigbee.js`) |
| `/ui/radios` | Radios | `radios.html` (+ Dashboard "Radio Co-Processor" card) |
| `/ui/ethernet` | Ethernet: setup, interfaces, TREL, mDNS, hostname, time | `ethernet.html` |
| `/ui/usbip` | USB/IP | `usbip.html` |
| `/ui/firmware` | Firmware | `firmware.html` (+ Dashboard "Board firmware" card) |
| `/ui/logs` | Logs | `logs.html` |
| `/ui/capture` | Packet capture | `capture.html` (+ Dashboard "Packet capture" card) |
| `/ui/about` | About | `about.html` |

The routes are My call; the `/ui/` prefix is the user's. Long pages, such as Ethernet, keep their sections on one page. On wide screens they get an
"on this page" index; on phones, collapsible sections (My call).

### Where the Dashboard's items go

- **Board hero** (status, uptime, last reset, Reboot):
  - The strip's Board segment and the Board page.
  - Overview shows status and uptime.
  - Reboot is only on Board.
- **Radios card:** Overview Hardware panel, Radios page.
- **Ethernet card:** Overview Hardware panel, Ethernet page.
- **Board firmware card** (version, slot, settings storage): Firmware page. Overview shows the version only through
  the update row.
- **Load and memory:** Overview Board panel (CPU, temperature) and the Board page.
- **Border router hero and its problem states:** the strip's Thread segment, plus problem rows on Overview.
- **Thread network card, Identifiers (with PSKc Show), Thread addresses table:** Thread › Network page.
  - Overview's Thread panel shows PAN ID and mesh size.
- **Radio Co-Processor card:** Radios page (per radio) and Firmware page.
- **Home Assistant card:** Overview panel and the top of Thread › Network.
  - Both show the URL with Copy. Its notes and guide link stay on Thread › Network.
- **Prefix delegation:** Routing page; Overview's Routing row on phones.
- **Packet capture card:** Capture page; its row value.
- **Zigbee section** (state, `ws://` URL with Copy, client, network, same-channel warning): Zigbee page.
  - The strip's Zigbee segment and an Overview panel while Zigbee runs.
  - The same-channel warning is also a problem row.
- **Trial banner and offline banner:** global (above every page).

Panel contents on the wide Overview follow the wide mockup. On phones the list rows follow the phone mockup. The
builder may tune which values a row shows within the live-data rule below.

### Thread identity in /device/status (User)

The status strip, the Overview's Thread panel, the Thread list rows and the "Thread and Zigbee on the same channel"
problem row need Thread's identity. No `/device/` endpoint returns it today. The Dashboard reads it from the Thread
GUI's `/get_properties`. The user chose to add it to `/device/status`, so the shell and the rescue pages never call
the Thread GUI.

- New field `thread` in `GET /device/status`:
  - Fields: `role` (`disabled`, `detached`, `child`, `router`, `leader`), `network_name`, `channel`, `pan_id` (as
    `0x`-prefixed hex, like the Dashboard shows it) and `ext_pan_id`.
  - `thread` is `null` while the mode is not `BR_RUNNING`.
  - It is read without blocking: when OpenThread's lock is not free in time, the fields are `null` and `partial: true`
    is set, as `trel` does today.
  - The builder may add fields the Overview needs from the same OpenThread reads (for example `rloc16`), and lists
    them in `docs/api.md`.
- Additive only: no existing field changes. `docs/api.md` documents it. Host tests cover the JSON shape where the
  status JSON already has them.
- The new UI reads Thread identity only from here. `/get_properties` stays for whatever page still needs its other
  data (the Thread network page's dataset, for example) and is never called by the shell or by Overview.

### Live data (My call)

- **One shared store** (Preact signals) feeds the shell: strip, lights, sidebar dots, problem rows, trial banner.
  - It polls `GET /device/status` every 5 s.
  - It polls `GET /device/network` every 10 s, for the trial banner, as every device page does today.
  - It polls `GET /device/zigbee` every 5 s while a channel runs Zigbee.
  - It fetches `GET /device/update` (cached result only, never `check=true`) on load and every 10 min.
  - All polling stops while the page is hidden (My call). The shell reads only from this store.
- **Update check** (User): the UI starts a check (`check=true`) only while the Firmware page is open, as today
  (at most once an hour). Nothing else in the UI makes the board contact the internet. The "update available" row and
  the Firmware dot show the cached result: they appear after a check run from the Firmware page, and stay until the
  update is installed.
- **Row values and Overview panels** may use only GETs that cause no mesh traffic and that the UI already calls
  today: `/device/status`, `/device/zigbee`, `/device/channels`, `/device/update` without `check=true`,
  `/device/topology` GET (last result only), `/device/routing`, `/device/diag`, `/device/names`, `/device/network`.
  - Overview fetches them at most every 30 s.
  - No new endpoint is called on load.
- **Pages** keep their own polling and actions as today, through a typed API client with one error model (the device
  API's `{error, detail}` and HTTP status).
- **No answer from the board:** the strip turns grey with "No answer from the board" and keeps retrying. Pages keep
  their last data, marked stale.
- **Thread pages while Thread isn't running:** each shows one line saying why and a link to Radios, as `mgmt.js` does
  today.

### Look (Mockup, direction A)

- **Tokens** (CSS custom properties, one set per theme):
  - Light: page `#E6EAED`, panel `#FFFFFF`, top bar `#17212B`, ink `#17212B`, muted `#5B6670`, rule `#D5DBE0`,
    accent teal `#0B6E79`.
  - Dark: page `#131B22`, panel `#1B252E`, top bar `#0E151B`, ink `#E3EAEF`, muted `#8D9BA6`, rule `#2A3640`,
    accent `#46B9C3`.
  - Status OK, warning and fault: green, amber and red, with lighter variants in dark.
  - The builder adjusts values to reach WCAG AA contrast in both themes. Status is never shown by colour alone: each
    light has a word next to it.
- **Type:** IBM Plex Sans, 400/500/600, Latin subset, self-hosted woff2. Tabular numerals in every value column.
  - The SIL OFL licence goes to `NOTICE` and the About page.
- **Long values** (IPv6 addresses, EUI-64s, hashes) break only at `:` or between groups, never mid-group, and are
  selectable as one unit (Mockup playback).
- **Icons:** inline SVG for top bar, sidebar (tablet), back arrow, theme states, copy. The set is the builder's choice
  if its licence fits and it tree-shakes.
- **Motion:**
  - The phone page change slides; nothing else animates on its own.
  - `prefers-reduced-motion` turns the slide off.
- **Accessibility:**
  - Visible keyboard focus and landmarks (`nav`, `main`).
  - The sidebar and live list are lists of links.
  - Status lights carry text.
  - Live regions for action results, as today.

### Theme mechanics (My call)

- The choice is stored in `localStorage` under one key, read and written inside try/catch.
- With nothing stored, or storage failing, the theme is System.
- A tiny inline script in `index.html` sets the theme attribute on `<html>` before first paint. That and the inline
  page background prevent the wrong-theme flash.
- System follows `prefers-color-scheme` changes live.

## Tests and tooling (My call)

- **Unit and component tests:** Vitest with `@testing-library/preact` (DOM via happy-dom or jsdom), under
  `p4/web/tests/`.
  - The pure logic in today's page scripts (formatting, state decisions, request building) is ported to TypeScript
    modules with unit tests.
- **The old tests are the behaviour spec.** Before a page is rewritten, its `tools/tests/test_<page>_page.py` is
  listed as behaviours. Each one becomes a new test, or is noted in the PR as dropped with a reason.
  - When the old UI is deleted, the old page tests, `device_pages_harness.js` and `device_js.py` go with it.
  - `test_pack_web.py` stays.
- **End-to-end tests:** a small Playwright suite against `tools/docs_preview.py` with its recording. It covers:
  - Every route loads in both themes at 375 px and 1280 px.
  - Rescue pages work with the radio in fault (a recorded or canned fault state).
  - Theme cycling and no wrong-theme flash.
  - Deep-link reload under `/ui/`, `/` to `/ui/`.
  - Old-URL redirect.
- **CI:** a web job runs `npm ci`, lint, typecheck, unit tests, build, the size budget and the e2e suite. `make lint`
  also runs the web linter, so the pre-commit flow covers it.
- **Lint and format:** one tool for TS/TSX/CSS, ESLint + Prettier or Biome (builder's choice), configured in
  `p4/web/`, with its rules written into `STYLEGUIDE.md`'s new Web UI section.
- **Preview:**
  - `tools/docs_preview.py` and `tools/topology_preview.py` serve the new build output (and the app-route fallback).
  - `npm run dev` proxies the API to a board or to the preview server.
- **Screenshots:** `tools/docs_screenshots.py` is updated to the new routes. It adds phone-width shots wherever
  `docs/web-ui.md` shows the phone layout.

## Rollout (My call)

- **Stacked** (User): all work lands on this feature branch, one reviewable PR per step targeting it (or its
  predecessor step). Nothing merges to master until the new UI is complete. Then the branch merges once, and the new
  UI replaces the old one in that merge.
- The old UI and its page tests keep working on master the whole time; on the branch, the old frontend is deleted in
  the step that switches the firmware build to `p4/web/`.
- The new UI is built against the preview server and test builds on the bench board.
- On-board checks follow the project's hardware-verification habits: one lean, batched pass after review.

## Left to the builder

- Router library and file layout inside `p4/web/src/`, within the styleguide section the plan writes.
- Exact Vite and Rollup settings for short file names and chunking, within the limits above.
- Icon set, lint tool choice (as above), happy-dom vs jsdom.
- Exact breakpoint values (700 / 1100 px are the targets) and spacing scale.
- Which secondary values each list row and Overview panel shows, within the live-data rule.
- How the Mesh tools page lays out its three former pages.
