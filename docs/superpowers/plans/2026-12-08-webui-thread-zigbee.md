# Web UI redesign, Plan 3: Thread and Zigbee pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the Thread and Zigbee pages in the new UI, except Topology: Thread network (Home Assistant URL, identity,
leader, identifiers, addresses, scan, join, form), Routing (with prefix delegation), Mesh tools (commission a joiner,
addresses, on-mesh prefix, ping), Console and the Zigbee coordinator.

**Architecture:**
- Each page is `p4/web/src/pages/<page>/`, as in Plan 2: a `logic.ts` of pure functions ported from the old scripts,
  module-level signals for state that must survive leaving the page, and components that only render and wire events.
- Three shared pieces come first (Task 1):
  - a **Thread gate**, which decides from the board store's `/device/status` whether a Thread page can work, and
    otherwise shows one line saying why, with a link;
  - a **Thread API client** for the Thread web GUI's reply envelope (`{error, result, message}` with HTTP 200);
  - one **lazy page chunk** for the pages of this plan, so the first screen stays within its budget.
- The pages of this plan are not rescue pages. They may call Thread REST (`/node/...`) and the Thread web GUI. The
  shell, the Overview and the rescue pages still never do.
- No firmware change. Every endpoint exists today. The Thread web GUI endpoints the UI uses get an entry in
  `docs/api.md` (Task 1), written from the board code.

