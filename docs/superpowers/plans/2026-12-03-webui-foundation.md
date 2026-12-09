# Web UI redesign, Plan 1: foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a working new web UI at `/ui/` on the board, next to the old one: the shell (theme, status strip, sidebar,
phone live list, trial banner, problem rows, search), the Overview and Board pages, the firmware and server changes
they need, and the build, lint, test and CI around it.

**Architecture:**
- `p4/web/` is a Preact + Vite + TypeScript single-page app built with base `/ui/`.
- The firmware build runs the Vite build and packs its output next to the old frontend into the same SPIFFS image, so
  both UIs ship together until Plan 4 switches `/` over.
- A pure routing module in the vendored web server serves `/ui/` files with the right content type and cache rule,
  and answers unknown app routes with `index.html`.
- `GET /device/status` gains a `thread` object so the shell never calls the Thread GUI.

**Tech Stack:**
- Web: Preact 10, `@preact/signals`, `preact-iso` (router), Vite with `@preact/preset-vite`, TypeScript (strict),
  Biome (lint and format), Vitest with `@testing-library/preact` and happy-dom, Playwright (end-to-end),
  `@fontsource/ibm-plex-sans` (OFL).
- Firmware: C, ESP-IDF v6.1, Unity host tests on the `linux` target.
- Tooling: Python 3 (`tools/pack_web.py`, `tools/docs_preview.py`, pytest).

**Spec:** `docs/superpowers/specs/2026-12-03-webui-redesign-design.md` (with its four mockups next to it). Executors
read both.

## Roadmap (this plan is 1 of 4)

The spec is too big for one plan. Each plan leaves the branch working and tested.

1. **Foundation (this plan):** firmware `thread` object, `/ui/` serving, `p4/web/` project, shell, theme, search,
   Overview, Board, preview and end-to-end tests, CI.
2. **Hardware and System pages** (the rest of the rescue path): Radios, Ethernet (setup, interfaces, TREL, mDNS,
   hostname, time), USB/IP, Firmware (including the update check, which runs only while this page is open), Logs,
   Packet capture, About (including the IBM Plex OFL notice).
3. **Thread and Zigbee pages:** Thread network (Home Assistant URL, dataset, form/join, leader, identifiers,
   addresses), Topology, Routing, Mesh tools (Commissioner + Addresses + Tools), Console, Zigbee coordinator.
4. **Switch-over:**
   - `/` and the 17 old page names redirect into `/ui/`.
   - The old `frontend/` is deleted, except `wifi_configuration.html`, together with its page tests,
     `device_pages_harness.js` and `device_js.py`.
   - `docs/web-ui.md` is rewritten, every UI screenshot is retaken (phone-width shots included), and the docs' menu
     paths are updated.
   - The branch merges to master once.

Before a page is rewritten in Plans 2–4, its `tools/tests/test_<page>_page.py` is turned into a list of behaviours.
Each one becomes a new test or is noted in the PR as dropped with a reason. This plan does that for the Dashboard
(`test_status_page.py`), the shared code (`test_device_common.py`) and Diagnostics (`test_diagnostics_page.py`).

## Global Constraints

- All work lands on `feat/webui-redesign-modern-8c55f9` as stacked PRs; nothing merges to master in this plan (spec,
  Rollout).
- The old UI keeps working unchanged at `/` and its `.html` names. Its page tests keep passing (`make test-tools`).
- **Paths:** every new UI path is under `/ui/`. Vite `base` is `/ui/`. Hashed assets live under `/ui/a/` (my call,
  short for SPIFFS).
- **SPIFFS names:** each packed name, counting the leading `/` and `.gz`, is at most 31 bytes (`pack_web.py`
  already refuses longer).
- **Size budget:**
  - Packed new UI at most 400 KB.
  - JS + CSS for the first screen at most 90 KB gzipped.
  - The first load of any `/ui/` route makes at most 6 requests under `/ui/` (index, JS, CSS, up to 3 fonts).
- **No internet:** nothing the UI loads, and nothing it makes the board do, contacts the internet. `GET /device/update`
  is only ever called without `check=true` in this plan.
- **Polling:**
  - The board store polls `/device/status` every 5 s and `/device/network` every 10 s.
  - It polls `/device/zigbee` every 5 s only while `zigbee_channel` is not null.
  - It reads `/device/update` (cached) on load and every 600 s.
  - The Overview polls its extra GETs every 30 s.
  - All polling pauses while `document.hidden`.
- **Rescue:** Overview and Board call only `/device/...`; nothing on them waits on a Thread REST or Thread GUI call.
- **Breakpoints:** phone below 700 px; tablet 700–1099 px; wide 1100 px and up.
- **Theme:**
  - The localStorage key is `otbr.theme` and its values are `system`, `light` and `dark`. When the key is missing or
    storage throws, the choice is `system`.
  - The cycle is system → light → dark → system.
  - The theme is set as `data-theme="light|dark"` on `<html>` before first paint.
- **Colour tokens** (spec "Look"), with contrast adjusted to WCAG AA where needed:
  - Light: page `#E6EAED`, panel `#FFFFFF`, top bar `#17212B`, ink `#17212B`, muted `#5B6670`, rule `#D5DBE0`,
    accent `#0B6E79`.
  - Dark: page `#131B22`, panel `#1B252E`, top bar `#0E151B`, ink `#E3EAEF`, muted `#8D9BA6`, rule `#2A3640`,
    accent `#46B9C3`.
- **Type:** IBM Plex Sans 400/500/600, Latin subset, woff2, shipped in the image. Value columns use tabular numerals.
- **Words:** sentence case, the docs' vocabulary (`STYLEGUIDE.md` "Commands and docs": radio, Thread channel, Zigbee
  channel).
- **Firmware:** C follows `STYLEGUIDE.md`; vendored `esp_ot_br_server` keeps upstream formatting, and every change to
  it gets an entry in `p4/components/PATCHES.md`.
- **On-board checks:** no flashing inside tasks. One batched on-board pass after review (see "On-board pass").

## Review Focus

1. **The board stops answering mid-session** (reboot, cable pulled):
   - Expected: the strip turns grey with "No answer from the board", pages keep their last data marked stale, and
     everything recovers on its own without a reload.
   - Pinned in Task 5 (store) and Task 7 (strip).
2. **The page is served over plain `http://` from an IP** (not a secure context, so `navigator.clipboard` is missing):
   - Expected: Copy still copies (selection fallback) and says so.
   - Pinned in Task 8.
3. **Browser storage throws or is empty** (private window, blocked site data):
   - Expected: the theme is System and nothing crashes; clicking the theme icon still cycles for the session.
   - Pinned in Task 6.
4. **Thread state not readable in time** (`thread.partial: true`, every field null):
   - Expected: the strip says "Thread running" without "null" or "-" fragments, and no problem row claims a channel
     clash.
   - Pinned in Task 7.