**Tech Stack:** as Plans 1 and 2. Preact 10, `@preact/signals`, `preact-iso`, Vite, TypeScript (strict), Biome, Vitest
with `@testing-library/preact` and happy-dom, Playwright. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-03-webui-redesign-design.md`. **Earlier plans:**
`docs/superpowers/plans/2026-12-03-webui-foundation.md` and `2026-12-05-webui-hardware-system.md`; their Global
Constraints still hold and are repeated below where this plan relies on them.

**Styleguide:** `STYLEGUIDE.md`, section "Web UI (`p4/web/`)":
- source layout `api/ state/ shell/ pages/<page>/ ui/ lib/ styles/`;
- `snake_case` file names;
- pure logic in `logic.ts` or `lib/`;
- `ApiResult` errors and `errorMessage()`;
- CSS Modules with tokens only;
- shared words from `lib/words.ts`, routes from `hrefFor()`;
- tests mirror `src/`, nested `describe(module) > describe(function) > describe(scenario) > it(effect)`;
- Biome lint.

Every task follows it. Task 1 adds two rules to it (the lazy chunk and the Thread API client).

## Roadmap

The roadmap grows from 4 plans to 5, because Topology is as large as the other five pages of this step together
(2,650 lines of page script and 249 old tests against about 1,900 lines and 240 tests):

1. Foundation (PR #71).
2. Hardware and System pages (PR #74).
3. **Thread and Zigbee pages, without Topology (this plan).**
4. Topology: the mesh map, the device table and the device dialog. Its behaviour list already exists
   (`inventories/plan3-inv-topology.md`), with a split into six tasks.
5. Switch-over: redirects, the old `frontend/` deleted, docs and screenshots, one merge to master.

This plan stacks on the Plan 2 branch: work happens on `feat/webui-redesign-plan3`, cut from
`feat/webui-redesign-plan2`, and its PR targets that branch (PR #74's head). `/ui/thread/topology` keeps its
placeholder, which links to the old page.

## Behaviour spec: the old page tests and the behaviour lists

Each page task starts by listing the cases of its old test files as behaviours:

| Task | Old tests (functions / cases) |
| --- | --- |
| 1 | the guard cases of `test_mgmt_pages.py`; `TestHideRule` and `TestThreadPagesWithoutRadio` of `test_radios_page.py` |
| 2 | `test_zigbee_page.py` (40 / 43, of which 35 are about the section), 5 Zigbee cases of `test_status_page.py` |
| 3 | `test_routing_page.py` (28), 5 routing cases of `test_radios_page.py`, 2 prefix delegation cases of `test_status_page.py` |
| 4–6 | `test_network_page.py` (38 / 65), `test_leader_page.py` (31), `test_mgmt_pages.py` (24 / 59, 44 for this page), 26 cases of `test_status_page.py` (the cards that move here) |
| 7 | the 11 `checkPskd` cases of `test_mgmt_pages.py` |
| 8–9 | `test_console_page.py` (34 / 57), 4 console cases of `test_radios_page.py` |

Each case becomes a new test, or is listed as dropped or changed, with a reason. The lists go into the PR description
under "Old page tests → new tests", as in PRs #71 and #74.

Half of these pages have no behaviour tests today: the scan, both joins, Form, the own-dataset fold and the whole of
Commissioner, Addresses and Tools are inline page scripts. For them the **behaviour lists** are the spec. They are
working notes from the planning session, one per page, with every text, state, request and action of the old code:
`.superpowers/sdd/2026-12-08-webui-thread-zigbee/inventories/plan3-inv-{network,routing,tools-console,zigbee}.md`
(git-ignored). Where a list and the old code differ, the old code is the authority. Texts stay as the lists quote them
unless this plan lists a change.

**Intentional changes, decided here (my calls), so implementers do not re-decide them:**

*All pages*
- **One Thread gate replaces three renderings.** Today "Thread is not running" is a banner with dimmed cards on the
  management pages, a notice line on Routing and the Console, and a sentence after a failed action. Now a gated page
  shows its heading and one line with a link in place of its content (spec, "Thread pages while Thread isn't
  running"). The gate follows the store's status poll, so it also appears when Thread stops later; the old guard
  checked only until the page was first usable.
- **Links to old pages become in-app links** from `hrefFor()`. "Open the Dashboard" becomes "Open Overview".
- **`confirm()` becomes `ConfirmDialog`; toasts and the blocking overlay become result lines.** A long action (scan,
  join, form, take-over, ping) shows its progress in its own line, under the board-wide operation lock where it
  changes the network. The result stays visible after leaving the page and coming back.
- **Every request has a timeout** (Global Constraints). Waits use one request at a time and a "done" flag, so a late
  answer never changes a finished result.
- **No `sessionStorage` cache** of Thread answers. Nothing with a key in it is stored.

*Thread network*
- **The page starts with Home Assistant and the network's identity**, then Leader, Identifiers and Thread addresses
  (the Dashboard cards that move here), then the three ways to change the network. The Home Assistant URL gets a Copy
  button (spec).
- **The confirm question reads the current network from the store's `status.thread`** (name, channel, PAN ID). The
  old page fetched the whole active dataset, with the network key, for those three values.
- **The scan-join dialog loses its PSKd option.** The board refuses every join whose network key is not 32 characters
  (`esp_br_web_base.c:366-373`), so the option cannot have worked.
- **Form loses Commissioning passphrase, On-mesh prefix and Default Route.** The board parses them and applies none
  (`esp_br_web_api.c:625-671`).
- **"Joined" names the network.** After a join or form the page reads the status and says "Joined <name> as <role>".
  When the board ends up on another network than the one asked for, the line says so.
- **Secrets are cleared.** The pasted dataset, the key fields and the own-dataset box are emptied after a success and
  on leaving the page. The own dataset is masked until "Show" and has a Copy button. The PSKc goes back to hidden when
  the page is left or Thread stops.
- **After a join or form everything is read again** and the scan list is cleared (its row numbers are only valid for
  the board's latest scan).

*Routing*
- **The Dashboard's "IPv6 prefix delegation" card becomes two rows in the method panel** ("Client", "Delegated
  prefix"), from the store's `status.pd`. The page no longer asks `/device/status` itself.
- **The page description says "Changes apply when you press Save: no reboot, no trial."** (as `docs/routing.md`).
- **PUT `/device/routing` gets a 10 s timeout.** After a 500 `no_memory` the page reads the settings again at once,
  because the board has applied them.

*Mesh tools*
- **One page, four sections:** Commission a device, Thread addresses, On-mesh prefix, Ping.
- **Commission uses Thread REST** (`/node/commissioner/state` and `/node/commissioner/joiner`) instead of the Thread
  web GUI's `POST /commission`. The old call only starts the commissioner on the first click and reports success
  without adding the joiner (`esp_br_web_api.c:917-959`: the OpenThread lock is held across its whole loop). The new
  flow starts the commissioner, waits until it is active, then adds the joiner. The section shows the commissioner's
  state and has "Stop commissioner".
- **Addresses and prefixes are checked before they are sent.** An address must be an IPv6 address. A prefix must
  match the old Network page's rule (up to four groups ending in `::`). This also keeps a 42 or 43 character prefix
  away from the board, which would overflow a buffer there (`esp_br_web_api.c:104-108`).
- **Failures say why.** A refused address list shows the reason instead of "No addresses". A failed add or remove
  shows the board's reason. A ping the board drops without an answer (a bad address, or another ping running) says
  so instead of "Connection error".
- **The address list is read again after a prefix is added or deleted.**
- **Ping's loss badge is red when nothing was sent** (today 0 of 0 is green next to "100% loss").

*Console*
- **Leaving the page closes the session** (code 1000) and stops reconnecting, as the Logs page does for its viewer.
- **"Turn the console on" appears as soon as the board closes a session with 4003**, not after a reload. A failed
  PUT shows its error. The off card's counterpart is new: a "Turn the console off" button while it is on.
- **While another session holds the console the button reads "Take over"** instead of "Connect".
- **The output follows new lines only while it is scrolled to the end.**

*Zigbee*
- **The page shows the state in words** (title and line of the strip's Zigbee segment), because a phone shows only
  the strip's lights. `zigbeeState` is exported for it; the title stays "Coordinator starting".
- **The reason is shown in every state that has one** (today only for `idle` and `incompatible`).
- **The same-channel warning is on the page too**, with the way to Radios.
- **Counts and sizes use the Plan 2 formats** (`groupNumber`, `bytesText`).

## Global Constraints

- **Branch:** all work lands on `feat/webui-redesign-plan3`. The PR targets `feat/webui-redesign-plan2`. Nothing merges
  to master.
- **Old UI:** keeps working unchanged at `/` and its `.html` names. `make test-tools` keeps passing; the old page
  tests stay until the switch-over.
- **API:**
  - No firmware change. Only endpoints in `docs/api.md` are used; Task 1 adds the Thread web GUI ones to it.
  - Thread REST and Thread web GUI calls are made only by the Thread network, Mesh tools and Console pages. Routing
    and Zigbee call only `/device/...`.
  - The shell, the Overview and the rescue pages are untouched by this rule change.
- **Not rescue pages:** with the radio in fault, during a packet capture or with Thread stopped, each page of this
  plan shows its gate line and sends no Thread REST or Thread web GUI request. Exceptions: the Leader section keeps
  reading and writing `/device/thread`; Routing keeps its settings form when the board still answers
  `/device/routing`.
- **No internet:** nothing in this plan makes the board contact the internet.
- **Secrets:** a network key, PSKc, PSKd or dataset is never put in a URL, in browser storage or in a console log,
  and is rendered only as text.
- **Polling** (all pause while `document.hidden`; page pollers also pause while an operation runs):
  - The board store: unchanged, except `/device/zigbee` every 2 s while its state is `starting`.
  - Thread network: `/get_properties` then `/ipaddr` every 10 s, and `/device/thread` with `/node` every 5 s, all only
    while the gate is open (`/device/thread` always). During a take-over watch: both Leader reads every 1 s for at
    most 30 s, and the 5 s poll rests.
  - Routing: `/device/routing` every 5 s.
  - Mesh tools: `/node/commissioner/state` every 5 s while its state is not `disabled`. Nothing else polls.
  - Console: no polling. `/device/console` is read on open, 1.5 s later when a session exists, and before a reconnect.
  - Zigbee: nothing of its own; the store's `zigbee` signal.
- **Timeouts:**
  - GET: 5000 ms, except `GET /available_network` (the scan): 35000 ms.
  - `POST /join_network`: 15000 ms. `POST /form_network`, `PUT /node/dataset/active`, `PUT /node/state`: 10000 ms.
  - `PUT /device/thread`, `PUT /device/console`: 5000 ms. `PUT /device/routing`: 10000 ms.
  - `POST /ping`: `count × 1000 + 6000` ms (the board holds the request for up to `count × 1000 + 4000` ms).
  - `POST /add_ipaddr`, `/delete_ipaddr`, `/add_prefix`, `/delete_prefix`, commissioner requests: 10000 ms.
- **Waits:**
  - Attach after a join: `/node/state` every 2000 ms for at most 60 s. After a form: at most 40 s.
  - Commissioner start: `/node/commissioner/state` every 500 ms for at most 10 s.
  - Console reconnect: after 1 s, 2 s, then every 5 s, only while the page is open.
- **Words:** sentence case, the docs' vocabulary. Server text renders as text only; no `dangerouslySetInnerHTML`.
  Links are made only from this app's routes and the fixed documentation URLs.
- **Size budget** (`make web-size`):
  - packed new UI at most 400 KB;
  - first-screen JS + CSS at most 90 KB gzipped, which counts the entry chunk and the one CSS file;
  - the first load of `/ui/` and of every rescue page at most 6 requests under `/ui/`; a page of the lazy chunk at
    most 7.
- **Breakpoints:** phone below 700 px, tablet 700–1099 px, wide 1100 px and up.
- **On-board checks:** no flashing inside tasks. One batched on-board pass after review (see the end).

## Review Focus

1. **A page chunk that cannot be loaded.**
   - A firmware install from another tab replaced the web image, or the board does not answer.
   - Expected: the page area says the page could not be loaded and offers Reload; the shell, the strip and the other
     pages keep working.
   - Pinned in Task 1 and in Task 10's end-to-end test.
2. **Thread stops while a Thread page is open or an action runs** (a capture starts, the radio faults, the mode is
   changed on Radios).
   - Expected:
     - within one status poll the gate line replaces the page content;
     - a running action ends with its own error line and releases the operation lock;
     - no request repeats without end.
   - Pinned in Task 1 and in the "Thread stops" scenarios of Tasks 6, 7 and 9.
3. **Secrets on the screen and in memory** (the network key inside a dataset, the PSKc, a PSKd, console output).
   - Expected: masked until shown; cleared after a success and on leaving the page; never in a URL, in storage or in
     a log line.
   - Pinned in Tasks 5, 6, 7 and 9.
4. **Hostile or long text from the mesh and from the air** (network names in scan results, console output, a BGP
   peer's last error, the Zigbee client address, reason strings).
   - Expected: shown as text; long values wrap or scroll inside their box; nothing becomes markup, a class name or a
     link.
   - Pinned in Tasks 2, 3, 6 and 9.
5. **The board answers late, not at all, or with HTTP 200 and an error inside** (a scan takes 30 s, a ping is
   dropped without an answer, a join is refused with status 200, the board never attaches).
   - Expected: a bounded wait with one request in flight, a text that says what happened, the controls enabled again;
     an answer that arrives after the wait ended changes nothing.
   - Pinned in Task 1 (the client) and Tasks 6 and 7.

---

### Task 1: Shared Thread machinery — gate, Thread API client, lazy page chunk

**Files:**
- Create:
  - `p4/web/src/state/thread_gate.ts`, `p4/web/src/ui/thread_gate.tsx` (+ `.module.css`);
  - `p4/web/src/api/thread.ts`;
  - `p4/web/src/pages/thread_pages.ts`: the lazy chunk's only entry. It exports
    `pages: Partial<Record<string, ComponentType>>`, keyed by NAV id, and is empty until Task 2;
  - `p4/web/src/shell/page_load_error.tsx`.
- Modify:
  - `p4/web/src/api/client.ts`: a failure's `detail` falls back to the body's `ErrorMessage`, then `message`, when it
    has no `detail` string (Thread REST and Thread web GUI refusals);
  - `p4/web/src/shell/shell.tsx`: lazy routes for the pages of this plan, each inside the load-error boundary;
  - `p4/web/vite.config.ts`: `build.cssCodeSplit: false` (one CSS file);
  - `docs/api.md`: a section "Thread web GUI endpoints the web UI uses" (`/get_properties`, `/ipaddr`,
    `/add_ipaddr`, `/delete_ipaddr`, `/add_prefix`, `/delete_prefix`, `/available_network`, `/join_network`,
    `/form_network`, `/ping`): method, body, reply envelope, refusals, as the behaviour lists record them from the
    board code;
  - `docs/superpowers/specs/2026-12-03-webui-redesign-design.md`, "Build": the Thread and Zigbee pages are one split
    chunk, and a split page's first load is 7 requests;
  - `STYLEGUIDE.md`, Web UI section: two bullets (below).
- Test: `tests/state/thread_gate.test.ts`, `tests/ui/thread_gate.test.tsx`, `tests/api/thread.test.ts`,
  `tests/api/client.test.ts` (the fallback), `tests/shell/shell.test.tsx` (lazy routes and the load error).

**Interfaces:**
- Produces:
  - `thread_gate.ts`:
    - `type GateLevel = 'radio' | 'running' | 'network'`;
    - `type Gate = { text: string; href: string; label: string }`;
    - `threadGate(status: DeviceStatus | null, level: GateLevel): Gate | null`.
    - Rules, first match (texts from `MgmtLogic.modeBanner` and `DeviceCommon.threadNotice`):

      | Condition | Text | Link |
      | --- | --- | --- |
      | `status` null | no gate (the offline banner speaks) | |
      | `otbr_channel === null` | "No radio is in Thread border router mode, so there is no Thread network." | Open Radios |
      | mode `NO_RADIO` | "No radio in OTBR mode: the radio that runs Thread is unavailable (<fault_reason>)." | Open Radios |
      | mode `RADIO_FAULT`, level `radio` | the `NO_RADIO` text | Open Radios |
      | mode `RADIO_FAULT`, other levels | "The radio is not working (<fault_reason>), so the Thread network cannot run." | Open Firmware |
      | level `radio` | no gate | |
      | mode `SNIFFER` | "A packet capture is running: the Thread network is stopped until it ends." | Open Packet capture |
      | mode `STARTING` | "The Thread stack is starting." | none (`href` and `label` empty) |
      | mode not `BR_RUNNING` | "The border router is in mode <mode>." | Open Overview |
      | level `network`, `thread` not null and not `partial`, role `disabled` or `detached` | "This border router is not on a Thread network yet." | Form or join one (Thread network) |
      | otherwise | no gate | |

      The parenthesis appears only with a `fault_reason`. A status without `otbr_channel` (older firmware) counts as
      having a radio.
  - `<ThreadGate level={…}>{children}</ThreadGate>`: reads the store's `status`; renders the gate line (a
    `role="status"` paragraph with its link) instead of `children`, or `children` when there is no gate.
  - `api/thread.ts`:
    - `guiRequest<T>(method, path, opts?): Promise<ApiResult<T>>`. HTTP 200 with `error === 0` gives
      `{ ok: true, data: result }`. HTTP 200 with another `error` gives
      `{ ok: false, status: 200, error: 'ot_<n>', detail: message }`. Everything else is what `request()` returns.
    - `threadErrorMessage(r): string`, ported from `apiFailureText`:
      - 403: "Refused on the management address: open the web UI on the Thread backbone address for Thread changes."
      - 409: "The board is busy (<detail>)." or "The board is busy."
      - 503: "The Thread network is not running (<detail>)." or without the parenthesis
      - status 200 (an OpenThread error): the `detail`, or "The board refused the request."
      - otherwise `errorMessage(r)`.
  - Lazy chunk: `shell.tsx` lists the ids of the chunk's pages (`LAZY_PAGE_IDS`: `thread-network`, `routing`,
    `mesh-tools`, `console`, `zigbee`), loads `pages/thread_pages.ts` with one dynamic import and takes each page
    from its `pages`. An id the chunk does not have yet keeps its placeholder, so every task leaves the branch
    working. While the chunk loads, the old route stays on screen (preact-iso's behaviour). When the import fails,
    `<PageLoadError>` shows
    "This page could not be loaded. The board may have new firmware, or it does not answer." and a Reload button
    (`location.reload()`).
  - Styleguide bullets:
    - "Thread and Zigbee pages are imported only through `pages/thread_pages.ts`, the lazy chunk. Nothing in the
      entry chunk (`shell/`, `state/`, `ui/`, `lib/`, the Plan 1 and 2 pages) imports them."
    - "Thread web GUI calls go through `api/thread.ts` (`guiRequest`, `threadErrorMessage`); Thread REST calls through
      `request()`."

BDD skeleton (behaviour spec: the guard cases of `test_mgmt_pages.py`, `TestHideRule`,
`TestThreadPagesWithoutRadio`):

```
thread_gate
    threadGate
        (one scenario per row of the table above, with its text and link; fault_reason with and without)
        On a status without otbr_channel
            - gives no radio gate
        On level network with thread partial
            - gives no gate