5. **A status answer missing keys the UI expects** (no `thread` key, `null` sub-objects, an unknown `mode`):
   - Expected: treated as unknown, shown as such, no exception.
   - Pinned in Task 7.

---

### Task 1: Web UI styleguide and the `p4/web/` project

BDD skeleton skipped: this task is configuration and docs only (scaffold, lint, test runner, Make targets).

**Files:**
- Modify: `STYLEGUIDE.md` (new section "## Web UI (`p4/web/`)" after "## Build mechanisms")
- Create:
  - `p4/web/package.json` and `p4/web/package-lock.json`
  - `p4/web/tsconfig.json`, `p4/web/vite.config.ts`, `p4/web/biome.json`
  - `p4/web/index.html`, `p4/web/src/main.tsx`
  - `p4/web/tests/smoke.test.ts`
- Modify: `Makefile` (targets `web-install`, `web-dev`, `web-lint`, `web-test`, `web-build`)
- Modify: `.pre-commit-config.yaml` (Biome hook for `^p4/web/`), `.gitignore` (`node_modules/`), `NOTICE`

**Interfaces:**
- Produces:
  - npm scripts `dev`, `build`, `lint`, `format`, `typecheck`, `test`, `size`, `e2e` (`size` and `e2e` are filled in
    Task 11);
  - Make targets wrapping them;
  - the source layout below, which every later task follows.

- [ ] **Step 1: Write the Web UI section of `STYLEGUIDE.md`.** It states these rules:
  - **Location:** `p4/web/`. Node 22. The `package-lock.json` is committed, and installs use `npm ci`.
  - **Layout of `p4/web/src/`:**
    - `api/`: typed client and endpoint types mirroring `docs/api.md`.
    - `state/`: signal stores and pollers.
    - `shell/`: layout, navigation, strip, top bar, banners, search.
    - `pages/<page>/`: the page component plus a `logic.ts` of pure functions.
    - `ui/`: shared primitives such as Panel, Row, Led, CopyField, Button and the icons.
    - `lib/`: formatting, theme, time.
    - `styles/`: `tokens.css` and `base.css`.
  - **Naming:**
    - File names are `snake_case` (repo rule).
    - Components and types are `PascalCase`, functions and variables `camelCase`, constants `UPPER_SNAKE`.
    - API field names stay `snake_case` as the board sends them.
  - **Logic and views:** every decision (texts, states, which row shows) is a pure function in a `logic.ts` or
    `lib/` module and unit tested; components only render and wire events.
  - **Errors:** the API client never throws for HTTP or network failures and returns `ApiResult<T>`. Messages for
    people come from `errorMessage()`.
  - **CSS:**
    - CSS Modules (`*.module.css`) per component.
    - Colours, spacing and type only through custom properties defined in `styles/tokens.css`; no raw hex elsewhere.
    - Themes via `:root[data-theme="light|dark"]`.
  - **Dependencies:** only MIT, ISC, BSD, Apache-2.0 or OFL licences; each runtime dependency is added to `NOTICE`.
    No runtime dependency is added without a task that needs it.
  - **Tests:**
    - Vitest files are `p4/web/tests/<mirror of src path>/<name>.test.ts(x)`.
    - Nesting is `describe('<module>')` › `describe('<function>')` › `describe('<scenario>')` › one
      `it('<effect>')` per effect, mirroring the BDD skeletons of the plans.
    - End-to-end tests are `p4/web/e2e/<area>.spec.ts`.
  - **Lint and format:** Biome, run by `make lint` (pre-commit) and `make web-lint`.
- [ ] **Step 2: Scaffold `p4/web/`.**
  - Dependencies: Preact, `@preact/signals`, `preact-iso`, `@fontsource/ibm-plex-sans`.
  - Dev dependencies: Vite, `@preact/preset-vite`, TypeScript, Vitest, `@testing-library/preact`, happy-dom,
    `@biomejs/biome`, `@playwright/test`.
  - Use the latest stable versions at install time; the lockfile pins them.
  - `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, JSX import source `preact`.
  - `vite.config.ts`: `base: '/ui/'`; `build.outDir: 'dist/ui'`; `build.assetsDir: 'a'`; Rollup output names
    `a/[hash:8].js`, `a/[hash:8].css` and `a/[hash:8][extname]` for chunks, entries and assets; Vitest environment
    `happy-dom`.
  - `index.html` with a `<div id="app">`; `src/main.tsx` renders a placeholder.
  - Add Preact, `@preact/signals`, `preact-iso` and the IBM Plex Sans fonts (SIL OFL 1.1) to `NOTICE`.
  - `tests/smoke.test.ts`: one test that renders the placeholder.
- [ ] **Step 3: Add the Make targets and the lint hook.**
  - `web-install` runs `npm ci` in `p4/web`. `web-dev`, `web-lint`, `web-test` and `web-build` run the matching npm
    scripts; each has a `## ` help comment.
  - Add the Biome hook to `.pre-commit-config.yaml` (`biomejs/pre-commit`, `files: ^p4/web/`).
  - Add `node_modules/` to `.gitignore`.
- [ ] **Step 4: Verify.**
  - Run `bash -c 'make web-install && make web-lint && make web-test && make web-build' 2>&1 | tee <scratch>/task1.log`.
    Expected: lint clean, 1 test passed, `p4/web/dist/ui/index.html` and files under `p4/web/dist/ui/a/` exist.
  - Run `make lint 2>&1 | tee <scratch>/lint.log`. Expected: all hooks pass.
- [ ] **Step 5: Commit** — `build(web): p4/web Preact project, Web UI styleguide, make targets`.

### Task 2: `thread` object in `GET /device/status`

**Files:**
- Modify:
  - `p4/components/br_core/include/br_core.h` (`br_core_status_t`)
  - `p4/components/br_core/br_core.c:725-740` (read the new fields where `channel` is read)
  - `p4/components/device_api/device_api_priv.h` (new `device_api_thread_t`, field in `device_api_status_t`)
  - `p4/components/device_api/device_api.c` (`status_get_handler`, copy from `br_core_status_t`)
  - `p4/components/device_api/status_json.c` (`thread_json`, role names)
- Test: `p4/components/device_api/test_host/main/test_status.c`
- Docs: `docs/api.md` (`GET /device/status` row: the `thread` object)