ThreadGate
    On an open gate
        - renders the children and no status line
    On a gate
        - renders the line and its link, and not the children
    On the store's status changing to a gated mode
        - replaces the children with the line
    On a hostile fault_reason
        - renders it as text
api/client
    request
        On a failure body with ErrorMessage and no detail
            - detail is the ErrorMessage
        On a failure body with message and no detail
            - detail is the message
        On a failure body with detail
            - detail is unchanged
api/thread
    guiRequest
        On HTTP 200 with error 0
            - resolves ok with data = result
        On HTTP 200 with error 7
            - resolves not ok with status 200, error 'ot_7' and detail = message
        On HTTP 409 with the envelope
            - resolves not ok with status 409 and detail = message
        On no answer
            - resolves not ok with status 0
    threadErrorMessage
        (one scenario per rule above)
shell
    On a route of the lazy chunk
        - renders the page once the chunk has loaded
    On a lazy id the chunk does not have
        - renders the placeholder
    On the chunk failing to load
        - shows the load-error text and a Reload button; the strip and the sidebar are still there
    On Reload
        - calls location.reload
```

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task1-red.log`.
- [ ] **Step 3: Implement** the gate, the client changes, the lazy route wiring and the load error.
- [ ] **Step 4: Write** the `docs/api.md` section, the spec line and the styleguide bullets.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task1-green.log`.
- [ ] **Step 6: Build and check the size.** `make web-build web-size 2>&1 | tee <scratch>/task1-size.log`.
  Expected: one CSS file; the entry chunk within 90 KB gzipped.
- [ ] **Step 7: Commit** — `feat(web): Thread gate, Thread API client and the lazy page chunk`.

### Task 2: Zigbee coordinator page

**Files:**
- Create: `p4/web/src/pages/zigbee/logic.ts`, `zigbee_page.tsx`, `zigbee_page.module.css`
- Modify:
  - `p4/web/src/api/types.ts`: `DeviceZigbee` as the board sends it (`radio: {…} | null`, `last_client` with
    `address` and `left` only, `started: number | null`, named counters);
  - `p4/web/src/state/board.ts`: the Zigbee poller (below), `zigbeeError`;
  - `p4/web/src/shell/status_logic.ts`: export `zigbeeState` and `radioName`;
  - `p4/web/src/lib/format.ts`: `epochText`, `hex16`, `extendedText`;
  - `p4/web/src/pages/thread_pages.ts`, `shell/shell.tsx`: register `zigbee`.
- Test: `tests/pages/zigbee/logic.test.ts`, `tests/pages/zigbee/zigbee_page.test.tsx`, `tests/state/board.test.ts`,
  `tests/lib/format.test.ts`, `tests/shell/shell.test.tsx` (the placeholder case moves to Topology).

**Interfaces:**
- Consumes: Task 1's lazy chunk; `CopyField`, `Panel`, `Row`, `Chip`, `PageSections`; `groupNumber`, `bytesText`.
- Produces:
  - `board.ts`:
    - `zigbeeError: Signal<string>`: `errorMessage` of the last failed `/device/zigbee` read, `''` after a good one;
    - a 409 sets `zigbee` to null (the coordinator is not there);
    - an answer that arrives after `zigbee_channel` went away is dropped;
    - the poll runs every 2 s while the last answer's state is `starting`.
  - `format.ts`:
    - `epochText(seconds: number | null | undefined): string`: `"-"` for null, `"clock not set"` for 0, otherwise the
      browser's local date and time;
    - `hex16(n: number): string`: `0x` and four lower-case hex digits;
    - `extendedText(hex: string): string`: as the old `extendedText` (behaviour list, section 4).
  - `logic.ts`: `zhaPath(host)`, `clientView(z)` (the three variants), `networkRows(z)`, `trafficRows(z)`,
    `memoryView(z)`, `sharedChannel(status, z): number | null`, `reasonLine(z): string | null`.
  - `<ZigbeePage>` sections: the state panel (title, line, reason, and the facts Radio, Running since, Radio
    resets), the same-channel warning, Connect Home Assistant, Client, Network, Radio traffic, Memory, Firmware.

BDD skeleton (behaviour spec: `test_zigbee_page.py` and the Zigbee cases of `test_status_page.py`):

```
board store
    On /device/zigbee answering state starting
        - polls again after 2 s
    On /device/zigbee answering 409
        - sets zigbee to null
    On a failed read
        - keeps the last answer and sets zigbeeError
    On an answer arriving after zigbee_channel became null
        - leaves zigbee null