**Interfaces:**
- Produces:
  - `br_core_status_t` gains, read under the same bounded lock as `channel` and valid only with `ot_state_valid`:
    - `int role` (an `otDeviceRole` value)
    - `char network_name[17]`
    - `uint16_t pan_id`
    - `uint8_t ext_pan_id[8]`
  - `device_api_thread_t { bool present; bool valid; int role; char network_name[17]; uint8_t channel; uint16_t pan_id; uint8_t ext_pan_id[8]; }`.
    `present` means the mode is `BR_RUNNING`; `valid` means the OpenThread state was read.
  - `const char *device_api_role_name(int role)`.
  - JSON contract (consumed by Task 5's `DeviceStatus` type):
    - Not running: `"thread":null`.
    - Read: `"thread":{"role":"router","network_name":"ha-thread-bbc1","channel":15,"pan_id":"0xbbc1","ext_pan_id":"5965b57e30c0def4"}`.
    - Not read in time: `"thread":{"role":null,"network_name":null,"channel":null,"pan_id":null,"ext_pan_id":null,"partial":true}`.

BDD skeleton:

```
device_api_status_json
    thread
        On a mode other than BR_RUNNING (STARTING, SNIFFER, RADIO_FAULT, NO_RADIO)
            - writes "thread":null
        On BR_RUNNING with OpenThread's state read
            - writes role, network_name, channel, pan_id and ext_pan_id
            - writes pan_id as "0x" and 4 lowercase hex digits (0x00ab stays 4 digits)
            - writes ext_pan_id as 16 lowercase hex digits
            - writes no "partial" key
        On BR_RUNNING with OpenThread's lock not free in time
            - writes role, network_name, channel, pan_id and ext_pan_id as null
            - writes "partial":true
        On a network name with a quote, a backslash or a control byte
            - escapes it so the body stays valid JSON
        On a network name of 16 bytes
            - writes all 16 bytes
        On the widest status (widest thread object plus the existing widest case)
            - the body fits STATUS_BODY_MAX
device_api_role_name
    On disabled, detached, child, router, leader
        - returns "disabled", "detached", "child", "router", "leader"
    On any other value
        - returns NULL, which is written as null
```

- [ ] **Step 1: Write the failing host tests** in `test_status.c`, one `TEST_CASE("<scenario>: <effect>", "[device_api]")`
  per effect above, using the existing status fixture helpers there.
- [ ] **Step 2: Run them; expect a failure.** `make test-host 2>&1 | tee <scratch>/task2-red.log` → the new cases fail
  (unknown field `thread`).
- [ ] **Step 3: Implement** the `device_api_thread_t` field, `device_api_role_name` and the `thread` writer in
  `status_json.c`. Reuse the module's `json_out` helpers and `str_or_null`; hex is formatted from the bytes (no
  sprintf of a pointer).
- [ ] **Step 4: Run them; expect a pass.** `make test-host 2>&1 | tee <scratch>/task2-green.log` → all device_api
  cases pass.
- [ ] **Step 5: Fill the fields on the board side.**
  - `br_core_get_status` reads them next to `channel` with `otThreadGetDeviceRole`, `otThreadGetNetworkName`,
    `otLinkGetPanId` and `otThreadGetExtendedPanId`, under the same lock and only when it reads `channel`.
  - `status_get_handler` copies them; `present` is `bs.mode == BR_MODE_BR_RUNNING` and `valid` is `bs.ot_state_valid`.
  - On-board behaviour is checked in the batched pass.
- [ ] **Step 6: Build.** `make build 2>&1 | tee <scratch>/task2-build.log` → builds without warnings in the touched
  files.
- [ ] **Step 7: Document.** Add the `thread` object to the `GET /device/status` row of `docs/api.md`, with the three
  shapes above.
- [ ] **Step 8: Commit** — `feat(device_api): Thread identity in /device/status`.

### Task 3: `/ui/` routing in the web server

**Files:**
- Create:
  - `p4/components/esp_ot_br_server/private_include/esp_br_web_route.h`
  - `p4/components/esp_ot_br_server/src/esp_br_web_route.c`
- Modify:
  - `p4/components/esp_ot_br_server/src/esp_br_web.c` (`default_urls_get_handler`: paths under `/ui` go through the
    route module; everything else is unchanged)
  - `p4/components/esp_ot_br_server/CMakeLists.txt` (the linux branch also compiles `src/esp_br_web_route.c`)
- Test: `p4/components/esp_ot_br_server/test_host/main/test_web_route.c` (registered in its `CMakeLists.txt`)
- Docs: `p4/components/PATCHES.md`, a new numbered entry after the last one (files, reason, spec reference
  `2026-12-03-webui-redesign-design.md` "Server changes")

**Interfaces:**
- Produces:
  - `typedef enum { ESP_BR_WEB_ROUTE_FILE, ESP_BR_WEB_ROUTE_APP_INDEX, ESP_BR_WEB_ROUTE_NOT_FOUND } esp_br_web_route_kind_t;`
  - `typedef struct { esp_br_web_route_kind_t kind; char file[ESP_BR_WEB_ROUTE_PATH_MAX]; const char *content_type; const char *cache_control; } esp_br_web_route_t;`
  - `void esp_br_web_route(const char *uri, bool (*exists)(const char *file, void *ctx), void *ctx, esp_br_web_route_t *out);`
  - The meaning of each field:
    - `file` is relative to the SPIFFS base path, such as `/ui/a/3f9c2b1d.js`.
    - `exists` is asked for `file` and for `file` + `.gz`.
    - The handler sends `FILE` via `httpd_resp_send_spiffs_file`, `APP_INDEX` as `/ui/index.html` with `no-cache`,
      and `NOT_FOUND` via `NOT_FOUND_handler`.
  - Content types:

    | Extension | Type |
    | --- | --- |
    | `.html` | `text/html` |
    | `.css` | `text/css` |
    | `.js` | `application/javascript` |
    | `.woff2` | `font/woff2` |
    | `.svg` | `image/svg+xml` |
    | `.png` | `image/png` |
    | `.ico` | `image/x-icon` |
    | `.json` | `application/json` |
    | anything else | `application/octet-stream` |

  - Cache rules: `/ui/a/...` gets `public, max-age=31536000, immutable`; everything else under `/ui` gets
    `no-cache`.

BDD skeleton:

```
esp_br_web_route
    On /ui or /ui/
        - kind APP_INDEX, file /ui/index.html, content type text/html, cache no-cache
    On a hashed asset that exists (/ui/a/3f9c2b1d.js, or only its .gz exists)
        - kind FILE, file /ui/a/3f9c2b1d.js
        - content type from the extension (one case per row of the table)
        - cache public, max-age=31536000, immutable
    On a missing hashed asset (/ui/a/deadbeef.js)
        - kind NOT_FOUND
    On an app route (/ui/board, /ui/thread/routing, /ui/thread/routing/)
        - kind APP_INDEX, cache no-cache
    On a missing path whose last segment has an extension (/ui/missing.png)
        - kind NOT_FOUND
    On a query string or fragment (/ui/board?x=1, /ui/a/3f9c2b1d.js?v=2)
        - routes on the path only
    On a ".." segment anywhere (/ui/../index.html, /ui/a/../../x)
        - kind NOT_FOUND
    On a path longer than ESP_BR_WEB_ROUTE_PATH_MAX
        - kind NOT_FOUND, file empty
    On a path that only starts with the letters ui (/uix, /ui-old.html)
        - kind NOT_FOUND (the caller never routes it here; the module still refuses it)
default_urls_get_handler (on board, batched pass)
    On / and the old page names
        - serves the old UI exactly as before
```

- [ ] **Step 1: Write the failing host tests** in `test_web_route.c`, one `TEST_CASE` per effect, with a fake
  `exists` backed by a small table of file names.
- [ ] **Step 2: Run them; expect a failure.** `make test-host 2>&1 | tee <scratch>/task3-red.log` → link error or
  failures for `esp_br_web_route`.
- [ ] **Step 3: Implement `esp_br_web_route`** in `src/esp_br_web_route.c`: a pure function, no ESP-IDF calls, no
  allocation.
- [ ] **Step 4: Run them; expect a pass.** `make test-host 2>&1 | tee <scratch>/task3-green.log` → all pass.
- [ ] **Step 5: Wire it into `default_urls_get_handler`.**
  - A path equal to `/ui` or starting with `/ui/` goes to the module, before the extension-based branches.
  - `exists` is `stat` on the base path.
  - For `FILE` and `APP_INDEX`, set `Content-Type` and `Cache-Control` from the result before sending.
- [ ] **Step 6: Build.** `make build 2>&1 | tee <scratch>/task3-build.log` → OK.
- [ ] **Step 7: Add the `PATCHES.md` entry.**
- [ ] **Step 8: Commit** — `feat(web): serve the new UI under /ui/ (patch NN)`.

### Task 4: Pack both UIs into the web image

**Files:**
- Modify:
  - `tools/pack_web.py` (`--add DIR`, repeatable; `.svg` joins the compressed extensions)
  - `p4/CMakeLists.txt:38-48` (build `p4/web`, pack the old frontend plus `--add p4/web/dist`)
  - `docs/building.md` (Node 22 is required to build the firmware)
  - `.github/workflows/build.yml` (the `build` job installs Node 22 before `make build-release`)
- Test: `tools/tests/test_pack_web.py`

**Interfaces:**
- Consumes: Task 1's `npm run build` output `p4/web/dist/ui/...`.
- Produces:
  - `pack_web.py <frontend dir> <output dir> [--add <dir>]...`. Each `--add` tree is merged at its own relative
    paths, so `p4/web/dist` contributes `ui/...`.
  - `pack(src, out, extra=())` returns `{packed relative path: size}` for all trees.
  - The CMake target `web_app` runs `npm ci` (only when `package-lock.json` is newer than
    `node_modules/.package-lock.json`) and then `npm run build`. `web_ui` depends on it.
  - If `node` is missing or older than 22, configuration fails with "Node 22 is required to build the web UI
    (p4/web)".

BDD skeleton:

```
pack_web.pack
    On --add with a second tree
        - the output holds the files of both trees
        - each added file keeps its path relative to its own tree (ui/index.html.gz)
    On a path present in both trees
        - exits with an error that names the path
    On an .svg file
        - stores it gzipped as <name>.svg.gz, decoding to the source
    On a .woff2 file
        - copies it unchanged (already compressed)
    On an added name too long for SPIFFS
        - exits with the existing name-length error
    On no --add (today's call)
        - output is byte-identical to today's
```

- [ ] **Step 1: Write the failing pytest cases** in `test_pack_web.py`: a class per scenario, one `test_<effect>`
  each.
- [ ] **Step 2: Run them; expect a failure.** `make test-tools 2>&1 | tee <scratch>/task4-red.log` → new cases fail.
- [ ] **Step 3: Implement `--add`** in `pack_web.py`.
- [ ] **Step 4: Run them; expect a pass.** `make test-tools 2>&1 | tee <scratch>/task4-green.log` → pass, old cases
  included.
- [ ] **Step 5: CMake.** Add the `web_app` custom target and the node check, and extend the `web_ui` command with
  `--add ${CMAKE_CURRENT_LIST_DIR}/web/dist`.
- [ ] **Step 6: Build.** `make build 2>&1 | tee <scratch>/task4-build.log`, then `ls p4/build/web_ui/ui p4/build/web_ui/ui/a`.
  Expected: `index.html.gz`, hashed `.js.gz`, `.css.gz` and `.woff2` files; old pages still at the root.
- [ ] **Step 7: Update `docs/building.md` and the CI build job** (`actions/setup-node@v4`, `node-version: 22`).
- [ ] **Step 8: Commit** — `build: pack the new web UI next to the old one`.

### Task 5: API client and board store

**Files:**
- Create:
  - `p4/web/src/api/client.ts`, `p4/web/src/api/types.ts`
  - `p4/web/src/lib/errors.ts`, `p4/web/src/lib/format.ts`
  - `p4/web/src/state/poller.ts`, `p4/web/src/state/board.ts`
- Test: `p4/web/tests/api/client.test.ts`, `tests/lib/errors.test.ts`, `tests/lib/format.test.ts`,
  `tests/state/poller.test.ts`, `tests/state/board.test.ts`