format
    epochText
        (null, 0 and a time)
    hex16, extendedText
        (the old cases)
zigbee.logic
    (one scenario per function: the three client variants, radio null gives dashes, counts in groupNumber format,
     shared channel equal / different / Thread unknown / radio null)
ZigbeePage
    On zigbee_channel null
        - shows "Zigbee is not active: no radio runs the Zigbee coordinator." and a link to Radios
        - sends nothing
    On a channel set and no answer yet
        - shows the not-active text until the first answer
    On a running coordinator with a client
        - shows the state title and line, the facts and every card with its values
        - shows the ws:// path of location.host with a Copy button
    On no_radio with a reason
        - shows the reason line
    On radio null
        - the Network card shows dashes
    On Thread and Zigbee on the same channel
        - shows the warning text and a link to Radios
    On a failed read
        - shows the error line and keeps the last values
    On a body without counters or heap
        - renders dashes and does not throw
    On hostile client address, reason and firmware text
        - renders them as text
```

- [ ] **Step 1: List the behaviours** of the old tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task2-red.log`.
- [ ] **Step 4: Implement** the type, the store changes, the helpers, the page and its route.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task2-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Zigbee coordinator page`.

### Task 3: Routing page

**Files:**
- Create: `p4/web/src/pages/routing/logic.ts`, `routing_state.ts`, `routing_page.tsx`, `method_panel.tsx`,
  `omr_panel.tsx`, `bgp_panel.tsx`, `ripng_panel.tsx`, `routing_page.module.css`; `p4/web/src/ui/action_bar.tsx`
  (+ `.module.css`)
- Modify: `p4/web/src/api/types.ts` (`DeviceRouting.status.bgp` and `.ripng` typed), `pages/thread_pages.ts`,
  `shell/shell.tsx`
- Test: `tests/pages/routing/logic.test.ts`, `routing_state.test.ts`, `routing_page.test.tsx`,
  `tests/ui/action_bar.test.tsx`

**Interfaces:**
- Consumes: `<ThreadGate level="radio">`; `runOperation`; `usePagePoller`; the store's `status.pd`; `durationText`,
  `groupNumber`; `Chip`, `Field`, `MessageLine`, `PageSections`.
- Produces:
  - `logic.ts`, ported from `RoutingLogic` with today's texts:
    - `draftFromState(state): Draft`, `bodyFromDraft(draft): RoutingBody`, `visibleSections(draft)`,
      `dirtyCount(saved, draft): number`;
    - `adopt(saved: Draft | null, draft: Draft | null, next: DeviceRouting): { saved: Draft; draft: Draft }`: the rule
      that keeps a dirty draft, and a prefix typed behind Automatic, across a refresh;
    - `methodHint(state, pd): string`, `pdRows(pd): { client: string; prefix: string }` (the Dashboard's `pdText`);
    - `fieldError(detail): { key: ErrorKey; text: string } | null`, `bgpHiddenNote(text): string`;
    - `stateChip(state): { text: string; tone }`, `ownPrefixNote(status): string | null`,
      `sessionRows(state): SessionRow[]`, `announcedText(state): string[] | string`.
  - `routing_state.ts`: signals `routing`, `saved`, `draft`, `errors`, `line`, `stale`; `loadRouting()`,
    `edit(change)`, `discard()`, `save()` (under `runOperation('Routing')`).
  - `<ActionBar text primary secondary>`: the sticky bar with the unsaved count, "Discard changes" and "Save".
  - `<RoutingPage>` sections: "How your router reaches the mesh" (four method cards, "In use now" chips, the hint,
    the two prefix delegation rows), "OMR prefix", "BGP" (form, peers, sessions table), "RIPng".

BDD skeleton (behaviour spec: every case in `test_routing_page.py` and the routing cases listed above):

```
routing.logic
    (one scenario per ported function, with the old cases and texts; counts in groupNumber format)
    adopt
        On a clean draft
            - the draft follows the new answer
        On a dirty draft
            - the draft is kept; saved follows the new answer
        On a prefix typed behind Automatic
            - it is carried into the new draft
    pdRows
        (running with a prefix, running without: "None received", state null: "unknown (OpenThread was busy)")
routing_state
    save
        On 200
            - adopts the answer as saved and draft; line "Saved. The board uses the new settings now."
        On 400 naming a field
            - sets that field's error; the line stays empty; the draft stays
        On 400 naming a bgp field while another method is picked
            - line "BGP settings: <text> Pick BGP to fix them."
        On 400 naming no known field
            - line is errorMessage with the detail
        On 500 no_memory
            - shows the error and reads /device/routing again at once
        On no answer within 10 s
            - shows the error; the controls are enabled again
RoutingPage
    On load
        - polls /device/routing every 5 s; the stored method's card is pressed and marked "In use now"
        - shows the method hint and the two prefix delegation rows from the store's status.pd
        - sends no /device/status request
    On picking another method
        - presses that card and shows its area; the "In use now" chip stays on the stored one
        - shows the action bar "1 unsaved change"
    On typing while a poll answers
        - keeps the typed value and the bar
    On Add peer twice
        - shows two peer rows and disables Add peer
    On the sessions table
        - a row shows the address, the state chip, "AS<asn> · iBGP" and the dropped count
    On own prefix not in use
        - shows "<own> (not in use: another border router's prefix is preferred)"
    On Save in flight
        - every card, input and peer control is disabled
    On Discard changes
        - the draft is the saved settings again; errors and the line are cleared
    On GET 503 with the radio gate
        - shows the gate line instead of the form
    On GET 503 with Thread up
        - shows "The routing state could not be read: …" and keeps the last values
    On another operation running
        - Save and every control are disabled
    On a hostile peer last_error and router_id
        - renders them as text
```

- [ ] **Step 1: List the behaviours** of the old tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task3-red.log`.
- [ ] **Step 4: Implement** the logic, the state, the action bar, the page and its route.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task3-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Routing page`.

### Task 4: Thread network logic

**Files:**
- Create: `p4/web/src/pages/network/logic.ts`, `leader_logic.ts`, `dataset_logic.ts`; `p4/web/src/lib/ipv6.ts`
- Test: `tests/pages/network/logic.test.ts`, `leader_logic.test.ts`, `dataset_logic.test.ts`,
  `tests/lib/ipv6.test.ts`

**Interfaces:**
- Produces (ported with today's texts unless a change is listed; the behaviour list's section 4 has every rule):
  - `leader_logic.ts`, from `LeaderLogic`: `leaderView(thread, node, pending): LeaderView` (role, weights, breakdown,
    who, markers, slider label, verdict with its tone, hint, `canBecome`, `dirty`), `leaderName(node)`,
    `signed(n)`, `markerPct(weight)`.
  - `dataset_logic.ts`, from `DatasetJoin`:
    - `parseDatasetTlvs(text): { ok: true; network: { name; channel; panId } } | { ok: false; problem: string }`;
    - `describeNetwork(network): string`;
    - `joinErrorMessage(step: 'dataset' | 'state' | 'enable', status: number): string`.
  - `logic.ts`:
    - `currentNetwork(status): { name: string; channel: number; panId: string } | null` from `status.thread` (null
      when Thread has no dataset or is not running);
    - `replaceQuestion(action: string, current): string` and `confirmQuestion(target, current): string`, the old
      questions;
    - `validateForm(form): { field: FormField; text: string }[]` for name (1–16 bytes), network key (32 hex), PAN ID
      (`0x0000`–`0xfffe`), channel (11–26) and extended PAN ID (16 hex); no passphrase, prefix or default route;
    - `formBody(form)`, `randomNetwork(random: () => number): FormValues`;
    - `validateJoinKey(text): string | null`;
    - `joinBody(index, key)`: `{ index, credentialType: 'networkKeyType', networkKey, pskd: '' }` (the board refuses a
      body without the `pskd` key);
    - `scanRows(result): ScanRow[]`, `scanSummary(n): string`;
    - `networkRows(props): Row[]`, `identifierRows(props): Row[]`, `maskPskc(pskc, shown): string`,
      `addressRows(list): AddressRow[]`, from `StatusLogic`;
    - `joinedLine(asked, status, role): string`: "Joined <name> as <role>.", or "The board is <role> on <name>, not on
      <asked>." when the names differ.
  - `lib/ipv6.ts`:
    - `isIpv6Address(text): boolean` (hex groups, one `::`, an optional embedded IPv4 tail, no zone, no prefix
      length);
    - `prefixProblem(text): string | null`: the old Network rule, `/^[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{1,4}){0,3}::$/`,
      with its text "On-mesh prefix: up to four groups of a /64 prefix ending in "::", e.g. fd12:3456:789a::."

BDD skeleton (behaviour spec: `test_leader_page.py`, the logic classes of `test_network_page.py` and
`test_mgmt_pages.py`, the moved logic cases of `test_status_page.py`):

```
leader_logic
    leaderView
        (every row of the old verdict and hint tables, the slider label with and without a pending value,
         weights unknown, node null with and without a weight)
dataset_logic
    parseDatasetTlvs
        (every old case: valid, bad hex, odd length, truncated TLV, each missing TLV, upper case, whitespace)
    joinErrorMessage
        (every old case)
network.logic
    currentNetwork
        On thread null, on a role without a dataset, on partial
            - gives null
        On a running network
            - gives its name, channel and PAN ID
    replaceQuestion, confirmQuestion
        (the old cases, with and without a current network)
    validateForm
        (every old case for the five fields; a 16-byte name of multi-byte characters; a 17-byte name)
        On the three dropped fields
            - they are not part of the form
    randomNetwork
        On a fixed random source
            - gives a valid name, key, PAN ID and extended PAN ID
    validateJoinKey
        (empty, 31 characters, non-hex, valid)
    maskPskc
        (hidden gives eight dots whatever the length; "-" stays "-")
    joinedLine
        (same name; another name; no name known)
ipv6
    isIpv6Address
        (full, compressed, "::", embedded IPv4, link-local; refused: empty, a zone, a prefix length, two "::",
         five-digit groups, an IPv4 address, text)
    prefixProblem
        (one to four groups ending in "::" pass; no "::", five groups, a "/64" suffix and 42 characters fail)
```

- [ ] **Step 1: List the behaviours** of the old logic tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task4-red.log`.
- [ ] **Step 4: Implement** the four modules.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task4-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Thread network logic`.

### Task 5: Thread network page — Home Assistant, identity, Leader, identifiers, addresses

**Files:**
- Create: `p4/web/src/pages/network/network_state.ts`, `leader_state.ts`, `network_page.tsx`, `ha_section.tsx`,
  `identity_section.tsx`, `leader_section.tsx`, `network_page.module.css`
- Modify: `p4/web/src/api/types.ts` (`DeviceThread`, `NodeInfo`, `IpAddr`), `pages/overview/logic.ts` (export what
  `ha_section` needs from `haView`, unchanged in behaviour), `pages/thread_pages.ts`, `shell/shell.tsx`
- Test: `tests/pages/network/network_state.test.ts`, `leader_state.test.ts`, `network_page.test.tsx`,
  `leader_section.test.tsx`

**Interfaces:**
- Consumes: Task 4's logic; `<ThreadGate level="running">`; `guiRequest`; `usePagePoller`; `holdOperation`;
  `CopyField`, `ConfirmDialog`, `PageSections`, `Fold`; `haView`.
- Produces:
  - `network_state.ts`: signals `props` (`/get_properties` result), `addresses`, `stale`, `pskcShown`;
    `loadNetwork()` (properties, then addresses; skipped while gated); `resetSecrets()` (hides the PSKc), called when
    the page unmounts and when the gate closes.
  - `leader_state.ts`: signals `thread`, `node`, `pending`, `saveLine`, `becomeLine`, `watching`; `loadLeader()`
    (`/device/thread`, and `/node` only while the gate is open); `setPending(n)`; `saveWeight()`;
    `becomeLeader()` (PUT, then the 1 s watch for at most 30 s, under `holdOperation('Become leader')`).
  - `<NetworkPage>`: `PageSections` in this order: Home Assistant, Thread network, Leader, Identifiers, Thread
    addresses, then the three sections of Task 6. Leader sits outside the gate; the others inside it.

BDD skeleton (behaviour spec: the page classes of `test_leader_page.py`, the moved page cases of
`test_status_page.py`):

```
network_state
    loadNetwork
        On BR_RUNNING
            - reads /get_properties, then /ipaddr
        On a gate
            - sends nothing
        On a failed properties read
            - keeps the last values and sets stale
    resetSecrets
        - sets pskcShown to false
leader_state
    saveWeight
        On 200
            - adopts the reply, clears pending, line "Saved."
        On 200 with applied false
            - line "Saved. " + the detail, or "It is applied within seconds or when Thread starts."
        On a refusal
            - shows the error; pending and Save stay
        After any outcome
            - reads /node again
    becomeLeader
        On 200 started
            - line "Taking over: the mesh is reattaching ..."; reads both every 1 s; the 5 s poll rests
        On node.state leader within 30 s
            - line "This board is the leader now."; releases the lock
        On 30 s without it
            - line "This board is not the leader after 30 s. Check the role again in a moment."; releases the lock
        On another reply
            - line "The board did not start the take-over." or the error; reads both again
NetworkPage
    On load with Thread running
        - shows the Home Assistant URL with Copy, its notes and the guide link
        - shows the Thread network rows and the identifier rows from /get_properties
        - shows the address table with origin and state chips
    On a role of disabled or detached
        - shows "This border router is not part of a Thread network yet." above the rows
    On PSKc Show and Hide
        - shows the value, then eight dots again
    On leaving the page and coming back
        - the PSKc is hidden again
    On a gated mode
        - shows the gate line; the Leader section is still there with its slider
        - sends no /get_properties, /ipaddr or /node request
    On hostile network name and address text
        - renders them as text