**Interfaces:**
- Consumes: Task 2's `thread` JSON contract.
- Produces:
  - `type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; detail: string | null }`.
    Status 0 means no answer, with `error` `'timeout'` or `'network'`.
  - `request<T>(method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, opts?: { body?: unknown; timeoutMs?: number; signal?: AbortSignal }): Promise<ApiResult<T>>`.
    The default timeout is 5000 ms.
  - `types.ts`: `DeviceStatus` (every field of `docs/api.md`'s `/device/status` row, plus `thread: ThreadIdentity | null`),
    `ThreadIdentity`, `DeviceNetwork`, `DeviceZigbee`, `DeviceUpdate`, `DeviceDiag`, `DeviceNames`,
    `DeviceChannels`, `DeviceTopology`, `DeviceRouting`. Fields the board may omit or null are typed optional or
    nullable.
  - `errorMessage(r: Extract<ApiResult<unknown>, { ok: false }>): string`.
  - `format.ts`: `durationText(seconds: number): string`, `formatRemaining(seconds: number): string`,
    `bytesText(bytes: number): string`, `pct(value: number): string`, ported from `static/device_common.js`.
  - `nextDelay(periodMs: number, failures: number): number`.
  - `createPoller(task: () => Promise<boolean>, periodMs: number): { start(): void; stop(): void; refreshNow(): void }`.
    The task resolves `true` when it got an answer. The poller pauses while `document.hidden` and refreshes at once
    when the page becomes visible. On failures it backs off with `nextDelay`.
  - `board.ts` signals: `status`, `network`, `zigbee`, `update` (each `T | null`), `reachable: boolean`,
    `lastAnswerAt: number | null`, plus `startBoardStore(): () => void`, which returns the stop function. Polling
    follows the Global Constraints.

BDD skeleton (behaviour spec for the ported helpers: the matching cases in `tools/tests/test_device_common.py`):

```
client.request
    On a 2xx JSON answer
        - returns ok true with the parsed body and the status
    On a 4xx/5xx answer with {error, detail}
        - returns ok false with status, error and detail
    On a 4xx/5xx answer without a JSON body
        - returns ok false with error "http_<status>" and detail null
    On no answer within timeoutMs
        - returns ok false, status 0, error "timeout"
    On a network failure
        - returns ok false, status 0, error "network"
    On a body
        - sends it as JSON with Content-Type application/json
errors.errorMessage
    (one scenario per case of errorMessage in test_device_common.py; same texts)
format.durationText / formatRemaining / bytesText / pct
    (one scenario per case of the same functions in test_device_common.py; same texts)
poller.nextDelay
    On no failures
        - returns the period
    On repeated failures
        - grows as today's nextDelay does and caps at the same ceiling
poller.createPoller
    On start
        - runs the task at once, then every period
    On the page becoming hidden
        - runs no task until it is visible again
    On the page becoming visible
        - runs the task at once
    On refreshNow while a task is in flight
        - does not start a second concurrent task
board store
    On start
        - polls /device/status every 5 s and /device/network every 10 s
        - reads /device/update once without check, then every 600 s
        - never requests /device/update?check=true
    On zigbee_channel becoming non-null
        - starts polling /device/zigbee every 5 s
    On zigbee_channel becoming null
        - stops polling /device/zigbee and clears zigbee
    On a status answer
        - sets reachable true and lastAnswerAt
    On three status polls in a row without an answer
        - sets reachable false and keeps the last status
    On the next answer after that
        - sets reachable true again (no reload needed)
    On a status without a thread key (older firmware)
        - stores thread as null
```

- [ ] **Step 1: Write the failing Vitest tests** for the tree above, with fetch mocked and fake timers.
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task5-red.log` → the new tests fail.
- [ ] **Step 3: Implement the modules** with the signatures above.
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task5-green.log` → pass;
  `npm --prefix p4/web run typecheck` is clean.
- [ ] **Step 5: Commit** — `feat(web): API client, formatters and the board store`.

### Task 6: Theme

**Files:**
- Create:
  - `p4/web/src/lib/theme.ts`
  - `p4/web/src/ui/theme_button.tsx`
  - `p4/web/src/styles/tokens.css`, `p4/web/src/styles/base.css`
- Modify: `p4/web/index.html` (inline pre-paint script and inline `<style>` setting the page background for both
  themes)
- Test: `p4/web/tests/lib/theme.test.ts`, `p4/web/tests/ui/theme_button.test.tsx`

**Interfaces:**
- Produces:
  - `type ThemeChoice = 'system' | 'light' | 'dark'`
  - `readChoice(storage: Storage | null): ThemeChoice`
  - `saveChoice(storage: Storage | null, c: ThemeChoice): void`
  - `nextChoice(c: ThemeChoice): ThemeChoice`
  - `effectiveTheme(c: ThemeChoice, prefersDark: boolean): 'light' | 'dark'`
  - `startTheme(win: Window): { choice: Signal<ThemeChoice>; cycle(): void }`, which applies `data-theme` and
    follows `prefers-color-scheme` changes while the choice is `system`.
  - `<ThemeButton />` with icons for half-disc (system), sun (light) and moon (dark).
  - The `tokens.css` custom properties named in the Global Constraints, plus `--ok`, `--warn`, `--fault`, the
    spacing scale and the type scale.

BDD skeleton:

```
theme.readChoice
    On a stored system, light or dark
        - returns it
    On nothing stored, an unknown value, a null storage, or a storage that throws
        - returns system
theme.saveChoice
    On a storage that throws
        - does not throw
theme.nextChoice
    - system -> light, light -> dark, dark -> system
theme.effectiveTheme
    On system
        - follows prefersDark
    On light or dark
        - ignores prefersDark
theme.startTheme
    On start
        - sets data-theme on <html> from the stored choice
    On the system scheme changing while the choice is system
        - updates data-theme without a reload
    On the system scheme changing while the choice is light or dark
        - leaves data-theme alone
    On cycle
        - moves to the next choice, saves it and applies it
ThemeButton
    On each choice
        - shows that choice's icon
        - has an accessible name "Theme: <Choice> (<effective>). Switch to <Next>." for System, and "Theme: <Choice>. Switch to <Next>." otherwise
    On click
        - cycles once
index.html pre-paint script (checked end-to-end in Task 11)
    On a stored dark choice
        - <html> has data-theme="dark" before the app script runs
```

- [ ] **Step 1: Write the failing tests** for the tree.
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task6-red.log`.
- [ ] **Step 3: Implement** `theme.ts`, `ThemeButton`, `tokens.css` and `base.css`; the IBM Plex font faces are
  imported from `@fontsource/ibm-plex-sans` for weights 400, 500 and 600, Latin only. Add the inline script to
  `index.html`; it duplicates only `readChoice` and `effectiveTheme`, in under 1 KB, and stays in sync with them
  through a test that evaluates the inline script against the same cases.
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task6-green.log`.
- [ ] **Step 5: Commit** — `feat(web): light, dark and system theme with one icon`.

### Task 7: Shell — navigation, layout, status strip, banners, problem rows, router

**Files:**
- Create:
  - `p4/web/src/shell/nav.ts`, `p4/web/src/shell/status_logic.ts`
  - `p4/web/src/shell/shell.tsx` (layout and router), `p4/web/src/shell/sidebar.tsx`, `p4/web/src/shell/top_bar.tsx`
  - `p4/web/src/shell/status_strip.tsx`, `p4/web/src/shell/trial_banner.tsx`, `p4/web/src/shell/problem_rows.tsx`
  - `p4/web/src/shell/placeholder_page.tsx`, `p4/web/src/shell/not_found_page.tsx`
  - `p4/web/src/ui/led.tsx`, `p4/web/src/ui/panel.tsx`, `p4/web/src/ui/row.tsx`, `p4/web/src/ui/button.tsx`,
    `p4/web/src/ui/icons.tsx`
- Modify: `p4/web/src/main.tsx`
- Test: `p4/web/tests/shell/nav.test.ts`, `tests/shell/status_logic.test.ts`, `tests/shell/shell.test.tsx`,
  `tests/shell/status_strip.test.tsx`, `tests/shell/trial_banner.test.tsx`

**Interfaces:**
- Consumes:
  - the Task 5 store signals and `request`;
  - Task 6's `ThemeButton` and tokens.
- Produces:
  - `type StackId = 'thread' | 'zigbee'`
  - `type NavItem = { id: string; label: string; route: string; oldPage: string | null; keywords: string[] }`
  - `type NavGroup = { id: 'top' | 'thread' | 'zigbee' | 'hardware' | 'system'; label: string | null; stack: StackId | null; items: NavItem[] }`
  - `NAV: NavGroup[]`. Its group order, labels and routes are copied from the spec's group and route tables:
    - `overview` `/ui/` ← `index.html`; `board` `/ui/board` ← `diagnostics.html`
    - Thread: `thread-network` `/ui/thread/network` ← `network.html`, `topology`, `routing`, `mesh-tools`
      `/ui/thread/tools` ← `commission.html`, `console`
    - Zigbee: `zigbee` `/ui/zigbee` ← none
    - Hardware: `radios`, `ethernet`, `usbip`
    - System: `firmware`, `logs`, `capture`, `about`
    - Each item's `oldPage` is the old `.html` the placeholder links to.
  - `type Health = 'ok' | 'warn' | 'fault' | 'off' | 'unknown'`
  - `stripSegments(s: DeviceStatus | null, z: DeviceZigbee | null, reachable: boolean): [StripSegment, StripSegment, StripSegment]`,
    where `StripSegment = { id: 'board' | 'thread' | 'zigbee'; health: Health; title: string; line: string; href: string }`.
  - `groupHealth(group: NavGroup, s: DeviceStatus | null): Health | null`.
  - `problemRows(input: { status: DeviceStatus | null; zigbee: DeviceZigbee | null; update: DeviceUpdate | null }): ProblemRow[]`,
    where `ProblemRow = { id: string; health: 'warn' | 'fault'; title: string; text: string; href: string; action: string }`.
  - `trialView(n: DeviceNetwork | null, nowMs: number): { active: boolean; remainingText: string; leftPct: number } `.
  - `<Shell>` renders the top bar, sidebar, strip or tiny lights, trial banner and router outlet. Routes not built
    yet render `<PlaceholderPage item>`; unknown routes render `<NotFoundPage>`.

BDD skeleton (behaviour spec: `boardHealthFor`, `threadHeroFor`, `isThreadActive`, `threadState`, `threadNotice`,
the trial functions and `faultText`/`dongleFaultText` cases in `test_status_page.py` and `test_device_common.py`;
each of those cases maps to a scenario below, or is listed as dropped in the PR):

```
nav
    NAV
        - every route starts with /ui/ and is unique
        - every item id is unique
        - every item's oldPage is the one in the spec's route table (index, diagnostics, network, topology, routing,
          commission for mesh-tools, console, radios, ethernet, usbip, firmware, logs, capture, about); zigbee has none
        - group order is top, thread, zigbee, hardware, system
status_logic.stripSegments
    On a healthy board in BR_RUNNING with thread read
        - board ok "Board OK", line "Up <duration>"
        - thread ok "Thread <role>", line "<network_name>, channel <channel>"
    On BR_RUNNING with thread.partial true
        - thread ok "Thread running", line "" (no null, -, or undefined text)
    On STARTING
        - thread warn "Thread starting"
    On RADIO_FAULT or NO_RADIO
        - board and thread texts as today's board and Thread hero, from fault_reason
    On SNIFFER
        - thread warn "Packet capture running" with the capture page as href
    On zigbee_channel null
        - zigbee off "Zigbee off", line "No radio runs Zigbee"
    On a Zigbee channel with zigbee status
        - zigbee health and texts as today's Zigbee state line
    On reachable false
        - every segment unknown, board title "No answer from the board"
    On a status missing thread, routing or trel keys, or an unknown mode
        - returns three segments without throwing; unknown parts say "unknown"
status_logic.groupHealth
    On the thread group with Thread not running
        - off
    On the zigbee group with no Zigbee channel
        - off
    On hardware and system groups
        - null (no light)
status_logic.problemRows
    On a healthy board, no update, no clash
        - returns []
    On a radio fault
        - a fault row with today's fault text, linking to the radios page
    On storage_ok false
        - a fault row about settings storage, as today
    On update.available true
        - a warn row "Firmware <release.app> available", action "Update", href /ui/firmware
    On update null or available false
        - no update row
    On Thread and Zigbee on the same Thread channel (thread.channel equals zigbee channel)
        - a warn row with today's same-channel text
    On thread partial or null
        - no same-channel row
status_logic.trialView
    On no pending trial
        - active false
    On a pending trial
        - remainingText and leftPct as today's formatRemaining and trialLeftPct
Shell (rendered with a stubbed store)
    On a wide viewport (>= 1100 px)
        - shows the sidebar with every group and item from NAV and the status strip
        - marks the current route's item as current (aria-current="page")
        - shows a light on the thread and zigbee group names
        - shows a dot on Firmware when update.available
    On a phone viewport (< 700 px) at /ui/
        - shows no sidebar; the Overview renders the live list
    On a phone viewport at another route
        - shows a back link to /ui/ and the page title in the top bar, plus three tiny lights
    On a route that is in NAV but not built yet
        - shows the item's label, "This page is not rebuilt yet." and a link to its oldPage
    On an unknown route under /ui/
        - shows "No such page" and a link to the Overview
    On a dimmed group (stack off)
        - its items stay links and carry the off state
    On a route change on a phone viewport
        - the entering page gets the slide-in class
    On a route change with prefers-reduced-motion
        - no slide-in class
Row
    On a value with colons (an IPv6 address, an EUI-64 with separators)
        - break opportunities sit only after ':' (no mid-group break), and the value is one selectable text node
TrialBanner
    On no trial
        - renders nothing
    On a trial
        - shows the countdown and "Keep new settings"
    On Keep new settings answered 200
        - hides the banner and refreshes the network store
    On 403 wrong_interface
        - shows today's wrong-interface message and keeps the banner
StatusStrip
    On each health
        - shows the light and the title text (status is never colour alone)
```

- [ ] **Step 1: Write the failing tests** for `nav` and `status_logic`.
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task7a-red.log`.
- [ ] **Step 3: Implement `nav.ts` and `status_logic.ts`.** Texts are taken from today's `status.js` and
  `device_common.js` where the scenario says "as today".
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task7a-green.log`.
- [ ] **Step 5: Write the failing component tests** for Shell, TrialBanner and StatusStrip (viewport width set
  through `matchMedia` stubs).
- [ ] **Step 6: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task7b-red.log`.
- [ ] **Step 7: Implement the components and the router.**
  - `preact-iso` routes under `/ui/`.
  - Layout switches in CSS at 700 and 1100 px. The tablet sidebar shows icons and lights only, with labels as
    tooltips and accessible names.
  - Landmarks are `header`, `nav` and `main`.
- [ ] **Step 8: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task7b-green.log`.
- [ ] **Step 9: Commit** — `feat(web): shell with sidebar, phone list layout, status strip and trial banner`.

### Task 8: Overview page

**Files:**
- Create:
  - `p4/web/src/pages/overview/logic.ts`
  - `p4/web/src/pages/overview/overview_page.tsx`, `p4/web/src/pages/overview/live_list.tsx`
  - `p4/web/src/ui/copy_field.tsx`, `p4/web/src/lib/copy.ts`
- Modify: `p4/web/src/shell/shell.tsx` (route `/ui/`)
- Test: `p4/web/tests/pages/overview/logic.test.ts`, `tests/pages/overview/overview_page.test.tsx`,
  `tests/lib/copy.test.ts`

**Interfaces:**
- Consumes:
  - the store;
  - `request`;
  - `NAV`, `problemRows` and `stripSegments` from Task 7.
- Produces:
  - `type OverviewData = { status; network; zigbee; update; names: DeviceNames | null; channels: DeviceChannels | null; diag: DeviceDiag | null; topology: DeviceTopology | null; routing: DeviceRouting | null }`.
  - `haView(d: OverviewData): { url: string | null; shownAs: string | null; note: string | null }`, ported from
    `status.js` `haView`.
  - `overviewPanels(d: OverviewData): PanelView[]`, which gives, in this order:
    - Home Assistant;
    - Thread (only while Thread runs, otherwise a one-line off panel linking Radios);
    - Hardware (radios from channels, Ethernet IPv4 and link);
    - Board (CPU, temperature);
    - Zigbee (only while Zigbee runs: state, `ws://` URL with Copy, client).
  - `rowValue(itemId: string, d: OverviewData): string | null` gives the right-hand value of each live-list row, or
    null for none. The values: network `ch <channel>, <pan_id>`; topology `<n> routers, <m> devices` from the last
    result; routing "Prefix delegated" / "No prefix" / "Off"; radios `<builtin mode>, USB <mode>`; ethernet `<ipv4>`;
    firmware "Update available" when available, else the running version; board `<cpu> % CPU`; zigbee "Off" when not
    running.
  - `copyText(text: string, doc: Document, nav: Navigator): Promise<'clipboard' | 'selection' | 'failed'>`.
  - `<CopyField value label>` shows "Copied" or "Select and copy" according to the result.
  - The Overview fetches `/device/names`, `/device/channels`, `/device/diag`, `/device/topology` and
    `/device/routing` on load and every 30 s through `createPoller`; nothing else.

BDD skeleton (behaviour spec: `radiosView`, `snifferText`, `pdText`, `haView`, `roleLine` and copy cases in
`test_status_page.py` and `test_device_common.py`):

```
overview.haView
    (one scenario per haView case in test_status_page.py: single mode, split mode, names missing, network missing)
overview.overviewPanels
    On Thread running
        - includes the Thread panel with PAN ID and mesh size
    On Thread not running
        - shows the Thread off line with a link to /ui/radios instead of values
    On Zigbee running
        - includes the Zigbee panel with the ws:// URL
    On Zigbee not running
        - no Zigbee panel
    On diag or channels still null
        - the panel shows "-" values, never "undefined" or "NaN"
overview.rowValue
    (one scenario per item listed above, plus: on its data null -> returns null)
copy.copyText
    On navigator.clipboard available
        - writes through it and returns 'clipboard'
    On no clipboard (plain http) and execCommand('copy') succeeding
        - copies via a selected hidden field and returns 'selection'
    On both failing
        - returns 'failed' and leaves no hidden field behind
OverviewPage
    On a wide viewport
        - renders strip, problem rows and panels in order
    On a phone viewport
        - renders problem rows, the Board row, then each NAV group with its rows and values
        - each row links to its route
    On the board unreachable
        - keeps the last panels and marks them stale
    On mount and unmount
        - starts and stops its 30 s poller (no requests after unmount)
    On Thread GUI endpoints
        - never requests /get_properties or any /node/ path
```

- [ ] **Step 1: Write the failing tests** for `logic.ts` and `copy.ts`.
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task8a-red.log`.
- [ ] **Step 3: Implement `logic.ts` and `copy.ts`.**
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task8a-green.log`.
- [ ] **Step 5: Write the failing component tests** for OverviewPage.
- [ ] **Step 6: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task8b-red.log`.
- [ ] **Step 7: Implement OverviewPage, LiveList and CopyField** to the wide and phone mockups
  (`2026-12-03-webui-redesign-mockup-wide.html` option 1, `...-mockup-phone.html`).
- [ ] **Step 8: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task8b-green.log`.
- [ ] **Step 9: Commit** — `feat(web): Overview with dashboard and phone live list`.

### Task 9: Board page

**Files:**
- Create:
  - `p4/web/src/pages/board/logic.ts`
  - `p4/web/src/pages/board/board_page.tsx`
  - `p4/web/src/ui/confirm_dialog.tsx`
- Modify: `p4/web/src/shell/shell.tsx` (route `/ui/board`)
- Test: `p4/web/tests/pages/board/logic.test.ts`, `tests/pages/board/board_page.test.tsx`

**Interfaces:**
- Consumes: the store, `request`, `createPoller`, and the formatters from Task 5.
- Produces:
  - `loadText(load): string`, `coreLabel(core): string`, `compatText(rcp): string` and the task-table rows, ported
    from `device_common.js` and `diagnostics.js`.
  - `bootObserved(state, probe): BootState`, ported for the reboot wait.
  - `<BoardPage>` polls `/device/diag` every 5 s while visible. It shows:
    - Status: board health, uptime, last reset, Reboot;
    - Load: per core;
    - Memory: internal free, lowest free, PSRAM free;
    - Chip temperature;
    - Tasks: name, core, CPU, stack;
    - OpenThread lock statistics, as Diagnostics does today.

BDD skeleton (behaviour spec: every case in `test_diagnostics_page.py` and the reboot, `waitForBoard` and
`bootObserved` cases in `test_status_page.py` and `test_device_common.py`):

```
board.logic
    (one scenario per ported function, with today's texts)
    On chip_temperature_c null
        - temperature shows "-"
BoardPage
    On diag answered
        - shows every section with values
    On Reboot clicked
        - asks for confirmation in a dialog; Cancel sends nothing
    On Reboot confirmed and 200
        - shows "Rebooting", then waits for the board as today's waitForBoard does
        - shows "Back" when a new boot is observed, and refreshes the store
    On Reboot answered 409 busy
        - shows today's busy message and sends nothing more
    On the board never coming back within today's limit
        - shows today's give-up text
    On the radio in fault or Thread stopped
        - every section still renders (no Thread call anywhere on the page)
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task9-red.log`.
- [ ] **Step 3: Implement `logic.ts`, `ConfirmDialog` (native `<dialog>`) and BoardPage.**
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task9-green.log`.
- [ ] **Step 5: Commit** — `feat(web): Board page with load, memory, tasks and reboot`.

### Task 10: Search

**Files:**
- Create: `p4/web/src/shell/search.ts`, `p4/web/src/shell/search_box.tsx`
- Modify: `p4/web/src/shell/top_bar.tsx` (search button), `p4/web/src/shell/nav.ts` (keywords per item)
- Test: `p4/web/tests/shell/search.test.ts`, `tests/shell/search_box.test.tsx`

**Interfaces:**
- Consumes: `NAV`.
- Produces:
  - `searchPages(query: string, nav: NavGroup[]): NavItem[]`. It is case-insensitive and ranks a label prefix first,
    then a label substring, then a keyword match, keeping NAV order within each rank. An empty or whitespace query
    gives every item.
  - `<SearchBox open onClose>`.
  - Each item's `keywords` cover the settings named in the spec for its page. For example, Ethernet:
    `vlan, ip, dhcp, split, mdns, hostname, time, ntp, trel`.

BDD skeleton:

```
search.searchPages
    On an empty or whitespace query
        - returns every item in NAV order
    On "eth"
        - returns Ethernet first
    On "vlan"
        - returns Ethernet (keyword)
    On "ROUT"
        - matches Routing (case-insensitive)
    On a query matching nothing
        - returns []
SearchBox
    On "/" pressed outside a text field, or Ctrl+K / Cmd+K anywhere
        - opens with focus in the input
    On "/" typed inside a text field
        - does not open
    On Enter
        - navigates to the first result and closes
    On ArrowDown / ArrowUp
        - moves the highlighted result
    On Escape
        - closes and returns focus to where it was
    On no results
        - says "No page matches"
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task10-red.log`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them; expect a pass.** `make web-test 2>&1 | tee <scratch>/task10-green.log`.
- [ ] **Step 5: Commit** — `feat(web): page search on / and Ctrl+K`.

### Task 11: Preview server, end-to-end tests, size budget, CI web job

**Files:**
- Modify: `tools/docs_preview.py` (serve `p4/web/dist/ui` at `/ui/` with the same fallback rules as Task 3; the old
  frontend stays at `/`)
- Test: `tools/tests/test_docs_preview.py` (new)
- Create:
  - `p4/web/scripts/check_size.mjs` (`npm run size`)
  - `p4/web/playwright.config.ts`
  - `p4/web/e2e/routes.spec.ts`, `p4/web/e2e/theme.spec.ts`, `p4/web/e2e/rescue.spec.ts`
- Modify: `Makefile` (`web-size`, `web-e2e`), `.github/workflows/build.yml` (new `web` job)

**Interfaces:**
- Consumes:
  - the build output;
  - the Task 3 rules (mirrored in Python: `/ui` and `/ui/` give index; an existing file is served with its type; a
    missing `/ui/a/...` or a missing path with an extension gives 404; anything else under `/ui/` gives index; a
    `..` segment gives 404).
- Produces:
  - `npm run size`, which fails when any Global Constraints size limit is exceeded and prints each figure;
  - `make web-e2e`, which starts `tools/docs_preview.py` through Playwright's `webServer` (replaying the committed
    recording) and runs Chromium.

BDD skeleton:

```
docs_preview (tools/tests/test_docs_preview.py, HTTP against a server on a free port)
    On /ui/ and /ui/board
        - answers 200 with ui/index.html
    On an existing /ui/a/ asset
        - answers 200 with its content type
    On a missing /ui/a/ asset or /ui/missing.png
        - answers 404
    On /ui/../x
        - answers 404
    On / and /index.html
        - answers the old frontend as today
check_size
    On a build within budget
        - exits 0 and prints the packed total, the first-screen total and the file count
    On a build over any limit (tested against a temp dir with a padded file)
        - exits non-zero naming the limit
routes.spec (Playwright, recording replay)
    For every NAV route, at 375x812 and 1280x800, in light and dark
        - the page renders its title with no console error
    On first load of /ui/
        - at most 6 requests go to /ui/
    On reloading /ui/board (deep link)
        - the Board page renders
    On /ui/unknown
        - "No such page" renders
theme.spec
    On a stored dark choice
        - <html data-theme="dark"> is set at DOMContentLoaded, before the app script runs
        - the page background at first paint is the dark page colour
    On clicking the theme icon three times
        - goes light -> dark -> system and remembers the choice after a reload
    On storage blocked (init script makes localStorage throw)
        - the page renders with the system theme and the icon still cycles
rescue.spec (Playwright request interception over the recording)
    On /device/status in RADIO_FAULT and every /node/ and Thread GUI request failing
        - Overview and Board render, the strip shows the fault, the sidebar navigates
    On /device/status not answering for 20 s, then answering
        - the strip shows "No answer from the board", then recovers without a reload
```

- [ ] **Step 1: Write the failing pytest** for docs_preview.
- [ ] **Step 2: Run it; expect a failure.** `make test-tools 2>&1 | tee <scratch>/task11a-red.log`.
- [ ] **Step 3: Implement the `/ui/` serving in `docs_preview.py`.**
- [ ] **Step 4: Run it; expect a pass.** `make test-tools 2>&1 | tee <scratch>/task11a-green.log`.
- [ ] **Step 5: Write `check_size.mjs`, its two self-tests (Vitest, temp dirs) and the three e2e specs.**
- [ ] **Step 6: Run them.**
  `bash -c 'make web-build && make web-size && make web-e2e' 2>&1 | tee <scratch>/task11b.log` → size within budget;
  all specs pass. If the recording lacks an answer a route needs, re-record against the board only in the batched
  on-board pass. Until then, the spec stubs that answer with `page.route` and says so in a comment.
- [ ] **Step 7: Add the CI `web` job.**
  - ubuntu-latest, Node 22, Python 3.
  - It runs `make web-install web-lint web-test web-build web-size`, then
    `npx --prefix p4/web playwright install --with-deps chromium`, then `make web-e2e`.
  - It is gated by the same `changes` filter as the firmware jobs.
- [ ] **Step 8: Commit** — `test(web): preview at /ui/, end-to-end suite, size budget, CI web job`.

## On-board pass (after review, once, batched; not a task)

Check the board-lease rules before touching the board, then flash a test build of the branch tip.

1. **`GET /device/status` `thread`:**
   - In `BR_RUNNING`, the role, name, Thread channel, PAN ID and extended PAN ID match the old Dashboard.
   - With Zigbee only, `thread` is null.
   - In a radio fault, `thread` is null.
2. **`/ui/` on the board:**
   - `/ui/`, `/ui/board` and a deep-link reload work.
   - Fonts arrive as `font/woff2` with the immutable cache header, and `index.html` arrives with `no-cache`.
   - At most 6 requests under `/ui/` on first load, and no request is refused while the old UI is open in another
     tab.
3. **The old UI** at `/` is unchanged.
4. **A real phone** on plain `http://<ip>/ui/`:
   - The live list renders.
   - Copy works.
   - Theme cycles and follows the phone's dark mode.
5. **Re-record `tools/docs_preview/recording.json`** for the new `/device/status` and any GETs the e2e specs stub;
   remove those stubs.