LeaderSection
    On load
        - shows the role, both weights, the breakdown, the verdict and the hint
    On moving the slider
        - shows the would-be weight "(weight N, not saved)", enables Save and disables Become leader
    On Become leader
        - opens the dialog with both weights and the leader's name; Cancel and Escape send nothing
    On confirming
        - sends {become_leader: true} and shows the watch line
    On leaving the page during the watch and coming back
        - the watch line is still shown and the controls stay disabled
    On another operation running
        - the slider, Save and Become leader are disabled
```

- [ ] **Step 1: List the behaviours** of the old page tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task5-red.log`.
- [ ] **Step 4: Implement** the state modules, the sections and the route.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task5-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Thread network page with Home Assistant, identity and Leader`.

### Task 6: Thread network page — scan, join and form

**Files:**
- Create: `p4/web/src/pages/network/change_state.ts`, `attach_watch.ts`, `discover_section.tsx`,
  `join_dialog.tsx`, `dataset_section.tsx`, `form_section.tsx`
- Modify: `p4/web/src/pages/network/network_page.tsx` (the three sections)
- Test: `tests/pages/network/attach_watch.test.ts`, `change_state.test.ts`, `discover_section.test.tsx`,
  `dataset_section.test.tsx`, `form_section.test.tsx`

**Interfaces:**
- Consumes: Tasks 4 and 5; `guiRequest`, `threadErrorMessage`; `holdOperation`; `ConfirmDialog`, `Modal`, `Field`,
  `Fold`, `MessageLine`; the store's `status` and `refreshStatus`.
- Produces:
  - `attach_watch.ts`: `waitForRole(maxMs: number, onTick: (role: string) => void, signal: AbortSignal):
    Promise<'child' | 'router' | 'leader' | 'timeout' | 'aborted'>`. It reads `/node/state` every 2000 ms, one request
    at a time, and ignores an answer that arrives after it resolved.
  - `change_state.ts`: signals `scan` (`idle | scanning | { rows } | { problem }`), `scanLine`, `joinLine`,
    `datasetLine`, `formLine`, `ownDataset` (`{ text, shown, line }`), `busy`; and the actions, each under
    `holdOperation`:
    - `runScan()`: `GET /available_network`, 35 s;
    - `joinScanned(index, key, asked)`: `POST /join_network`, then `waitForRole(60000)`;
    - `joinDataset(hex, asked)`: the old `joinWithDataset` steps (`PUT /node/dataset/active` as `text/plain`;
      `GET /node/state`; `PUT /node/state` `"enable"` only when the role is `disabled`), then `waitForRole(60000)`;
    - `formNetwork(values)`: `POST /form_network`, then `waitForRole(40000)`;
    - `readOwnDataset()`: `GET /node/dataset/active` as text;
    - `afterChange()`: clears the scan list, the pasted dataset, the key and the own-dataset box, refreshes the
      status, and reloads properties, addresses and the Leader reads;
    - `clearSecrets()`: called when the page unmounts.
  - Sections: "Join another network" (Scan with its table and the key dialog; "Join with dataset" with the preview),
    "Form a new network", "This board's dataset" (masked box, Show, Copy).

BDD skeleton (behaviour spec: the behaviour list's sections 3.3–3.6 and 5.1–5.6; the old tests cover none of it):

```
attach_watch
    waitForRole
        On role router at the second read
            - resolves 'router' and stops reading
        On no attached role within maxMs
            - resolves 'timeout'
        On a slow read
            - does not start a second request meanwhile
        On an answer after the timeout
            - changes nothing
        On abort
            - resolves 'aborted' and stops reading
change_state
    runScan
        On a result with networks
            - rows in the board's order; line "Found N network(s)"
        On a result with none
            - line "Found 0 network(s)"; the table says "No networks found"
        On an error reply
            - line "Scan failed: <message>"
        On no answer within 35 s
            - line says the scan got no answer; the Scan button is enabled again
    joinScanned
        On a refused join (HTTP 200 with an error)
            - line "Join failed: <message>"; releases the lock
        On acceptance and an attached role
            - line from joinedLine; afterChange ran
        On acceptance and no attached role in 60 s
            - line "Timed out — the board may still be trying to attach"; releases the lock
    joinDataset
        On each failing step
            - line is joinErrorMessage for that step and status
        On success
            - line from joinedLine; the pasted dataset is cleared
    formNetwork
        On a refusal
            - line "Formation failed: <message>"
        On success
            - line "Network formed — role: <role>"; afterChange ran
        On no attached role in 40 s
            - line "Timed out — check the board's state"
    clearSecrets
        - empties the pasted dataset, the key and the own-dataset box
DiscoverSection
    On Scan
        - disables the button, shows "Scanning for Thread networks..." and then the rows
    On Join in a row
        - opens the key dialog for that network, with an empty key field
    On a bad key
        - shows the problem in the dialog and sends nothing
    On a valid key
        - asks the replace question with the current network's name; Cancel sends nothing
    On a hostile network name from a beacon
        - renders it as text in the table, the dialog and the question
DatasetSection
    On typing a valid dataset
        - shows "Network: <name> (channel N, PAN 0x....)" and enables Join
    On typing a bad dataset
        - shows the parse problem and keeps Join disabled
    On opening "This board's dataset"
        - reads it once; the box shows dots until Show; Copy copies the dataset
    On no dataset on the board
        - shows "This board has no network yet."
    On closing the fold or leaving the page
        - the box is emptied
FormSection
    On load
        - fills random values; the channel is 15; there is no passphrase, prefix or default route field
    On "New random values"
        - replaces name, key, PAN ID and extended PAN ID; the channel stays
    On a bad field
        - marks it invalid, opens Advanced when the extended PAN ID is bad, and shows every problem text
    On a valid form
        - asks the replace question, then sends the body with the channel as a number
All three
    On another operation running
        - Scan, both Joins and Form are disabled
    On leaving the page during an attach wait and coming back
        - the progress line is still shown and the controls stay disabled
    On Thread stopping during an attach wait
        - the wait ends with its timeout or error line; the gate line replaces the sections; the lock is released
```

- [ ] **Step 1: List the behaviours** of the behaviour list's sections above with their new test (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task6-red.log`.
- [ ] **Step 4: Implement** the watch, the state and the three sections.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task6-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Thread network scan, join and form`.

### Task 7: Mesh tools page — commission, addresses, on-mesh prefix, ping

**Files:**
- Create: `p4/web/src/pages/mesh_tools/logic.ts`, `tools_state.ts`, `mesh_tools_page.tsx`, `commission_section.tsx`,
  `addresses_section.tsx`, `prefix_section.tsx`, `ping_section.tsx`, `mesh_tools_page.module.css`
- Modify: `p4/web/src/api/types.ts` (`Joiner`, `PingResult`), `pages/thread_pages.ts`, `shell/shell.tsx`
- Test: `tests/pages/mesh_tools/logic.test.ts`, `tools_state.test.ts`, `mesh_tools_page.test.tsx`

**Interfaces:**
- Consumes: `<ThreadGate level="network">`; `guiRequest`, `threadErrorMessage`, `request`; `isIpv6Address`,
  `prefixProblem`, `addressRows` (Task 4); `ConfirmDialog`, `Field`, `MessageLine`, `Chip`, `PageSections`;
  `hrefFor('topology')`.
- Produces:
  - `logic.ts`:
    - `checkPskd(text): string | null`, the old three rules and texts, after trimming and upper-casing;
    - `commissionerChip(state): { text: string; tone }` for `disabled` ("Off"), `petitioning` ("Starting"),
      `active` ("On");
    - `pingRequest(address, countText, sizeText): { ok: true; body: { address; count; size }; timeoutMs: number }
      | { ok: false; problem: string }`: the old clamping (count 1–10, default 4; size 4–512, default 32) and the
      address check;
    - `pingView(result): { lines: string[]; summary: { packets; loss; lossTone; rtt: string | null } }`: the old
      reply and summary texts; `lossTone` is `bad` when nothing was received or nothing was sent, `ok` when all
      came back, else `warn`;
    - `pingDroppedText`: "The board gave no answer. The address may not be one it can ping, or another ping is
      running (the Topology page pings too)."
  - `tools_state.ts`: module signals for each section's values and result line, and the actions:
    - `loadCommissioner()`, `startJoiner(pskd)` (state `enable` when not active, wait for `active`, then
      `POST /node/commissioner/joiner` `{ pskd, timeout: 120, joinerId: '*' }`), `stopCommissioner()`;
    - `loadAddresses()`, `addAddress(text)`, `removeAddress(address)`;
    - `addPrefix(prefix, defaultRoute)`, `deletePrefix(prefix, defaultRoute)`;
    - `ping(address, count, size)`.
    Each action has its own busy flag; none takes the board-wide lock.
  - `<MeshToolsPage>`: `PageSections` "Commission a device", "Thread addresses", "On-mesh prefix", "Ping", inside
    the gate.

BDD skeleton (behaviour spec: `checkPskd` cases of `test_mgmt_pages.py`; the behaviour list's Parts 1–3):

```
mesh_tools.logic
    checkPskd
        (the 11 old cases; lower case is accepted and upper-cased)
    pingRequest
        (empty address, a non-IPv6 address, count "", "0", "-3", "99", "3.7", size "", "2", "9999";
         timeoutMs = count × 1000 + 6000)
    pingView
        (replies with statistics; no replies: "No replies received (100% loss)"; 0 sent gives a bad tone;
         partial loss gives warn; rtt row only with replies)
tools_state
    startJoiner
        On a disabled commissioner
            - PUTs "enable", reads the state until active, then POSTs the joiner
        On an active commissioner
            - POSTs the joiner at once
        On the commissioner not active within 10 s
            - line "The commissioner did not start."; sends no joiner
        On 200 for the joiner
            - line "A device with this code can join for the next 2 minutes. Start joining on the device; the device
              itself reports whether it joined."
        On a refusal at any step
            - line is threadErrorMessage; busy is off
    stopCommissioner
        - PUTs "disable" and reads the state again
    addAddress
        On success
            - clears the field, line "Address added", reads the list again
        On a board failure
            - line "Failed to add address: <reason>"
    removeAddress
        On a failure
            - line "Failed to remove address: <reason>"
    addPrefix, deletePrefix
        On success
            - line "Prefix added" / "Prefix deleted"; reads the address list again
        On a failure
            - line is the board's message, or threadErrorMessage
    ping
        On a reply
            - shows the reply lines and the summary; line "Completed"
        On a refusal
            - line is threadErrorMessage
        On a dropped connection
            - line is pingDroppedText
MeshToolsPage
    On load on a network
        - reads /ipaddr and /node/commissioner/state once; shows the four sections
    On a bad PSKd
        - shows the problem and sends nothing
    On a started commissioner
        - shows the chip "On" and "Stop commissioner"; polls the state every 5 s
    On a refused address list
        - shows the reason instead of an empty table
    On Remove in a manual row
        - asks "Remove the address <addr> from the Thread interface?"; Cancel sends nothing
    On a prefix that fails prefixProblem
        - shows its text and sends nothing
    On Delete prefix
        - asks "Delete the on-mesh prefix <prefix> from the Thread network?"
    On Enter in the ping address field
        - starts the ping
    On a ping in flight
        - the button reads "Pinging..." and is disabled; the other sections stay usable
    On leaving the page during a ping and coming back
        - the result is shown when it arrives
    On the gate (not on a network, capture, fault)
        - shows the gate line and sends nothing
    On Thread stopping during a ping
        - the ping ends with its error line; the gate line replaces the sections
    On the PSKd field after success
        - it is emptied
    On hostile address origin text
        - renders it as text
```

- [ ] **Step 1: List the behaviours** of the behaviour list's Parts 1–3 with their new test (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task7-red.log`.
- [ ] **Step 4: Implement** the logic, the state, the four sections and the route.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task7-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Mesh tools page`.

### Task 8: Console logic and session

**Files:**
- Create: `p4/web/src/pages/console/logic.ts`, `console_session.ts`
- Modify: `p4/web/src/api/types.ts` (`DeviceConsole`)
- Test: `tests/pages/console/logic.test.ts`, `console_session.test.ts`

**Interfaces:**
- Consumes: `request`; the store's `status`; `threadGate(status, 'radio')`.
- Produces:
  - `logic.ts`, from `ConsoleLogic` and the pure rules inside `ConsolePage`:
    - `normalise(line): string | null`, `riskyReason(cmd, network): string | null`, `noticeState(text)`,
      `backoff(attempt): number`, `historyStep(history, pos, dir)`: unchanged;
    - `splitOutput(partial: string, text: string): { lines: string[]; partial: string }` (drops `\r`, keeps the
      unfinished last piece);
    - `rowKind(line): 'done' | 'err' | 'line'`;
    - `ownSession(sinceS: number, openedAgoS: number): boolean` (the 2 s slack rule);
    - constants `MAX_LINES = 2000`, `SETTLE_MS = 1500`, `CHIPS`, `PILLS` (text and tone per state).
  - `console_session.ts`: a controller like the Logs page's `live_log.ts`:
    - signals `pill`, `where`, `rows` (`{ kind, text }[]`, at most 2000), `online`, `off`, `line` (an error text),
      `network`;
    - `openConsole()` (the old `load`: the radio gate, then `/device/console`, then connect or "In use"),
      `closeConsole()` (code 1000, timers cleared, no reconnect), `connect()`, `disconnect()`,
      `send(line)`, `turnOn()`, `turnOff()`, `clearRows()`, `rowsText()`.
    - The socket is made by a factory argument, so tests pass a fake.

BDD skeleton (behaviour spec: the logic classes and the session scenarios of `test_console_page.py`):

```
console.logic
    (the old cases of normalise, riskyReason, noticeState, backoff and historyStep)
    splitOutput
        On a frame ending mid-line
            - keeps the piece as partial and gives the complete lines
        On the next frame
            - joins the partial with it
        On "\r\n"
            - drops the "\r"
    rowKind
        ("Done", "Error 7: InvalidArgs", an ordinary line, "Done" inside a longer line)
    ownSession
        (a session as old as our socket is ours; one more than 2 s younger is someone else's)
console_session
    openConsole
        On the radio gate
            - pill "Thread not running"; opens no socket; looks again after 5 s
        On the console off
            - off is true; pill "Off"
        On enabled and no session
            - connects
        On enabled and a session that is still there after 1.5 s
            - pill "In use"; where "In use by <peer>"; opens no socket
    On the greeting "# Connected to …"
        - pill "Connected"
    On "# Thread is not running …"
        - pill "Thread not running"; online stays true
    On CLI output in frames that split a line
        - rows hold whole lines, with Done as 'done' and "Error N:" as 'err'
    On more than 2000 rows
        - the oldest are dropped
    On close 4001
        - pill "Taken over"; no reconnect
    On close 4003
        - pill "Off"; off is true; no reconnect
    On a drop after the socket had opened
        - pill "Reconnecting"; reconnects after 1 s, 2 s, 5 s, 5 s
    On a drop with a line waiting for its answer
        - adds the note '# "<line>" got no answer before the connection dropped; it was not sent again'
        - does not send the line again
    On a reconnect finding a newer session
        - pill "In use"; opens no socket
    turnOn
        On 200
            - off is false; connects
        On a refusal
            - line is the error
    turnOff
        On 200
            - off is true; the session is closed
    closeConsole
        - closes the socket with 1000 and cancels every timer; nothing reconnects afterwards
    send
        - sends the normalised line as one frame, adds the "> <line>" row and the history entry
        - sends nothing while not online
```

- [ ] **Step 1: List the behaviours** of the old tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task8-red.log`.
- [ ] **Step 4: Implement** the logic and the session controller.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task8-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Console logic and session`.

### Task 9: Console page

**Files:**
- Create: `p4/web/src/pages/console/console_page.tsx`, `console_view.tsx`, `console_page.module.css`
- Modify: `p4/web/src/pages/thread_pages.ts`, `shell/shell.tsx`
- Test: `tests/pages/console/console_page.test.tsx`

**Interfaces:**
- Consumes: Task 8; `threadGate`; `ConfirmDialog`, `Chip`, `Button`, `MessageLine`; `copyText`, `copyMessage`.
- Produces `<ConsolePage>`:
  - the gate line (level `radio`) above the card, as today, while the card stays;
  - the off card ("The console is off. While it is on, anyone who can open this page can run OpenThread commands on
    the board." and "Turn the console on");
  - the console card: the pill, Connect / Disconnect / Take over, "In use by …", Clear, Copy all, the output
    (`role="log"`), the six quick-command chips, the input with Run, the hint, and "Turn the console off";
  - the risky-command dialog ("Run <command>?", the reason, "Run it").
  It calls `openConsole()` on mount and `closeConsole()` on unmount.

BDD skeleton (behaviour spec: the page scenarios of `test_console_page.py` and the console cases of
`test_radios_page.py`):

```
ConsolePage
    On load with the console on
        - connects and shows the pill "Connected" after the greeting; the input is enabled
    On load with the console off
        - shows the off card and no input
    On "Turn the console on"
        - PUTs {enabled: true} and connects
    On "Turn the console off"
        - PUTs {enabled: false}; the off card appears
    On Run and on Enter
        - sends the line, shows "> <line>" and clears the input
    On a quick-command chip
        - sends that command
    On a risky command
        - opens the dialog with its reason and sends nothing
    On "Run it"
        - sends the line
    On Cancel or Escape in the dialog
        - sends nothing and keeps the input
    On ArrowUp and ArrowDown
        - walk the history
    On Clear
        - empties the output; the session stays
    On Copy all
        - copies every row joined by line breaks and shows "Copied"
    On another session holding the console
        - the button reads "Take over"; a click connects
    On close 4003 while connected
        - the off card appears without a reload
    On output arriving while scrolled up
        - the view does not jump to the end
    On output arriving while at the end
        - the view follows
    On leaving the page
        - the socket is closed with 1000 and nothing reconnects
    On the radio gate
        - shows the gate line and the pill "Thread not running"; opens no socket
    On Thread stopping while connected
        - the board's "# Thread is not running" notice is shown; the pill follows it
    On hostile output (markup, a "# " prefix inside a line, control characters)
        - every row is text
```

- [ ] **Step 1: List the behaviours** of the old page tests with their new test or drop reason (for the PR).
- [ ] **Step 2: Write the failing tests.**
- [ ] **Step 3: Run them; expect a failure.** `make web-test 2>&1 | tee <scratch>/task9-red.log`.
- [ ] **Step 4: Implement** the page and its route.
- [ ] **Step 5: Run; expect a pass.** `make web-test web-lint 2>&1 | tee <scratch>/task9-green.log`.
- [ ] **Step 6: Commit** — `feat(web): Console page`.

### Task 10: End-to-end, gate and size checks for the Thread and Zigbee pages

**Files:**
- Modify: `p4/web/e2e/board.ts` (stubs for the GETs the recording lacks, marked "stub until re-recorded in the
  on-board pass": `/device/console`, `/node/commissioner/state`, `/node/commissioner/joiner`; a Zigbee status and
  `/device/zigbee` body for the Zigbee cases), `e2e/routes.spec.ts`, `e2e/rescue.spec.ts`, `e2e/screenshots.spec.ts`
- Create: `p4/web/e2e/thread.spec.ts`
- Modify: `p4/web/scripts/check_size.mjs`: also prints the lazy chunk's gzipped size (no limit of its own)

**Interfaces:**
- Consumes: every page of this plan; `tools/docs_preview.py` and its recording.

BDD skeleton:

```
routes (e2e)
    For the five new routes at 375 px and 1280 px
        - the page renders its heading with no console error and no horizontal overflow
    On reloading each new route (deep link)
        - the page renders
    On the first load of /ui/
        - at most 6 requests go to /ui/
    On the first load of /ui/thread/network
        - at most 7 requests go to /ui/
    On visiting every page
        - no request leaves the preview origin
thread (e2e)
    On the page chunk request failing
        - the load-error text and Reload are shown; the sidebar still navigates to Board
    On /ui/thread/network with Thread running
        - the Home Assistant URL, the network rows and the Leader section are shown
    On /ui/zigbee with a Zigbee status and a running coordinator
        - the state, the ws:// path and the cards are shown
    On /ui/thread/console with a fake socket sending a greeting and 300 lines
        - the pill reads "Connected" and the last line is shown
    On leaving /ui/thread/console
        - the socket is closed
rescue (e2e)
    On RADIO_FAULT with every /node/ and Thread web GUI request failing
        - each of the five pages shows its gate line
        - none of them sends a /node/ or Thread web GUI request
        - the Leader section and the Routing form are still shown when their /device/ reads answer
    On SNIFFER
        - Thread network and Mesh tools show "A packet capture is running: …"
size
    - make web-size passes; the entry chunk is within 90 KB gzipped
```

- [ ] **Step 1: Write the end-to-end tests.**
- [ ] **Step 2: Build and run them.** `make web-build web-e2e 2>&1 | tee <scratch>/task10-e2e.log`. Fix what fails
  (in the pages, with a unit test first where the cause is page logic).
- [ ] **Step 3: Run every check.**
  `make web-lint web-test web-build web-size web-e2e test-tools 2>&1 | tee <scratch>/task10-all.log`.
  Expected: all pass.
- [ ] **Step 4: Write the PR description** with "Old page tests → new tests" per page, the intentional changes and
  the check figures.
- [ ] **Step 5: Commit** — `test(web): e2e, gate and size checks for the Thread and Zigbee pages`.

## On-board pass (after review, once, batched; not a task)

Lease the board through the clerk and re-read `app.version` before every on-board action. Flash a test build of the
branch tip (`make build-test`, then `make ota`). Use `ha-thread-bbc1`; never form on channels 11, 15 or 25 (this
board's own form test uses channel 26 and joins `ha-thread-bbc1` again afterwards from its saved dataset).

1. **Thread network:**
   - the URL, rows, identifiers and addresses match `/get_properties` and `/ipaddr`;
   - PSKc Show and Hide;
   - a weight adjustment saves; Become leader ends in "This board is the leader now." (or the reason it is greyed
     out is right);
   - Scan lists `ha-thread-bbc1`;
   - "This board's dataset" shows and copies; save it for the next two checks;
   - Form on channel 26, then Join with the saved dataset: both end with the network named;
   - a scan-join with the network key.
2. **Routing:** the method cards and the hint match `/device/routing`; a change saves and is undone; a bad custom
   prefix shows the field error; the prefix delegation rows match the status.
3. **Mesh tools:**
   - Commission: the first click ends with the commissioner "On" and the joiner added (read
     `/node/commissioner/joiner`); Stop turns it off;
   - an address is added and removed; a refused prefix shows its text; a prefix is added and deleted;
   - a ping to the leader's mesh-local address shows replies; a ping to a bad target shows the "no answer" text.
4. **Console:** Turn on, `state`, a chip, a risky command asks, Copy all, a second tab takes over ("Taken over" in
   the first), leaving the page frees the session (`GET /device/console` shows none), Turn off.
5. **Zigbee:** with the C6 in Zigbee mode (two reboots): the state, the ws:// path, the cards; the reason line when
   the coordinator is not running. Put the C6 back to Thread.
6. **Gate:** start a capture: Thread network and Mesh tools switch to the capture line within 5 s and back after it.
7. **Lazy chunk:** the first open of a Thread page loads one more file; with the board on a new build and an old tab
   open, the tab shows the load-error text and Reload works.
8. **Re-record** `tools/docs_preview/recording.json` with the new pages open, then drop the Task 10 stubs.
9. **Left over from Plan 2:** the syslog status and USB/IP switch fixes, a Thread move between two radios, a USB/IP
   attach, a real phone.
